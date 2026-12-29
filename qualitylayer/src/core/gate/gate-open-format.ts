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
import { TERMINAL_YOUR_TURN } from "../task/chat-questions.ts"
import { APPROVE_BY_WORDS, CHANGES_BY_WORDS, GO_AHEAD } from "../task/prompt-words.ts"
import { approvesInAgent } from "../task/sides.ts"
import type { Task } from "../task/store.ts"
import { type ChatQuestion, FINAL, type GateFile, type OpenResult } from "./gate-types.ts"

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

/** The person approves in this chat: it is their turn, and how the page's words are printed here. */
export function chatTurn(target: string): string {
  const [what, doc] = target === FINAL ? ["change", NAMES.verify] : ["Plan", NAMES.plan]
  return `${TERMINAL_YOUR_TURN} To print the ${what} here, run \`qualitylayer read ${doc} --lead\`. Word the picker's question as they speak, but keep its choices as returned, untranslated and all of them: only then does a click count. When they answer in their own words, in the picker or in the chat, run \`${APPROVE_BY_WORDS}\` or \`${CHANGES_BY_WORDS}\`. ${GO_AHEAD}`
}

type ReviewRun = Awaited<ReturnType<typeof readRun>>
type PlannerWork = Awaited<ReturnType<typeof planReviewWork>>

/** What the person can do while another agent still reviews. */
function reviewingBody(review: NonNullable<ReviewRun>, target: string, gateMode: GateMode): string {
  if (target !== FINAL && skipsPlanGate(gateMode)) {
    return `${reviewerOf(review)} is reviewing the Plan; wait for it to finish, fold in its findings, and run \`qualitylayer gate open plan\` again to auto-approve (${gateMode} mode) into Implement.`
  }
  return `${reviewerOf(review)} is reviewing ${target === FINAL ? "the change" : "the Plan"}; the person can read it now, and Approve unlocks once you fold in its findings and open the gate again.`
}

function openGateBody(input: {
  task: Task
  target: string
  gateMode?: GateMode
  review: ReviewRun
  plannerWork: PlannerWork
  unwritten: string | null
}): string {
  const { task, target, gateMode = "two-gates", review, plannerWork } = input
  if (review?.state === "running") return reviewingBody(review, target, gateMode)
  if (plannerWork !== null && plannerWork.pending.length > 0) {
    return `${reviewerOf(plannerWork.run)}'s review is in and needs planner work in ${plannerWork.file}: read it, write an Answer line under each finding (Answer: Taken · <what changed>, Answer: Kept · <why>, or Answer: Ask · <the question>), then open the gate again.${unanimousKeptLine(plannerWork.unanimousKept)}`
  }
  if (approvesInAgent(task)) return chatTurn(target)
  if (input.unwritten !== null) return "The Plan's approval is open in the App."
  return `${target === FINAL ? "The change" : "The Plan"} is ready for the person in the App.`
}

export function formatOpenGateMessage(input: {
  task: Task
  target: string
  gateMode?: GateMode
  review: ReviewRun
  plannerWork: PlannerWork
  shownCoverage: PlanReviewCoverage | undefined
  /** What the agent is told of an approval opened before the Plan was written. */
  unwritten: string | null
  folding: { message: string; then_do: string } | null
  findingQuestion: { message: string; then_do: string } | null
}): string {
  const prefix = couldNotRunLead(input.review) + planReviewCoverageNote(input.shownCoverage)
  const body = input.folding?.message ?? input.findingQuestion?.message ?? openGateBody(input)
  return [prefix + body, input.unwritten].filter((part) => part !== null).join(" ")
}

export function finalOpenBatchFields(
  task: Task,
  target: string,
  gateId: string,
  chat: ChatQuestion[],
): Partial<OpenResult> {
  if (target !== FINAL || approvesInAgent(task)) return {}
  const confirmations = chat.filter((question) => question.item !== undefined)
  const batch = confirmations.slice(0, 6)
  const approval = chat.find((question) => question.item === undefined)
  return {
    ...(batch.length
      ? {
          question_batch: {
            id: `review-${gateId}`,
            title: "Review the finished change",
            questions: batch,
            ...(batch.length < 3
              ? { small: "These are the only remaining confirmations for this change." }
              : {}),
          },
        }
      : {}),
    ...(approval ? { approval_question: approval } : {}),
    ...(confirmations.length > batch.length
      ? { confirmations_remaining: confirmations.length - batch.length }
      : {}),
  }
}
