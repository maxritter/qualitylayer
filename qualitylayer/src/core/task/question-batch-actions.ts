import { type Ctx, ok, type Result } from "../../ctx.ts"
import type {
  BatchContinuation,
  DeliveryReceipt,
  QuestionBatch,
} from "../../interaction/contracts.ts"
import { takeImmediate } from "../gate/comments.ts"
import { consumePendingWakes, readPendingWakes } from "../run/pending-wake.ts"
import { answeredQuestions, openQuestion, reopenAnswer, takeMeanwhile } from "./question.ts"
import {
  type BatchHost,
  badBatch,
  batchAnswerRevision,
  currentBatchView,
  holdingBatch,
  latestBatchAnswer,
  openBatches,
  planBatchClosed,
  readStoredBatches,
  type StoredBatch,
  withBatchLock,
  writeStoredBatches,
} from "./question-batch-store.ts"
import { batchReceipts } from "./question-batch-views.ts"
import type { Task } from "./store.ts"

export { linkPoints, parsePoints, pointsProblem, replyBatch } from "./question-batch-points.ts"

export async function undoBatch(
  ctx: Ctx,
  task: BatchHost,
  input: { batch: string; id: string; answerAt: number },
): Promise<Result<QuestionBatch>> {
  return withBatchLock(ctx, task, async () => {
    const all = await readStoredBatches(ctx, task)
    const batch = holdingBatch(all, input.id)
    if (!batch || !all.some((b) => b.id === input.batch))
      return badBatch("that batch is no longer current")
    if (await planBatchClosed(ctx, task, batch))
      return badBatch("this answer is part of the approved Plan now")
    if (ctx.clock.now() - input.answerAt > 5000)
      return badBatch("Undo is available for five seconds; use Change on the answer")
    const reopened = await reopenAnswer(ctx, task, input.id, input.answerAt)
    return reopened.ok ? ok(await currentBatchView(ctx, task, batch)) : reopened
  })
}

/** The latest batch's answers as the agent reads them again, and whether one from the App waits for its reply. */
function answersOf(batches: StoredBatch[], receipts: DeliveryReceipt[]) {
  const mine = receipts.filter(({ id }) => batches.some((batch) => id.startsWith(`${batch.id}:`)))
  const latest = batches.at(-1)
  return {
    answers: mine
      .filter(({ id, choice }) => choice !== undefined && id.startsWith(`${latest?.id}:`))
      .map(({ id, choice, note }) => ({
        id: id.split(":").at(-2),
        answer: choice,
        ...(note === undefined ? {} : { note }),
      })),
    owed: mine.some(({ state }) => state === "picked-up"),
  }
}

export async function pollBatch(ctx: Ctx, task: Pick<Task, "runtimeDir">, batchId?: string) {
  return withBatchLock(ctx, task, async () => {
    const all = await readStoredBatches(ctx, task)
    const batches = batchId === undefined ? all : all.filter((batch) => batch.id === batchId)
    const members =
      batchId === undefined
        ? undefined
        : new Set(batches.flatMap((batch) => batch.questions.map((question) => question.id)))
    const asked = batches
      .flatMap(({ questions }) => questions.flatMap(({ more }) => more ?? []))
      .filter((more) => more.taken === undefined && more.cancelled === undefined)
    for (const more of asked) more.taken = ctx.clock.now()
    if (asked.length > 0) await writeStoredBatches(ctx, task, all)
    const meanwhile = await takeMeanwhile(ctx, task, members)
    const wakes = (await readPendingWakes(ctx, task).catch(() => [])).filter(
      (item) =>
        item.trigger.kind === "answers-ready" &&
        (batchId === undefined || item.trigger.batchId === batchId),
    )
    if (wakes.length > 0) {
      await consumePendingWakes(
        ctx,
        task,
        `question-poll:${batchId ?? "all"}`,
        wakes.map((item) => item.id),
      ).catch(() => {})
    }
    const items = batchId === undefined ? await takeImmediate(ctx, task) : []
    const read = answersOf(batches, await batchReceipts(ctx, task))
    return {
      news: { ...meanwhile, ...(items.length > 0 ? { item_answers: items } : {}) },
      ...read,
    }
  })
}

async function readyCompletedBatch(
  ctx: Ctx,
  task: Task,
  all: StoredBatch[],
  questionId: string,
): Promise<{ batch: StoredBatch; revision: string } | null> {
  const batch = holdingBatch(all, questionId)
  if (!batch?.planner || batch.questions.some((q) => q.gate)) return null
  if ((await openBatches(ctx, task, all)).length || (await openQuestion(ctx, task))) return null
  const history = await answeredQuestions(ctx, task)
  const answers = batch.questions.map((q) => latestBatchAnswer(history, q))
  if (!answers.length || answers.some((a) => !a || a.reopened || a.via !== "app")) return null
  if (answers.every((a) => a?.delivered !== false)) return null
  const revision = batchAnswerRevision(batch, history)
  return batch.continuations?.some((attempt) => attempt.revision === revision)
    ? null
    : { batch, revision }
}

/** The completed App batch and its one handoff share the same lock as wait/poll pickup. */
export async function withCompletedBatch(
  ctx: Ctx,
  task: Task,
  questionId: string,
  act: (
    batch: QuestionBatch,
    revision: string,
    save: (attempt: BatchContinuation) => Promise<void>,
  ) => Promise<void>,
): Promise<void> {
  await withBatchLock(ctx, task, async () => {
    if (task.stage !== "plan" || task.answers !== "app") return
    const all = await readStoredBatches(ctx, task)
    const ready = await readyCompletedBatch(ctx, task, all, questionId)
    if (!ready) return
    await act(ready.batch, ready.revision, async (attempt) => {
      ready.batch.continuations = [
        ...(ready.batch.continuations ?? []).filter((prior) => prior.revision !== ready.revision),
        attempt,
      ]
      await writeStoredBatches(ctx, task, all)
    })
  })
}
