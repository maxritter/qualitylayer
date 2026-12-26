// The line under a stop's title: where it stands and what it needs from the person.

import { reviewRechecking } from "../../../core/interaction-shell/status-helpers.ts"
import type { ReviewOnlyRecord, ReviewStart } from "../../../core/review/review-only.ts"
import { drawsPage } from "../../../core/stop/drawing.ts"
import type { TaskDetail } from "../../api.ts"
import { approvesOutside } from "../../outside.ts"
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
/** What the header's own Approve says by standing there. */
const SAID_BY_APPROVE = new Set([TO_REVIEW, "ready to approve"])

/** The line under the title without the words the task's header already says: its Approve waits there. */
export function lineUnderTitle(
  task: TaskDetail,
  view: StageView,
  given: { callsLeft: number; idle: boolean },
): string | undefined {
  const line = stopMeta(task, view, given)
  const inHeader = view.stop?.state === "open" && !approvesOutside(task)
  return inHeader && SAID_BY_APPROVE.has(line) ? undefined : line
}

function resultLine(task: TaskDetail): string {
  if (finalApproved(task)) return recheckLine(task.closing?.pass) ?? "approved"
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
