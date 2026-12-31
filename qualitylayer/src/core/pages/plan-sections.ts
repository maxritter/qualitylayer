// The two sections of a task's Plan (01-plan.md) QualityLayer writes: *Decided with you*, every answer
// the Plan rests on, and *Reviews*, who read it with each finding and its answer. Only the text between
// their markers is QualityLayer's; everything else in the file is the agent's.

import type { Ctx } from "../../ctx.ts"
import { fillMarkers, type Marker, parseMarkers } from "../docs/markers.ts"
import { resolveRepo } from "../paths.ts"
import { isPlaceQuestion } from "../task/place-question.ts"
import { planningQuestionAnswers } from "../task/planning-answers.ts"
import { isCurrentLayout, resolveTask, type Task, taskDocPath } from "../task/store.ts"
import {
  type DesignReviewState,
  designReviewState,
  type PlanReviewState,
  planReviewState,
} from "./plan-reviews.ts"
import { verdictWords } from "./verdict-words.ts"

/** The shape of an answered question the decided record reads (task/question.ts). */
type AnsweredLike = {
  id?: string
  number: number
  question: string
  choice: string
  kind?: "unsure"
  gate?: string
  settles?: string[]
  /** Free words that named options keep their words; the options are shown beside them. */
  words?: true
  pickedLabels?: string[]
}

function answerTextOf(q: AnsweredLike): string {
  if (q.kind === "unsure") return `Not known · assumed ${q.choice}`
  if (q.words === true && q.pickedLabels && q.pickedLabels.length > 0)
    return `${q.choice} (${q.pickedLabels.join(" + ")})`
  return q.choice
}

/**
 * What was decided with the person in the Plan: each question asked and answered, in order, without
 * the questions of a gate's review, the last one that confirms the problem and Done means, and
 * QualityLayer's own about where to answer.
 */
export function decidedRows(
  answered: readonly AnsweredLike[],
): { n: number; what: string; answer: string }[] {
  // A question answered again (undone, then answered anew) keeps only its latest answer.
  const latest = new Map<number, AnsweredLike>()
  for (const q of answered) latest.set(q.number, q)
  return [...latest.values()]
    .filter((q) => q.gate === undefined && (q.settles ?? []).length === 0 && !isPlaceQuestion(q))
    .map((q) => ({ n: q.number, what: q.question, answer: answerTextOf(q) }))
}

/** One line per answer of the Plan's questions. */
export function decidedText(rows: readonly { what: string; answer: string }[]): string {
  return rows.length === 0
    ? "No decision yet."
    : rows.map(({ what, answer }) => `- Question · ${what} — ${answer}`).join("\n")
}

/** A finding's answer as the line says it: Taken, Kept or Ask, with the words under it. */
function answerWords(finding: { stance?: "taken" | "kept" | "ask"; answer?: string }): string {
  if (finding.stance === undefined)
    return finding.answer !== undefined ? "answered" : "not answered yet"
  const word = { taken: "Taken", kept: "Kept", ask: "Asked of you" }[finding.stance]
  return finding.answer !== undefined && finding.answer !== "" ? `${word}: ${finding.answer}` : word
}

function pendingReviewText(review: PlanReviewState): string | null {
  if (review.state === "running") {
    return review.round !== undefined
      ? `**${review.label}** · round ${review.round} of 2, ${review.round === 1 ? "reading the Plan" : "answering each other's findings"}.`
      : `**${review.label}** · reading the Plan now.`
  }
  if (review.state === "timed_out") return `**${review.label}** · ran out of time; no findings.`
  // A review that could not run is said plainly, never passed over; the details stay in reviews/plan.md.
  if (review.state === "failed")
    return `**The Plan review could not run:** ${review.reason ?? "the reviewer stopped before it answered"}.`
  return null
}

function completedReviewText(review: PlanReviewState): string {
  const taken = review.findings.filter((f) => f.stance === "taken").length
  const kept = review.findings.filter((f) => f.stance === "kept").length
  const asked = review.findings.filter((f) => f.stance === "ask").length
  const count = review.findings.length
  const askedText = asked > 0 ? `, ${asked} asked of you` : ""
  const tally =
    count === 0
      ? "nothing to change"
      : `${count} ${count === 1 ? "finding" : "findings"}: ${taken} taken, ${kept} kept${askedText}`
  const verdict = verdictWords(review.verdict)
  const earlier = review.earlier ? " It read an earlier version of this Plan." : ""
  const head = `**${review.label}** · ${verdict !== null ? `${verdict} · ` : ""}${tally}.${earlier}`
  if (count === 0) return head
  // A panel's finding says who backs it before the planner's answer, as its review file does.
  const lines = review.findings.map((f) => {
    const panel = f.panel !== undefined ? `Panel: ${f.panel.backing} · ${f.panel.who} · ` : ""
    return `- ${f.what} · ${panel}${answerWords(f)}`
  })
  return [head, ...lines].join("\n")
}

/** The reviewer, its verdict and each finding with its answer, from reviews/plan.md. */
export function reviewedByText(review: PlanReviewState | undefined): string | null {
  if (review === undefined) return null
  const said = pendingReviewText(review) ?? completedReviewText(review)
  return review.without === undefined
    ? said
    : `${said}\n\nDid not read it: ${review.without.join("; ")}.`
}

/** The fresh check of the Plan's designs in one line: how many findings were fixed, kept or are still open. */
export function designReviewedText(review: DesignReviewState | undefined): string | null {
  if (review === undefined) return null
  if (review.findings === 0) return "**Design reviewed** · nothing to change."
  const open = review.findings - review.fixed - review.kept
  const fixed = `${review.fixed} ${review.fixed === 1 ? "finding" : "findings"} fixed`
  return `**Design reviewed** · ${fixed}${review.kept > 0 ? `, ${review.kept} kept` : ""}${open > 0 ? `, ${open} not answered yet` : ""}.`
}

async function sectionTexts(ctx: Ctx, task: Task): Promise<Record<string, string>> {
  const reviews = [
    reviewedByText(await planReviewState(ctx, task)),
    designReviewedText(await designReviewState(ctx, task)),
  ].filter((part) => part !== null)
  return {
    "decided-by-you": decidedText(decidedRows(await planningQuestionAnswers(ctx, task))),
    ...(reviews.length > 0 ? { reviews: reviews.join("\n\n") } : {}),
  }
}

/** Until version 17: a Plan of 16.0 asked its decisions in the file, so its answers stay as they stand. */
const asksInTheFile = (markers: readonly Marker[]) => markers.some(({ name }) => name === "decide")

/** Bring the Plan's own two sections up to date. Never fails the caller. */
export async function refreshPlan(ctx: Ctx, task: Task): Promise<void> {
  if (task.stage === "shipped" || !isCurrentLayout(task)) return
  try {
    const path = taskDocPath(task, "plan")
    if (!(await ctx.fs.exists(path))) return
    const now = await sectionTexts(ctx, task)
    await ctx.fs.withLock(`${task.runtimeDir}/pages.lock`, async () => {
      const text = await ctx.fs.readFile(path)
      if (asksInTheFile(parseMarkers(text).markers)) return
      const next = fillMarkers(text, ({ name }) => now[name] ?? null)
      if (next !== text) await ctx.fs.writeFile(path, next)
    })
  } catch {
    // Written again at the next command.
  }
}

/** After a command: the Plan of the task it worked on. */
export async function refreshCurrent(ctx: Ctx): Promise<void> {
  try {
    const repo = await resolveRepo(ctx)
    const task = repo.ok ? await resolveTask(ctx, repo.data) : null
    if (task !== null) await refreshPlan(ctx, task)
  } catch {
    // The command's own answer stands.
  }
}
