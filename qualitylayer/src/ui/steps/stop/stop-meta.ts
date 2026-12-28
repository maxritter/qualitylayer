// Where a stop stands and what it needs from the person, in a few words.

import { reviewRechecking } from "../../../core/interaction-shell/status-helpers.ts"
import type { ReviewOnlyRecord, ReviewStart } from "../../../core/review/review-only.ts"
import { drawsPage } from "../../../core/stop/drawing.ts"
import type { TaskDetail } from "../../api.ts"
import { pendingGate, personVerify } from "../../model.ts"
import { approvesOutside } from "../../outside.ts"
import { landingHeader } from "../../shell/landing-words.ts"
import { finalApproved } from "../../shell/lines.ts"
import { decisionWords, settledGates, statusWords } from "../factory/stage-words.ts"
import { metaLine } from "../meta-line.ts"
import { planMeta } from "../plan/plan-meta.ts"
import type { StageView } from "../stage-view.ts"
import { recheckLine } from "../verify/approval-line.ts"
import { planApproval } from "./plan-approval.ts"

/** Whose change a review reads. */
function sourceWords({ source }: ReviewStart): string {
  return source.kind === "pull-request"
    ? `pull request #${source.number} by ${source.by}`
    : `branch ${source.branch}`
}

export const reviewOnlyMeta = (record: ReviewOnlyRecord): string =>
  metaLine("ready for you", `reviewed in ${record.took}`, sourceWords(record))

function planLine(task: TaskDetail, callsLeft: number): string {
  const approve = planApproval(task)
  const review = task.helpers.find((helper) => helper.id === "review-plan")
  return metaLine(
    task.type === "bugfix" ? "bug fix" : undefined,
    task.handedBack !== undefined
      ? "handed back without a Plan"
      : planMeta({
          phase: approve.phase,
          locked: approve.locked,
          folding: approve.folding,
          reviewState: review?.state,
          callsLeft,
          decision: approve.decided?.decision,
          at: approve.decided?.at,
          outside: approvesOutside(task),
          approvedBy: task.gate?.by === "outside" ? task.gate.outside : undefined,
        }),
    undefined,
  )
}

const TO_REVIEW = "ready for your review"
const APPROVED = "approved"

/** Approve stands in the row: for a page of its own, and for a stop that is plain text alike. */
const asksApproval = (task: TaskDetail, { stop, surface }: StageView): boolean => {
  if (stop?.state === "open") return true
  const gate = task.archived ? null : pendingGate(task)
  if (surface === "plan") return task.stage === "plan" && gate !== null
  return personVerify(task) && gate === "final"
}

/** What the decision's own place in the row says already: Approve waits there, or the next step after it. */
function saidByDecision(task: TaskDetail, view: StageView, line: string): boolean {
  const { surface } = view
  if (line === TO_REVIEW) return asksApproval(task, view)
  if (line === APPROVED) return surface === "verify" && landingHeader(task) !== null
  return line === "ready to approve" && asksApproval(task, view) && !approvesOutside(task)
}

/** Where a stop stands, as a fact of the task's first row; absent where the row says it already. */
export function standsWords(
  task: TaskDetail,
  view: StageView,
  given: { callsLeft: number; idle: boolean },
): string | undefined {
  const line = stopMeta(task, view, given)
  return saidByDecision(task, view, line) ? undefined : line
}

function resultLine(task: TaskDetail): string {
  if (finalApproved(task)) return recheckLine(task.closing?.pass) ?? APPROVED
  if (reviewRechecking(task)) return metaLine("rechecking", undefined, "changed since the review")
  return TO_REVIEW
}

/** `done · approved by you`; a stage not reached yet says what it is for. */
function stageLine({ stage, attempt, hold }: StageView, idle: boolean): string {
  if (attempt === undefined) return stage?.description ?? stage?.outputs ?? "not reached yet"
  const decided = settledGates(attempt).map(decisionWords).at(-1)
  const waits = hold !== null && hold.attempt.attemptId === attempt.attemptId
  return metaLine(waits ? "waits for you" : statusWords(attempt, idle), decided, undefined)
}

export function stopMeta(
  task: TaskDetail,
  view: StageView,
  { callsLeft, idle }: { callsLeft: number; idle: boolean },
): string {
  // The person may read and decide already; they are not called for it yet (core/stop/drawing.ts).
  if (view.stop?.state === "open" && drawsPage(task, Date.now()))
    return metaLine("the page is being drawn", undefined, undefined)
  if (view.surface === "plan") return planLine(task, callsLeft)
  if (view.surface === "verify") return resultLine(task)
  const record = task.reviewOnly?.record
  if (view.surface === "review") return record ? reviewOnlyMeta(record) : "ready for you"
  return stageLine(view, idle)
}
