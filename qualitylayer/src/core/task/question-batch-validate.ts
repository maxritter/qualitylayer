import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { findingProblem } from "./question.ts"
import { type BatchHost, badBatch, type StoredBatch } from "./question-batch-store.ts"
import type { Task } from "./store.ts"

export const BATCH_FIELDS = ["id", "questions", "step", "title", "ahead", "small", "why_another"]

export const batchLine = (value: unknown, max: number) =>
  typeof value === "string" && value.trim() !== "" ? value.trim().slice(0, max) : undefined

export const MAX_FACT_CHARS = 200

export function validMember(raw: { choices?: unknown; points?: unknown }): boolean {
  if (!Array.isArray(raw.choices) || raw.choices.length > 6) return false
  const { points = [] } = raw
  if (!Array.isArray(points) || points.length > 32) return false
  return points.every((n: unknown) => Number.isInteger(n) && Number(n) >= 1)
}

function longFactsForQuestion(q: unknown): string[] {
  const raw = q as { id?: unknown; choices?: unknown }
  if (!Array.isArray(raw.choices)) return []
  const suffix = typeof raw.id === "string" ? ` of ${raw.id}` : ""
  const found: string[] = []
  for (const choice of raw.choices) {
    const c = choice as { label?: unknown; facts?: unknown } | null
    if (typeof c !== "object" || c === null || !Array.isArray(c.facts)) continue
    const long = c.facts.filter((f) => typeof f === "string" && f.trim().length > MAX_FACT_CHARS)
    if (long.length > 0)
      found.push(`choice "${String(c.label ?? "")}"${suffix} (${long.length} long)`)
  }
  return found
}

export function overlongFacts(questions: unknown[]): string[] {
  return questions.flatMap(longFactsForQuestion)
}

export function questionIdProblem(
  questions: { id: unknown }[],
  existing: Set<string | undefined>,
): string | null {
  const seen = new Set(existing)
  const duplicates = new Set<string>()
  for (const { id } of questions) {
    if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,120}$/.test(id))
      return "question IDs need 1 to 120 letters, digits, underscores or hyphens"
    if (seen.has(id)) duplicates.add(id)
    seen.add(id)
  }
  if (duplicates.size === 0) return null
  let next = 1
  while (seen.has(`q${next}`)) next++
  return `Question IDs already used in this task or batch: ${[...duplicates].join(", ")}. Use unused IDs; next free is q${next}.`
}

function isBatchMemberHeader(question: unknown): question is Record<string, unknown> {
  if (!question || typeof question !== "object" || Array.isArray(question)) return false
  const q = question as Record<string, unknown>
  return typeof q.id === "string" && typeof q.question === "string"
}

function unknownBatchFieldsProblem(given: Record<string, unknown>): string | null {
  const unknown = Object.keys(given).filter((key) => !BATCH_FIELDS.includes(key))
  if (!unknown.length) return null
  const guidance =
    unknown.includes("late") || unknown.includes("settles")
      ? "Put late and settles on each question in the batch."
      : "Put facts, diagram and evidence on each question's choices."
  return `unknown batch fields: ${unknown.join(", ")}. ${guidance}`
}

export function validateBatchEnvelope(
  input: unknown,
): Result<{ given: Record<string, unknown>; id: string; questions: Record<string, unknown>[] }> {
  if (!input || typeof input !== "object" || Array.isArray(input))
    return badBatch("a batch needs an id and questions")
  const given = input as Record<string, unknown>
  const fieldProblem = unknownBatchFieldsProblem(given)
  if (fieldProblem !== null) return badBatch(fieldProblem)
  const validId = typeof given.id === "string" && /^[a-zA-Z0-9_-]{1,120}$/.test(given.id)
  const list = Array.isArray(given.questions) ? given.questions : null
  if (!validId || !list || list.length < 1 || list.length > 24)
    return badBatch("a batch needs a stable id and 1 to 24 questions")
  if (JSON.stringify(input).length > 100_000)
    return badBatch("the batch is too large (100 KB maximum)")
  return list.every(isBatchMemberHeader)
    ? ok({ given, id: given.id as string, questions: list })
    : badBatch("each batch member needs its id and question text")
}

/** Check stage provenance and finding references; question cadence belongs to the phase text. */
export async function sevenRules(
  ctx: Ctx,
  task: BatchHost & Partial<Pick<Task, "dir">>,
  given: Record<string, unknown>,
  members: Record<string, unknown>[],
  earlier: StoredBatch[],
): Promise<Result<{ warnings: string[]; step: string; count: string }>> {
  const step: string = task.stage
  if (typeof given.step === "string" && given.step !== step)
    return badBatch(
      `this task is in ${step}, not ${given.step}: leave "step" out, a batch belongs to the step that asks it`,
    )
  if (task.stage !== "plan" && members.some((member) => member.late === true))
    return err({
      code: "batch_step_closed",
      message: '"late" identifies a Your call in the Plan; ordinary questions need no late flag',
    })
  const asked = earlier.filter((b) => b.step === step).length
  const label = `${step.charAt(0).toUpperCase()}${step.slice(1)}`
  const count = `batch ${asked + 1} of this step (${label})`
  for (const member of members) {
    if (typeof member.finding !== "string") continue
    const problem = await findingProblem(ctx, task as Task, member.finding)
    if (problem) return badBatch(`question ${String(member.id)}: ${problem}`)
  }
  return ok({ warnings: [], step, count })
}
