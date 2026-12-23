import { toast } from "sonner"
import type { Api, TaskDetail } from "../api.ts"
import { reviewGate } from "../model.ts"
import { seenAtGate } from "../steps/stop/seen-page.ts"
import { turnedMessage } from "./errors.ts"

export type BuildApprovalRecord = {
  task: string
  gate: string | null
  approved: boolean
  remark?: string
}

export type GateShip = "pull-request" | "only" | "commands"

export function gateKeyOf(task: TaskDetail) {
  return task.gate ? (task.gate.id ?? String(task.gate.opened)) : null
}

export function isPlanAlreadyApproved(task: TaskDetail) {
  return task.stage !== "plan" || task.gate?.decision === "approved"
}

export function resolveBuildApproval(
  kept: BuildApprovalRecord | null,
  task: TaskDetail,
): BuildApprovalRecord {
  const gateKey = gateKeyOf(task)
  // A Plan approved since this card was prepared (Approve and build here, whose build then could
  // not start in the planner's session) is approved now: approving it again finds no open gate.
  const approvedNow = isPlanAlreadyApproved(task)
  const approval =
    kept === null
      ? { task: task.id, gate: gateKey, approved: approvedNow }
      : kept.task === task.id && approvedNow && !kept.approved
        ? { ...kept, gate: gateKey, approved: true }
        : kept
  const gateChanged =
    task.stage === "plan" && task.gate?.decision !== "approved" && approval.gate !== gateKey
  if (approval.task !== task.id || gateChanged) {
    throw new Error("The Plan's approval changed. Close this card and review the current Plan.")
  }
  return approval
}

function decisionSuccessMessage(
  sent: Awaited<ReturnType<Api["gate"]>>,
  decision: "approved" | "changes",
  asked: number,
) {
  if (sent.turned === true) return turnedMessage(sent.sent, asked)
  if (decision === "approved") {
    return sent.sent !== undefined
      ? `Approved, with ${sent.sent} ${sent.sent === 1 ? "answer" : "answers"} for the agent`
      : "Approved"
  }
  return asked > 0
    ? `Sent ${asked} ${asked === 1 ? "change" : "changes"} to the agent`
    : "Changes sent to the agent"
}

export function notifyGateOutcome(
  sent: Awaited<ReturnType<Api["gate"]>>,
  decision: "approved" | "changes",
  asked: number,
) {
  if (sent.prError !== undefined) {
    toast.error(`Approved. The pull request could not be opened: ${sent.prError}`)
    return
  }
  if (sent.pr !== undefined) {
    const notes = sent.prNotes
    const prNumber = sent.pr.number !== null ? `#${sent.pr.number} ` : ""
    const notesSuffix =
      notes !== undefined && notes.posted > 0
        ? `, with ${notes.posted === 1 ? "your open comment" : `your ${notes.posted} open comments`} as notes`
        : ""
    toast.success(`Approved. Pull request ${prNumber}is open on GitHub${notesSuffix}`)
    if (notes?.error !== undefined) {
      toast.error(`Your open comments could not be added to the pull request: ${notes.error}`)
    }
    return
  }
  toast.success(decisionSuccessMessage(sent, decision, asked))
}

export async function submitGateDecision({
  api,
  task,
  decision,
  remark,
  ship,
  handover,
}: {
  api: Pick<Api, "gate">
  task: TaskDetail
  decision: "approved" | "changes"
  remark?: string
  ship?: GateShip
  handover?: "continue" | "fresh" | "manual"
}) {
  const review = reviewGate(task)
  const seen = seenAtGate(task)
  const needsDisclosure =
    decision === "approved" &&
    review?.target === "final" &&
    !review.settled &&
    review.decision === "pending"
  if (needsDisclosure) {
    return api.gate(task.id, decision, remark, review.id, ship, {
      revision: review.revision,
      ...seen,
    })
  }
  const options =
    handover !== undefined ? { handover, ...seen } : "pageDigest" in seen ? seen : undefined
  if (ship === undefined && options === undefined)
    return api.gate(task.id, decision, remark, review?.id)
  return api.gate(task.id, decision, remark, review?.id, ship, options)
}
