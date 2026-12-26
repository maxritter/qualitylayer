import { cutChars } from "./core/memory/ranking.ts"
import { readNeeds } from "./core/need/need.ts"
import { reviewFile } from "./core/review/cross.ts"
import { reviewFindings } from "./core/task/items.ts"
import { isNeedAvailabilityAnswer } from "./core/task/planning-answers.ts"
import { type AnsweredQuestion, answeredQuestions } from "./core/task/question.ts"
import { readEvents, type Task } from "./core/task/store.ts"
import type { Ctx } from "./ctx.ts"
import type { MemoryKind } from "./memory-contracts.ts"
import { headline, lessonText, oneLine } from "./task-capture-text.ts"

export type CaptureSource = {
  key: string
  kind: MemoryKind
  title: string
  content: string
  /** A fix or discovery: published as verified only when Verify's last judgement passed. */
  needsChecks: boolean
  /** The person's own answer: tagged, kept on this computer and never matched at a session start. */
  answer?: true
}

async function collectAnswerSources(ctx: Ctx, task: Task): Promise<CaptureSource[]> {
  const sources: CaptureSource[] = []
  // Answers recorded on a gate belong to the gate, not to the project's knowledge.
  // The history keeps every answer, including one the person undid and answered again: only the
  // latest entry of a question counts, and it counts only while it stands.
  const latest = new Map<string, AnsweredQuestion>()
  const [answers, needs] = await Promise.all([answeredQuestions(ctx, task), readNeeds(ctx, task)])
  for (const entry of answers) if (entry.id) latest.set(entry.id, entry)
  for (const [id, answered] of latest) {
    const skipped =
      isNeedAvailabilityAnswer(answered, needs) ||
      answered.reopened ||
      answered.gate !== undefined ||
      !answered.choice?.trim()
    if (skipped) continue
    const question = lessonText(answered.question, task)
    const choice = lessonText(answered.choice as string, task)
    if (question === null || choice === null) continue
    const title = headline(question)
    if (title)
      sources.push({
        key: `q:${cutChars(id, 150)}`,
        kind: "decision",
        title,
        content: `${oneLine(question)}\n\nDecided with you: ${choice}`,
        needsChecks: false,
        answer: true,
      })
  }
  return sources
}

async function collectVerifyReviewSources(ctx: Ctx, task: Task): Promise<CaptureSource[]> {
  const review = reviewFile(task, "verify")
  if (!(await ctx.fs.exists(review))) return []
  const sources: CaptureSource[] = []
  const blocks = (await ctx.fs.readFile(review))
    .split(/(?=^[ \t]*\d+[.)][ \t])/m)
    .filter((block) => /^[ \t]*\d+[.)][ \t]/.test(block))
  for (const [index, block] of blocks.entries()) {
    const normalized = lessonText(block, task)
    if (normalized === null) continue
    const finding = reviewFindings(normalized)[0]
    if (finding?.stance !== "taken" || !finding.answer) continue
    const title = headline(finding.what)
    if (!title) continue
    sources.push({
      key: `review:verify:${index + 1}`,
      kind: "bugfix",
      title,
      content: `${[finding.what, finding.detail].filter(Boolean).join(" ")}\n\nFixed: ${finding.answer}`,
      needsChecks: true,
    })
  }
  return sources
}

function isAmendmentEvent(event: Record<string, unknown>): boolean {
  if (event.event !== "plan_amended" || (event.by !== "agent" && event.by !== "user")) return false
  if (typeof event.note !== "string" || typeof event.ts !== "number") return false
  return event.note.trim().length > 0
}

/**
 * An agent's amendment is a discovery checked like a fix. The person's own amendment is kept like
 * their answer: a decision, tagged, on this computer only and never matched at a session start.
 */
async function collectAmendmentSources(ctx: Ctx, task: Task): Promise<CaptureSource[]> {
  const sources: CaptureSource[] = []
  const seen = { agent: new Set<number>(), user: new Set<number>() }
  for (const event of await readEvents(ctx, task)) {
    if (!isAmendmentEvent(event)) continue
    const person = event.by === "user"
    // Keep collision keys stable even when another amendment contains a private path.
    const stamps = person ? seen.user : seen.agent
    let stamp = event.ts as number
    while (stamps.has(stamp)) stamp += 0.5
    stamps.add(stamp)
    const note = lessonText(event.note as string, task)
    if (note === null) continue
    const title = headline(note.split("\n")[0] ?? "")
    if (!title) continue
    sources.push(
      person
        ? {
            key: `amend-user:${stamp}`,
            kind: "decision",
            title,
            content: note,
            needsChecks: false,
            answer: true,
          }
        : { key: `amend:${stamp}`, kind: "discovery", title, content: note, needsChecks: true },
    )
  }
  return sources
}

export async function sourcesOf(ctx: Ctx, task: Task): Promise<CaptureSource[]> {
  const [answers, reviews, amendments] = await Promise.all([
    collectAnswerSources(ctx, task),
    collectVerifyReviewSources(ctx, task),
    collectAmendmentSources(ctx, task),
  ])
  return [...answers, ...reviews, ...amendments]
}
