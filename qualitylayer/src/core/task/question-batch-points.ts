import { type Ctx, ok, type Result } from "../../ctx.ts"
import type { DeliveryReceipt } from "../../interaction/contracts.ts"
import { doneMeansOf } from "../docs/done-means.ts"
import { answeredQuestions, openQuestion } from "./question.ts"
import {
  type BatchHost,
  badBatch,
  readStoredBatches,
  withBatchLock,
  writeStoredBatches,
} from "./question-batch-store.ts"
import { batchReceipts } from "./question-batch-views.ts"
import type { Task } from "./store.ts"

/** `1,3` (or `none`) as Done means numbers, or why it is not one. */
export function parsePoints(raw: string): Result<number[]> {
  const text = raw.trim()
  if (text.toLowerCase() === "none") return ok([])
  const parts = text.split(",").map((part) => part.trim())
  if (!parts.every((part) => /^[1-9]\d{0,2}$/.test(part)))
    return badBatch('--points takes Done means numbers like "1,3" (or "none" to clear)')
  return ok([...new Set(parts.map(Number))].sort((a, b) => a - b))
}

/** Why these are not points of the task's Done means, or null when they are. */
export async function pointsProblem(
  ctx: Ctx,
  task: Pick<Task, "dir">,
  points: number[],
): Promise<string | null> {
  if (points.length > 32) return "a question links to at most 32 points"
  if (points.length === 0) return null
  const known = (await doneMeansOf(ctx, task)).map((p) => p.n)
  if (known.length === 0) return "this task has no Done means yet: write them in the Plan first"
  const unknown = points.filter((n) => !known.includes(n))
  return unknown.length
    ? `Done means has no point ${unknown.join(", ")}: its points are ${known.join(", ")}`
    : null
}

async function askedAloneNote(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  id: string,
  what: "link" | "reply",
): Promise<string | null> {
  const open = await openQuestion(ctx, task)
  const answered = (await answeredQuestions(ctx, task)).some((a) => a.id === id)
  if (open?.id !== id && !answered) return null
  const done = what === "link" ? "link it to Done means points" : "reply to it"
  return `${id} was asked alone, not in a batch, so there is nothing to ${done}${
    answered ? "; its answer is already in Decided with you" : ""
  }`
}

export async function linkPoints(
  ctx: Ctx,
  task: BatchHost & Pick<Task, "dir">,
  id: string,
  points: number[],
): Promise<Result<{ batch: string; id: string; points: number[] }>> {
  const problem = await pointsProblem(ctx, task, points)
  if (problem) return badBatch(problem)
  return withBatchLock(ctx, task, async () => {
    const all = await readStoredBatches(ctx, task)
    const batch = all.findLast((b) => b.questions.some((q) => q.id === id))
    if (!batch)
      return badBatch(
        (await askedAloneNote(ctx, task, id, "link")) ?? `no batch question has the id ${id}`,
      )
    const link = batch.links.find((l) => l.questionId === id)
    if (link) link.points = points
    else batch.links.push({ questionId: id, points })
    await writeStoredBatches(ctx, task, all)
    return ok({ batch: batch.id, id, points })
  })
}

export async function replyBatch(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  id: string,
  text: string,
  answerAt?: number,
): Promise<Result<DeliveryReceipt[]>> {
  return withBatchLock(ctx, task, async () => {
    if (!text.trim() || text.length > 4000) return badBatch("a reply needs 1 to 4000 characters")
    const all = await readStoredBatches(ctx, task)
    const batch = all.findLast((b) => b.questions.some((q) => q.id === id))
    const answer = (await answeredQuestions(ctx, task)).findLast((a) => a.id === id)
    if (!batch)
      return badBatch(
        (await askedAloneNote(ctx, task, id, "reply")) ?? `no batch question has the id ${id}`,
      )
    if (!answer || answer.reopened)
      return badBatch(`${id} has no current answer. Run \`qualitylayer question poll\`.`)
    const read = `Run \`qualitylayer question poll --batch ${batch.id} --json\`, then reply.`
    if (!answer.delivered && !(answer.delivered === undefined && answer.via === "chat"))
      return badBatch(`${id}'s current answer is saved. ${read}`)
    if (answerAt !== undefined && answerAt !== answer.at)
      return badBatch(`${id}'s answer changed since you read it. ${read}`)
    batch.replies = {
      ...batch.replies,
      [`${id}:${answer.at}`]: { text: text.trim(), at: ctx.clock.now(), answerAt: answer.at },
    }
    await writeStoredBatches(ctx, task, all)
    return ok(await batchReceipts(ctx, task))
  })
}
