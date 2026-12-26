import { createHash } from "node:crypto"
import { join } from "node:path"
import { type Ctx, err } from "../../ctx.ts"
import type { BatchContinuation, QuestionBatch } from "../../interaction/contracts.ts"
import { type GateFile, PLAN_TARGET, readGate } from "../gate/gate-types.ts"
import { type AnsweredQuestion, answeredQuestions, type Question } from "./question.ts"
import type { Task } from "./store.ts"

export type BatchHost = Pick<Task, "runtimeDir" | "stage">

export type StoredBatch = QuestionBatch & {
  continuations?: BatchContinuation[]
  replies?: Record<string, { text: string; at: number; answerAt: number }>
  cancelled?: Record<string, { at: number; reason: string }>
}

export const batchPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "question-batches.json")

export const withBatchLock = <T>(ctx: Ctx, task: Pick<Task, "runtimeDir">, run: () => Promise<T>) =>
  ctx.fs.withLock(join(task.runtimeDir, "question-batches.lock"), run)

export const badBatch = (message: string) => err({ code: "bad_args", message })

export async function readStoredBatches(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<StoredBatch[]> {
  try {
    return JSON.parse(await ctx.fs.readFile(batchPath(task))) as StoredBatch[]
  } catch {
    return []
  }
}

export async function writeStoredBatches(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  batches: StoredBatch[],
) {
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.atomicWrite(batchPath(task), `${JSON.stringify(batches, null, 2)}\n`)
}

export const latestBatchAnswer = (history: AnsweredQuestion[], q: Question) =>
  history.findLast((a) => a.id === q.id && a.at >= q.asked)

export const batchAnswerRevision = (batch: QuestionBatch, history: AnsweredQuestion[]) =>
  createHash("sha256")
    .update(JSON.stringify(batch.questions.map((q) => [q.id, latestBatchAnswer(history, q)?.at])))
    .digest("hex")

export async function currentBatchView(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  batch: StoredBatch,
): Promise<QuestionBatch> {
  const history = await answeredQuestions(ctx, task)
  const members = await askedMembers(ctx, task, batch)
  return {
    ...batch,
    continuation: batch.continuations?.findLast(
      (attempt) => attempt.revision === batchAnswerRevision(batch, history),
    ),
    questions: members.filter((q) => {
      const answer = latestBatchAnswer(history, q)
      return !answer || answer.reopened
    }),
  }
}

/** Whether the review a question belongs to still waits for its decision; true outside a review. */
function reviewUndecided(q: Question, gate: GateFile | null): boolean {
  if (q.gate === undefined) return true
  if (gate?.decision !== "pending" || gate.target !== q.gate) return false
  return q.gateId === (gate.id ?? String(gate.opened))
}

/** The members that wait or can still be answered again: not cancelled, their review not decided. */
async function askedMembers(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  batch: StoredBatch,
): Promise<Question[]> {
  const gate = await readGate(ctx, task)
  return batch.questions.filter((q) => !batch.cancelled?.[q.id] && reviewUndecided(q, gate))
}

/** The question of `batch` whose answer, given at `answerAt`, still stands and can be changed. */
export async function answeredMember(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  batch: StoredBatch,
  given: { id: string; at: number },
): Promise<Question | undefined> {
  const history = await answeredQuestions(ctx, task)
  return (await askedMembers(ctx, task, batch)).find((q) => {
    const answer = q.id === given.id ? latestBatchAnswer(history, q) : undefined
    return answer?.at === given.at && !answer.reopened
  })
}

/**
 * What going back needs while the batch is open: the answered members as they were asked, and the
 * answers taken back from members that wait again, so no answer has to be given from memory.
 */
export async function batchAnswersToChange(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<{ changeable: Question[]; withdrawn: AnsweredQuestion[] }> {
  const open = await openBatches(ctx, task, await readStoredBatches(ctx, task))
  if (open.length === 0) return { changeable: [], withdrawn: [] }
  const history = await answeredQuestions(ctx, task)
  const members = (await Promise.all(open.map((b) => askedMembers(ctx, task, b.stored)))).flatMap(
    (questions) =>
      questions.flatMap((question) => {
        const answer = latestBatchAnswer(history, question)
        return answer ? [{ question, answer }] : []
      }),
  )
  return {
    changeable: members.flatMap(({ question, answer }) => {
      // Its Tell me more ended with the answer.
      const { more: _more, ...asked } = question
      return answer.reopened ? [] : [asked]
    }),
    withdrawn: members.flatMap(({ answer }) =>
      answer.reopened ? [{ ...answer, choice: answer.changed?.was ?? answer.choice }] : [],
    ),
  }
}

/** The batch that holds question `id`: an id is used once in a task, so an answer finds its batch. */
export const holdingBatch = (batches: StoredBatch[], id: string) =>
  batches.findLast((b) => b.questions.some((q) => q.id === id))

/** Approval can reach disk while a window still has the Plan open. */
export async function planBatchClosed(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir"> & Partial<Pick<Task, "stage">>,
  batch: StoredBatch,
): Promise<boolean> {
  if (batch.step !== "plan") return false
  if (task.stage && task.stage !== "plan") return true
  const gate = await readGate(ctx, task)
  return gate?.target === PLAN_TARGET && gate.decision === "approved" && !gate.reopened
}

/** Every batch with a question still open, oldest first, as `current` gives them. */
export async function openBatches(ctx: Ctx, task: Pick<Task, "runtimeDir">, all: StoredBatch[]) {
  const views = await Promise.all(all.map((b) => currentBatchView(ctx, task, b)))
  return all.flatMap((stored, i) =>
    (views[i]?.questions.length ?? 0) > 0 ? [{ stored, view: views[i] as QuestionBatch }] : [],
  )
}

/**
 * One batch by its id, or the one the App's card shows: a batch asked while an earlier one waits
 * never hides it, so the card holds every open question, the earliest batch's first, under the
 * newest open batch's id. Batch-specific wording is shown only for a single open batch.
 */
export async function readBatch(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  id?: string,
): Promise<QuestionBatch | null> {
  const all = await readStoredBatches(ctx, task)
  if (id) {
    const batch = all.find((b) => b.id === id)
    return batch ? currentBatchView(ctx, task, batch) : null
  }
  const open = await openBatches(ctx, task, all)
  const newest = open.at(-1)?.view
  if (newest === undefined || open.length === 1) {
    const last = all.at(-1)
    return newest ?? (last ? currentBatchView(ctx, task, last) : null)
  }
  const combined = {
    ...newest,
    questions: open.flatMap((b) => b.view.questions),
    links: open.flatMap((b) => b.view.links),
  }
  delete combined.title
  delete combined.ahead
  return combined
}

/** Who belongs to a batch and who still waits: what a coalescing wait reads (null: no such batch). */
export type BatchProgress = { id: string; members: string[]; open: string[] }

export async function batchProgress(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  id?: string,
): Promise<BatchProgress | null> {
  const all = await readStoredBatches(ctx, task)
  const batch = id ? all.find((b) => b.id === id) : all.at(-1)
  if (!batch) return null
  return {
    id: batch.id,
    members: batch.questions.filter((q) => !batch.cancelled?.[q.id]).map((q) => q.id),
    open: (await currentBatchView(ctx, task, batch)).questions.map((q) => q.id),
  }
}

/** Every batch published for the task, oldest first, with how many of its questions still wait. */
export async function batchLog(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<{ id: string; step?: string; open: number }[]> {
  const all = await readStoredBatches(ctx, task)
  return Promise.all(
    all.map(async (b) => ({
      id: b.id,
      ...(b.step ? { step: b.step } : {}),
      open: (await currentBatchView(ctx, task, b)).questions.length,
    })),
  )
}
