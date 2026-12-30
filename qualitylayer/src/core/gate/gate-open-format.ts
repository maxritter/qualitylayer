import { randomUUID } from "node:crypto"
import { NAMES } from "../docs/names.ts"
import { type GateMode, skipsPlanGate } from "../flow.ts"
import {
  couldNotRunLead,
  type planReviewWork,
  type readRun,
  reviewerOf,
  unanimousKeptLine,
} from "../review/cross.ts"
import { type PlanReviewCoverage, planReviewCoverageNote } from "../review/plan-input.ts"
import type { ChatQuestions } from "../task/chat-questions.ts"
import { askWith } from "../task/picker-tools.ts"
import { APPROVE_BY_WORDS, CHANGES_BY_WORDS } from "../task/prompt-words.ts"
import { FINAL, type GateFile } from "./gate-types.ts"

function isSameWaitingGate(
  standing: GateFile | null,
  target: string,
  revision: string,
  waitsFor: GateFile["waitsFor"],
): standing is GateFile & { id: string } {
  if (standing === null || standing.decision !== "pending" || standing.settled === true)
    return false
  return (
    standing.target === target &&
    standing.revision === revision &&
    standing.waitsFor === waitsFor &&
    typeof standing.id === "string"
  )
}

export function resolveOpenIdentity(input: {
  standing: GateFile | null
  target: string
  revision: string
  waitsFor: GateFile["waitsFor"]
  now: number
}): { id: string; revision: string; opened: number } {
  const { standing, target, revision, waitsFor, now } = input
  if (isSameWaitingGate(standing, target, revision, waitsFor)) {
    return { id: standing.id, revision, opened: standing.opened }
  }
  return { id: randomUUID(), revision, opened: now }
}

/** `GateFile.before` of the version that opens now under `id`. */
export function shownBefore(standing: GateFile | null, target: string, id: string) {
  if (standing === null || standing.target !== target || standing.decision === "approved") return {}
  const before = standing.before ?? (standing.id === id ? undefined : standing.opened)
  return before === undefined ? {} : { before }
}

export function resolveReviewedCoverage(input: {
  standing: GateFile | null
  target: string
  revision: string
  waitsFor: GateFile["waitsFor"]
  settledRun: Awaited<ReturnType<typeof readRun>>
  coverage: PlanReviewCoverage | undefined
}): { reviewed: GateFile["reviewed"]; shownCoverage: PlanReviewCoverage | undefined } {
  const { standing, target, revision, waitsFor, settledRun, coverage } = input
  const reuseStanding =
    standing?.target === target &&
    standing.planReviewCoverage !== undefined &&
    standing.reviewed?.run === settledRun?.started
  const reviewed =
    settledRun === null || waitsFor !== undefined
      ? undefined
      : reuseStanding
        ? standing?.reviewed
        : coverage === "current"
          ? { revision, run: settledRun.started }
          : undefined
  const shownCoverage =
    coverage === "current" && reviewed !== undefined && reviewed.revision !== revision
      ? "earlier"
      : coverage
  return { reviewed, shownCoverage }
}

const IN_WORDS = `A go-ahead in their own words, said since this opened, counts as well, in any language: \`${APPROVE_BY_WORDS}\`; a wish for a change: \`${CHANGES_BY_WORDS}\`. A question or a condition is neither.`

/** How the person's approval is asked for: in this agent's chat the one way it has, else in the App. */
export function approvalAsk(target: string, form: ChatQuestions | undefined): string {
  const [what, doc] = target === FINAL ? ["change", NAMES.verify] : ["Plan", NAMES.plan]
  if (form === undefined) return `The ${what} is ready for the person in the App. ${IN_WORDS}`
  const ask = form.tool
    ? `ask with ${askWith(form.tool)}, \`chat_questions\` as given (the question may be in their language, the choices stay)`
    : "print `chat_questions.calls` and end your turn"
  return `Say in two sentences what they approve (\`qualitylayer read ${doc} --lead\` prints it), then ${ask}. ${IN_WORDS}`
}

type ReviewRun = Awaited<ReturnType<typeof readRun>>
type PlannerWork = Awaited<ReturnType<typeof planReviewWork>>

/** What is left while another agent still reviews, or once its findings are in. */
function reviewBody(input: {
  target: string
  gateMode: GateMode
  review: ReviewRun
  plannerWork: PlannerWork
}): string | null {
  const { target, gateMode, review, plannerWork } = input
  const what = target === FINAL ? "the change" : "the Plan"
  const next =
    target !== FINAL && skipsPlanGate(gateMode)
      ? "approves it"
      : "lets the person approve; they can read it already"
  if (review?.state === "running")
    return `${reviewerOf(review)} reads ${what} now. When the review is in, answer each finding, then \`qualitylayer gate open plan\` again ${next}.`
  if (plannerWork === null || plannerWork.pending.length === 0) return null
  return `${reviewerOf(plannerWork.run)}'s review is in: ${plannerWork.file}. Under each finding write \`Answer: Taken · <what changed>\`, \`Answer: Kept · <why>\` or \`Answer: Ask · <the question>\`; then \`qualitylayer gate open plan\` again ${next}.${unanimousKeptLine(plannerWork.unanimousKept)}`
}

export function formatOpenGateMessage(input: {
  target: string
  gateMode: GateMode
  review: ReviewRun
  plannerWork: PlannerWork
  shownCoverage: PlanReviewCoverage | undefined
  /** The approval question as this agent asks it; undefined where the App asks. */
  asked: ChatQuestions | undefined
  folding: { message: string; then_do: string } | null
  findingQuestion: { message: string; then_do: string } | null
}): string {
  const prefix = couldNotRunLead(input.review) + planReviewCoverageNote(input.shownCoverage)
  const body =
    input.folding?.message ??
    input.findingQuestion?.message ??
    reviewBody(input) ??
    approvalAsk(input.target, input.asked)
  return prefix + body
}
