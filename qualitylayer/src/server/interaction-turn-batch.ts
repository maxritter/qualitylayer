import type { Incoming } from "../core/interaction-docs/attachments.ts"
import { continueAnsweredBatch } from "../core/run/answer-continuation.ts"
import { dropAnswerWakes } from "../core/run/pending-wake.ts"
import { appAnswerOf } from "../core/task/question-app.ts"
import {
  answerBatch,
  askBatch,
  cancelBatchMore,
  readBatch,
  undoBatch,
} from "../core/task/question-batch.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, err, type HarnessError, ok, type Result } from "../ctx.ts"
import { refuseAskedThere } from "./one-place.ts"
import { wakeTaskSession } from "./task-wake.ts"

const STATUS: Partial<Record<HarnessError["code"], number>> = { no_task: 404, held: 409 }

export const turnResponse = (result: Result<unknown>) =>
  Response.json(result.ok ? { ok: true, ...(result.data as object) } : result, {
    status: result.ok ? 200 : (STATUS[result.error.code] ?? 400),
    headers: { "cache-control": "no-store" },
  })

export const turnBad = (message: string) => err({ code: "bad_args", message })

const ANSWER_KEYS = ["choice", "choices", "text", "unsure", "more"] as const

/** While the person is still answering nobody is called: the agent comes back once, with all of them. */
async function callAgent(ctx: Ctx, task: Task, batchId: string, id: string, more: boolean) {
  if (!more) {
    if ((await readBatch(ctx, task, batchId))?.questions.length)
      return dropAnswerWakes(ctx, task, [id])
    await continueAnsweredBatch(ctx, task, id)
  }
  await wakeTaskSession(ctx, task, {
    kind: "answers-ready",
    batchId,
    questionIds: [id],
    ...(more ? { more } : {}),
  }).catch(() => {})
}

async function handleTurnAnswer(
  ctx: Ctx,
  task: Task,
  body: Record<string, unknown>,
  files: Incoming[],
): Promise<Response> {
  const answer = appAnswerOf(body)
  const keyCount = ANSWER_KEYS.filter((key) => body[key] !== undefined).length
  if (!answer || typeof body.batch !== "string" || keyCount !== 1)
    return turnResponse(turnBad("expected {batch, id, choice | choices | text | unsure | more}"))
  const elsewhere = await refuseAskedThere(ctx, task, answer.id)
  if (!elsewhere.ok) return turnResponse(elsewhere)
  const answered = await answerBatch(
    ctx,
    task,
    {
      ...answer,
      batch: body.batch,
      ...(typeof body.replaces === "number" ? { replaces: body.replaces } : {}),
    },
    { files },
  )
  if (!answered.ok) return turnResponse(answered)
  const saved = answered.data
  if ("answer" in saved && saved.reused) return turnResponse(answered)
  await callAgent(ctx, task, saved.batchId, answer.id, "more" in saved)
  return turnResponse(answered)
}

async function handleTurnUndo(
  ctx: Ctx,
  task: Task,
  body: Record<string, unknown>,
): Promise<Response> {
  if (
    typeof body.batch !== "string" ||
    typeof body.id !== "string" ||
    typeof body.answerAt !== "number"
  )
    return turnResponse(turnBad("expected {batch,id,answerAt}"))
  const batch = await undoBatch(ctx, task, {
    batch: body.batch,
    id: body.id,
    answerAt: body.answerAt,
  })
  return turnResponse(batch.ok ? ok({ batch: batch.data }) : batch)
}

async function handleCancelMore(
  ctx: Ctx,
  task: Task,
  body: Record<string, unknown>,
): Promise<Response> {
  if (typeof body.batch !== "string" || typeof body.id !== "string")
    return turnResponse(turnBad("expected {batch,id}"))
  const cancelled = await cancelBatchMore(ctx, task, { batch: body.batch, id: body.id })
  return turnResponse(cancelled.ok ? ok({ question: cancelled.data }) : cancelled)
}

export async function handleBatchPostAction(
  ctx: Ctx,
  task: Task,
  action: string | undefined,
  input: { body: Record<string, unknown>; files: Incoming[] },
): Promise<Response | null> {
  if (action === "batch") {
    const batch = await askBatch(ctx, task, input.body)
    return turnResponse(batch.ok ? ok({ batch: batch.data }) : batch)
  }
  if (action === "answer") return handleTurnAnswer(ctx, task, input.body, input.files)
  if (action === "cancel-more") return handleCancelMore(ctx, task, input.body)
  if (action === "undo") return handleTurnUndo(ctx, task, input.body)
  return null
}
