import { type Ctx, ok, type Result } from "../../ctx.ts"
import type { AskedBatch } from "../../interaction/contracts.ts"
import {
  type AnsweredQuestion,
  answeredQuestions,
  foundOf,
  parseQuestion,
  type Question,
} from "./question.ts"
import {
  badBatch,
  currentBatchView,
  latestBatchAnswer,
  type StoredBatch,
  writeStoredBatches,
} from "./question-batch-store.ts"
import { validMember } from "./question-batch-validate.ts"
import type { Task } from "./store.ts"

/** A request for more context that is still open: asked, and not cancelled. */
export const moreOpen = (q: Question) => q.more !== undefined && q.more.cancelled === undefined

/** The member as the agent sees it again: its wording and number of choices, for the refusal. */
function differences(stored: Question, raw: Record<string, unknown>): string[] {
  const parts: string[] = []
  if (raw.question !== stored.question) parts.push("question text changed")
  const n = Array.isArray(raw.choices) ? raw.choices.length : 0
  if (n !== stored.choices.length) parts.push(`choices ${stored.choices.length} → ${n}`)
  return parts
}

function moreRequestChanged(question: Question, raw: Record<string, unknown>): boolean {
  if (!moreOpen(question) || raw.found === undefined) return false
  const requestAt = (raw.found as { requestAt?: unknown } | undefined)?.requestAt
  return (
    (requestAt !== undefined && requestAt !== question.more?.at) ||
    (requestAt === undefined && question.more?.replaces !== undefined)
  )
}

function earlierWordingOf(
  question: Question,
  parsed: Pick<Question, "question" | "choices">,
  now: number,
): Question["earlier"] {
  const reworded =
    parsed.question !== question.question ||
    parsed.choices.some((c, i) => c.label !== question.choices[i]?.label)
  if (!reworded) return question.earlier
  return [
    ...(question.earlier ?? []),
    {
      question: question.question,
      choices: question.choices.map((c) => ({
        label: c.label,
        ...(c.detail !== undefined ? { detail: c.detail } : {}),
      })),
      at: now,
    },
  ]
}

/**
 * Replace one stored member with the member as sent again (`raw`), keeping its number, its asked
 * time and the earlier wording when it was reworded. `found` closes an open Tell me more request.
 */
export function reviseMember(
  ctx: Ctx,
  batch: StoredBatch,
  index: number,
  raw: Record<string, unknown>,
  history: AnsweredQuestion[],
): Result<null> {
  const question = batch.questions[index]
  if (!question || !validMember(raw))
    return badBatch(
      !question
        ? "that question is not in this batch"
        : "give each question 2 to 6 choices; `points`, if you name any, are numbers of Done means",
    )
  if (moreRequestChanged(question, raw))
    return badBatch(
      `the Tell me more request for ${question.id} changed; answer its current request_at`,
    )
  const parsed = parseQuestion(ctx, raw, history)
  if (!parsed.ok) return parsed
  const finding = moreOpen(question) && raw.found !== undefined
  const found =
    finding && question.more
      ? foundOf(raw.found, question.more.request, ctx.clock.now(), question.more.at)
      : undefined
  if (finding && !found) return badBatch("give the requested context in found.text")
  const { more, ...kept } = question
  const earlier = earlierWordingOf(question, parsed.data, ctx.clock.now())
  batch.questions[index] = {
    ...kept,
    ...parsed.data,
    number: question.number,
    asked: question.asked,
    ...(earlier !== undefined ? { earlier } : {}),
    ...(found ? { found } : more && moreOpen(question) ? { more } : {}),
  }
  const link = batch.links.find((l) => l.questionId === question.id)
  if (link && Array.isArray(raw.points))
    link.points = [...new Set<number>((raw.points ?? []) as number[])]
  return ok(null)
}

function republishProblems(existing: StoredBatch, requested: Record<string, unknown>[]): string[] {
  const problems: string[] = []
  for (const raw of requested) {
    const stored = existing.questions.find((q) => q.id === raw.id)
    if (!stored) {
      problems.push(`${String(raw.id)}: not a question of this batch`)
      continue
    }
    const parts = differences(stored, raw)
    const allowed = parts.filter((part) => part !== "question text changed" || moreOpen(stored))
    if (allowed.length !== parts.length || parts.some((p) => p.startsWith("choices ")))
      problems.push(`${stored.id}: ${parts.join("; ")}`)
  }
  return problems
}

/**
 * The same batch sent again: its questions may not change, except that a question with an open
 * Tell me more request may be reworded.
 */
export async function republishBatch(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  existing: StoredBatch,
  batches: StoredBatch[],
  requested: Record<string, unknown>[],
): Promise<Result<AskedBatch>> {
  if (requested.some((q) => existing.cancelled?.[String(q.id)]))
    return badBatch(
      "this batch contains cancelled questions; use a new stable batch and question id",
    )
  const problems = republishProblems(existing, requested)
  if (problems.length)
    return badBatch(`this batch id already names different questions: ${problems.join(" · ")}`)
  const history = await answeredQuestions(ctx, task)
  const kept: { id: string; answer: string }[] = []
  for (const raw of requested) {
    const index = existing.questions.findIndex((q) => q.id === raw.id)
    const question = existing.questions[index]
    if (!question) continue
    const answer = latestBatchAnswer(history, question)
    if (answer && !answer.reopened) {
      kept.push({ id: question.id, answer: answer.choice })
      continue
    }
    const revised = reviseMember(ctx, existing, index, raw, history)
    if (!revised.ok) return revised
  }
  await writeStoredBatches(ctx, task, batches)
  return ok({ ...(await currentBatchView(ctx, task, existing)), ...(kept.length ? { kept } : {}) })
}
