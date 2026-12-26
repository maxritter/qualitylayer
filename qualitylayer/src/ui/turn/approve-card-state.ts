import { skipsPlanGate } from "../../core/flow.ts"
import { flattenItems, type Item } from "../../core/items.ts"
import { livenessOf } from "../../core/live/liveness.ts"
import type { Question } from "../../core/task/question.ts"
import type { TurnSnapshot } from "../../interaction/contracts.ts"
import type { TaskDetail } from "../api.ts"
import type { TaskSurfaceProps } from "../interaction/props.ts"
import { approvalLockReason, pendingGate } from "../model.ts"
import { approvesOutside } from "../outside.ts"
import { editOnItsWay } from "../steps/stop/plan-approval.ts"

export const ANOTHER_AGENT_LABEL = "Another session or agent…"

function matchesGateId(task: TaskDetail, gateId: string | undefined): boolean {
  if (gateId === undefined) return true
  return gateId === (task.gate?.id ?? String(task.gate?.opened))
}

/** Old Plan approval transport is represented by the header action, not another question card. */
export function isPlanApprovalQuestion(task: TaskDetail, question: Question): boolean {
  if (task.stage !== "plan" || question.gate === "final") return false
  if (question.gate !== task.gate?.target || question.item !== undefined) return false
  return pendingGate(task) !== null && matchesGateId(task, question.gateId)
}

export function isFinalApprovalQuestion(task: TaskDetail, question: Question): boolean {
  if (task.gate?.target !== "final" || question.gate !== "final") return false
  return question.item === undefined && matchesGateId(task, question.gateId)
}

function isHumanPlanItem(item: Item): boolean {
  if (item.step !== "plan" || item.children || item.uncounted) return false
  return (
    item.kind !== "question" &&
    item.kind !== "done" &&
    item.kind !== "note" &&
    item.kind !== "asked"
  )
}

export function humanPlanItems(items: Item[]): Item[] {
  return flattenItems(items).filter(isHumanPlanItem)
}

export function humanQuestions(task: TaskDetail, questions: Question[] = []): Question[] {
  const all = new Map(questions.map((question) => [question.id, question]))
  if (task.question) all.set(task.question.id, task.question)
  return [...all.values()].filter((question) => !isPlanApprovalQuestion(task, question))
}

function isApprovalNotReady(
  task: TaskDetail,
  openCount: number,
  questionCount: number,
  locked: string | null | undefined,
  reviewPending: boolean,
): boolean {
  if (task.original?.intact === false || openCount > 0 || questionCount > 0) return true
  if (pendingGate(task) === null || task.gate?.settled === true) return true
  return Boolean(locked) && !reviewPending
}

function approvalReasonOf(
  task: TaskDetail,
  openCount: number,
  questionCount: number,
): string | null {
  if (openCount > 0) {
    return `${openCount} ${openCount === 1 ? "choice still needs" : "choices still need"} your answer.`
  }
  if (questionCount > 0) return "Answer the open question before approving."
  return approvalLockReason(task)
}

function reviewLabelOf(state: string | undefined, working: boolean): string {
  if (state === "running") return "Reviewing"
  if (state === "done") return working ? "Incorporating…" : "Waiting for the planner"
  return "Review paused"
}

const TAKING_EDIT = {
  label: "Taking in your edit",
  explanation: "The planner brings the Plan's text in line with the page. Click to approve anyway.",
}

export const SAVING_DECISION = "Saving your decision."

function explanationOf(
  locked: string | null | undefined,
  reviewState: string | undefined,
  reason: string | null,
  busy: boolean,
  working: boolean,
): string {
  if (locked) {
    if (reviewState === "running") {
      return `${locked} Findings will be incorporated automatically. Click to approve anyway.`
    }
    if (reviewState === "done") {
      return working
        ? "The planner is incorporating findings. Click to approve anyway."
        : "Waiting for the planner. Click to approve anyway."
    }
    return locked
  }
  if (reason) return reason
  return busy ? SAVING_DECISION : "The Plan is not ready for approval yet."
}

function approveLabelOf(changes: number, buildHere: TaskSurfaceProps["buildHere"]): string {
  if (changes > 0) return "Send changes"
  if (buildHere?.waiting) return "Waiting for turn"
  return "Approve Plan"
}

export function resolveBuildHereOptions(
  terminal: boolean,
  route: DecisionRoute,
): { compact?: boolean; handover?: "continue" | "fresh" } | undefined {
  if (terminal) return route === "compact" ? { compact: true } : undefined
  return { handover: route === "fresh" ? "fresh" : "continue" }
}

export function computeApproveCardState(
  items: Item[],
  turn: TurnSnapshot | null,
  busy: boolean,
  surface: TaskSurfaceProps,
  now: number = Date.now(),
) {
  const actionable = humanPlanItems(items)
  const open = actionable.filter((item) => item.state === "open")
  const changes = flattenItems(items).filter(
    (item) =>
      item.step === "plan" &&
      item.state === "chosen" &&
      (item.answer?.kind === "change" || item.answer?.kind === "fix"),
  ).length
  const questions = humanQuestions(surface.task, turn?.questions)
  const outside = approvesOutside(surface.task)
  const locked = surface.task.gate?.locked
  const signals = surface.task.live?.signals
  // The planner incorporates findings only while its agent shows signs of life at this moment;
  // once it is quiet, ended its turn or stopped, the Plan waits for the planner instead.
  const working = !!signals && livenessOf(signals, now).state === "working"
  const review = surface.task.helpers.find((helper) => helper.id === "review-plan")
  const reviewPending =
    Boolean(locked) && review !== undefined && open.length === 0 && questions.length === 0
  const notReady = isApprovalNotReady(
    surface.task,
    open.length,
    questions.length,
    locked,
    reviewPending,
  )
  const reason = approvalReasonOf(surface.task, open.length, questions.length)
  const reviewRunning = review?.state === "running"
  /** Nothing else holds the Plan: only its text is behind the page the person changed. */
  const editing = !notReady && !reviewPending && changes === 0 && editOnItsWay(surface.task, now)
  const disabled = busy || surface.live.busy || notReady || Boolean(surface.buildHere?.waiting)
  const calls = open.filter((item) => item.call !== undefined)
  const callsLeft = calls.length > 0 && calls.length === open.length && questions.length === 0
  const buildHere = surface.buildHere
  const skipsPlan = skipsPlanGate(surface.task.gateMode ?? "two-gates")
  return {
    changes,
    outside,
    skipsPlan,
    locked,
    notReady,
    disabled,
    // Approving a Plan nobody wrote stays possible; asking for it comes first.
    unwritten: !notReady && changes === 0 && surface.task.gate?.unwritten === true,
    calls,
    callsLeft,
    reason,
    review,
    reviewPending,
    reviewRunning,
    working,
    /** A click asks first: the agents are still at the Plan. */
    editing,
    waitsForAgents: reviewPending || editing,
    agentsBusy: reviewRunning || editing,
    waitLabel: editing ? TAKING_EDIT.label : reviewLabelOf(review?.state, working),
    explanation: editing
      ? TAKING_EDIT.explanation
      : explanationOf(locked, review?.state, reason, busy || surface.live.busy, working),
    buildHere,
    here: buildHere?.available === true,
    waiting: buildHere?.waiting,
    terminal: buildHere?.route === "terminal",
    approveLabel: approveLabelOf(changes, buildHere),
  }
}

export type DecisionRoute = "here" | "fresh" | "compact" | "choose" | "schedule"
