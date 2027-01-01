// Single canonical Needs-you resolver shared across Sidebar, Home, notifications, and TaskView.
// Hard invariant: a task only returns a non-null TaskAttention when there is a concrete reason,
// target surface, and clickable resolution.

import type { AttentionTarget, TaskAttention } from "../../interaction/contracts.ts"
import { flowStepOf } from "../flow.ts"
import { stoppedByPerson } from "../run/contracts.ts"
import { agentsHold, drawsPage, rechecks } from "../stop/drawing.ts"
import { terminalAttention, undeliveredWakeAttention } from "./attention-agent.ts"
import { factoryAttention } from "./attention-factory.ts"
import {
  type AttentionTaskInput,
  openBatchCount,
  planApproval,
  questionsHoldPlan,
  sinceOf,
  waitingQuestion,
} from "./attention-task.ts"
import { shellStatus } from "./shell-status.ts"
import { PLAN_UNWRITTEN, planUnwritten } from "./status-helpers.ts"

export { type AttentionTaskInput, questionsBeforeApproval } from "./attention-task.ts"

function isPendingPlanGate(task: AttentionTaskInput): boolean {
  if (task.stage !== "plan" || task.gate?.decision !== "pending") return false
  return !task.gate.settled && !task.gate.locked
}

/** The approval is open and there is no Plan to approve: that is what the person decides on. */
function unwrittenPlanAttention(task: AttentionTaskInput, now: number): TaskAttention | null {
  if (!planUnwritten(task) || questionsHoldPlan(task)) return null
  return {
    kind: "plan-unwritten",
    summary: PLAN_UNWRITTEN,
    actionLabel: "Ask for the Plan",
    target: { surface: "step", step: "plan" },
    urgent: "amber",
    since: sinceOf(task, now),
  }
}

function workflowAttention(task: AttentionTaskInput, now: number): TaskAttention | null {
  const step = flowStepOf(task.stage) ?? "plan"
  const question = waitingQuestion(task)
  const count = task.questionsOpen ?? openBatchCount(task)
  if (question !== null || count > 0) {
    return {
      kind: "questions",
      summary: count > 1 ? `${count} questions waiting` : "Question waiting",
      actionLabel: "Answer",
      target: { surface: "step", step },
      urgent: "amber",
      since: sinceOf(task, now),
    }
  }
  if (isPendingPlanGate(task)) {
    const calls = task.openItems ?? 0
    if (calls > 0) {
      return {
        kind: "plan-calls",
        summary:
          calls === 1 ? "1 call left before approval" : `${calls} calls left before approval`,
        actionLabel: "Review calls",
        target: { surface: "step", step: "plan" },
        urgent: "amber",
        since: sinceOf(task, now),
      }
    }
    return planApproval(task, now)
  }
  if (task.action === "implement") {
    return {
      kind: "build-start",
      summary: "Plan approved · start build",
      actionLabel: "Start build",
      target: { surface: "step", step: "implement" },
      urgent: "amber",
      since: sinceOf(task, now),
    }
  }
  return null
}

function verifyOrRecoveryAttention(task: AttentionTaskInput, now: number): TaskAttention | null {
  const open = (task.live?.needs ?? []).filter((n) => n.state === "open")
  const [first] = open
  if (first) {
    return {
      kind: "verify-need",
      summary: open.length === 1 ? first.what : `${open.length} things only you can set`,
      actionLabel: "Open",
      target: { surface: "need", step: flowStepOf(task.stage) ?? "verify" },
      urgent: "amber",
      since: sinceOf(task, now),
    }
  }
  const moved = task.verifyMode === "rechecking"
  const theirs = rechecks(task, now) || agentsHold(task, now)
  if (task.stage === "verify" && (moved || task.verifyMode === "yours") && !theirs) {
    return {
      kind: "verify-approval",
      summary: moved ? "Changed since the review" : "Verify passed · ready to review",
      actionLabel: "Review & approve",
      target: { surface: "verify-review" },
      urgent: "amber",
      since: sinceOf(task, now),
    }
  }
  const status = shellStatus(task, now)
  if (status.state === "stopped" && task.stage !== "shipped" && task.stage !== "abandoned") {
    const target: AttentionTarget = { surface: "conversation" }
    return {
      kind: "session-stalled",
      summary: task.stopped ?? (status.doing || "Session stopped early"),
      // Its session still runs, so a message is all it takes.
      actionLabel: task.stopped === undefined ? "Continue" : "Send a message",
      target,
      urgent: stoppedByPerson(task.stopped) ? "neutral" : "danger",
      since: sinceOf(task, now),
    }
  }
  return null
}

/** Resolve the single highest-priority actionable attention item for a task, or null. */
export function resolveTaskAttention(
  task: AttentionTaskInput,
  now = Date.now(),
): TaskAttention | null {
  if (task.archived || task.stage === "abandoned" || task.handedBack !== undefined) return null
  if (task.stage === "shipped") {
    if (task.pullRequest?.state === "open" && task.pullRequest.attention === true) {
      return {
        kind: "pr-attention",
        summary: "Pull request needs attention",
        actionLabel: "View PR",
        target: { surface: "verify-review" },
        urgent: "amber",
        since: sinceOf(task, now),
      }
    }
    return null
  }
  const first = terminalAttention(task, now) ?? undeliveredWakeAttention(task, now)
  if (first !== null || drawsPage(task, now)) return first
  return (
    unwrittenPlanAttention(task, now) ??
    factoryAttention(task, now) ??
    workflowAttention(task, now) ??
    verifyOrRecoveryAttention(task, now)
  )
}
