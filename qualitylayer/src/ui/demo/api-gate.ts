// Gate decision handling for the demo API (api.ts).

import { changeCount } from "../../core/items.ts"
import type { PullRequestView } from "../../core/review/summary.ts"
import type { Api, Comment, TaskDetail } from "../api.ts"
import { readTaskWalkthrough } from "./api-task-docs.ts"
import { shipDemoReview } from "./review.ts"
import { changesOf } from "./small-changes.ts"
import type { StoryPath } from "./story-path.ts"
import { tellsBug, tellsPayments } from "./story-place.ts"
import { setVerifyMode } from "./verify-mode.ts"
import { asksForWaitLimit, ONLY_THE_WAIT_LIMIT } from "./wait-limit-request.ts"

export type DemoGateCall = {
  task: TaskDetail
  requested: Parameters<Api["gate"]>[1]
  remark?: Parameters<Api["gate"]>[2]
  gateId: Parameters<Api["gate"]>[3]
  ship: Parameters<Api["gate"]>[4]
  options: Parameters<Api["gate"]>[5]
  onChange: () => void
  path: StoryPath
}

function validateGateCall(call: DemoGateCall): NonNullable<TaskDetail["gate"]> {
  const { task, gateId } = call
  const gate = task.gate
  if (gate?.decision !== "pending")
    throw new Error("This review is already decided. Reset the demo to try it again.")
  if (gateId !== undefined && gate.id !== undefined && gateId !== gate.id)
    throw new Error("The review changed. Open its current gate.")
  return gate
}

/** The change is approved: the task keeps what it shows, and nothing works on it any more. */
function shipped(call: DemoGateCall): PullRequestView | null {
  const { task, ship, path } = call
  const walk = readTaskWalkthrough(task, null)
  task.stage = "shipped"
  setVerifyMode(task, null)
  // Its session stays on record, as the server keeps it: the header names the agent that did the work.
  if (task.session)
    task.session = { ...task.session, state: "waiting", heartbeat: Date.now() - 25 * 60_000 }
  task.live = undefined
  task.closing = {
    shipped: "just now",
    touched: changesOf(walk).files.map((file) => file.path),
  }
  decideStop(task)
  path.shipped(task)
  return shipDemoReview(task, ship)
}

/** The approval stands on the stop it was given at. */
function decideStop(task: TaskDetail): void {
  if (!task.stops) return
  task.stops = Object.fromEntries(
    Object.entries(task.stops).map(([id, stop]) => [
      id,
      stop.state === "open" ? { ...stop, state: "decided" as const } : stop,
    ]),
  )
}

type Handover = NonNullable<Parameters<Api["gate"]>[5]>["handover"]

const demoPlanWake = (handover: Handover) => ({
  wake: {
    status: "delivered",
    mode: handover === "fresh" ? "fresh" : "injected",
    handover: handover ?? "continue",
  },
})

/** What stands on this stop: the document's or the code's comments, and those on its drawn page. */
function commentsOf(task: TaskDetail, target: string): Comment[] {
  const page = Object.values(task.stops ?? {}).find((stop) => stop.state === "open")?.page?.file
  return task.comments.filter(
    (c) => c.delivered !== true && c.answer === undefined && (c.doc === target || c.doc === page),
  )
}

/**
 * The Plan goes back to its agent, and its page comes again. The demo carries out one request, a limit on the wait;
 * any other comment is answered with what the demo is, on the same page.
 */
function sendPlanBack(call: DemoGateCall, sent: readonly Comment[]): void {
  const { task, remark, path } = call
  const said = [remark ?? "", ...sent.map((c) => c.remark)]
  const waitLimit = tellsPayments(task.id) && said.some(asksForWaitLimit)
  if (task.session) task.session.state = "busy"
  const stop = task.stops?.plan
  if (stop) task.stops = { ...task.stops, plan: { ...stop, state: "working" } }
  path.redraw(task, waitLimit, said.filter(Boolean).join("\n\n"), () => {
    const answer = waitLimit ? "The page shows it now." : ONLY_THE_WAIT_LIMIT
    for (const comment of sent) Object.assign(comment, { answer, answered: Date.now() })
  })
}

/** What the decision sets in motion; the pull request, when the approval opened one. */
function follow(call: DemoGateCall, decision: string, target: string, sent: readonly Comment[]) {
  const { task, remark, path, options } = call
  if (decision === "approved" && target === "final") return shipped(call)
  if (decision === "changes") {
    const said = [remark ?? "", ...sent.map((c) => c.remark)].filter(Boolean).join("\n\n")
    if (target !== "final") sendPlanBack(call, sent)
    else if (!path.sentBack(task, said) && task.session) task.session.state = "busy"
    return null
  }
  decideStop(task)
  if (tellsBug(task.id)) path.move(task, "bug-fix")
  else if (tellsPayments(task.id))
    path.approvedPlan(task, options?.handover === "continue" || options?.handover === "fresh")
  else if (task.session) task.session.state = "busy"
  return null
}

export function handleDemoGate(call: DemoGateCall) {
  const { task, ship, onChange } = call
  const gate = validateGateCall(call)
  const target = gate.target
  const unsent = commentsOf(task, target)
  const asking = changeCount(
    unsent.flatMap((c) => (c.kind !== undefined ? [{ kind: c.kind }] : [])),
  )
  const turned = target !== "final" && call.requested === "approved" && asking > 0
  const decision = turned ? "changes" : call.requested
  const choice = task.reviewApproval?.pullRequest
  if (
    decision === "approved" &&
    target === "final" &&
    ship === "pull-request" &&
    choice?.ok === false
  ) {
    throw new Error(
      `${choice.reason ?? "The pull request is off"}. Approve only, or copy the git commands.`,
    )
  }
  gate.decision = decision
  gate.settled = true
  const matchesQuestion =
    task.question?.gate === target &&
    task.question.item === undefined &&
    (task.question.gateId === undefined || task.question.gateId === gate.id)
  if (matchesQuestion) task.question = null
  task.action = null
  for (const c of unsent) c.delivered = true
  const pr = follow(call, decision, target, unsent)
  onChange()
  return {
    target,
    decision,
    ...(decision === "approved" && target !== "final" ? demoPlanWake(call.options?.handover) : {}),
    ...(pr !== null ? { pr } : {}),
    ...(unsent.length > 0 ? { sent: unsent.length } : {}),
    ...(turned ? { turned: true as const } : {}),
  }
}
