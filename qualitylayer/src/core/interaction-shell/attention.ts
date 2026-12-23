// Single canonical Needs-you resolver shared across Sidebar, Home, notifications, and TaskView.
// Hard invariant: a task only returns a non-null TaskAttention when there is a concrete reason,
// target surface, and clickable resolution.

import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import type { AttentionTarget, TaskAttention } from "../../interaction/contracts.ts"
import { stageBlocked, stageGateHold, standardDecides } from "../factory-runtime/stage-hold.ts"
import { flowStepOf, type GateMode } from "../flow.ts"
import { livenessOf } from "../live/liveness.ts"
import { stoppedByPerson } from "../run/contracts.ts"
import { STARTUP_PROMPT_LINES, type StartupPrompt } from "../run/startup-prompt.ts"
import { drawsPage } from "../stop/drawing.ts"
import { shellStatus } from "./shell-status.ts"
import { PLAN_UNWRITTEN, planUnwritten, type StatusInput } from "./status-helpers.ts"

export type AttentionTaskInput = StatusInput & {
  startupPrompt?: StartupPrompt
  gateMode?: GateMode
  verifyMode?: string | null
  waitingSince?: number | null
  created?: number
  pullRequest?: { state?: string; attention?: boolean } | null
  factoryRun?: ResolvedFactoryRun | null
  factoryReadinessIssue?: {
    projectId: string
    checkoutId: string
    factoryId: string
    workerId?: string
    summary: string
  } | null
}

function sinceOf(task: AttentionTaskInput, fallback: number): number {
  return task.waitingSince ?? task.created ?? fallback
}

function terminalAttention(task: AttentionTaskInput, now: number): TaskAttention | null {
  if (task.startupPrompt !== undefined) {
    return {
      kind: "startup-prompt",
      summary: STARTUP_PROMPT_LINES[task.startupPrompt],
      actionLabel: "Focus Terminal",
      target: { surface: "terminal" },
      urgent: "amber",
      since: sinceOf(task, now),
    }
  }
  const signals = task.live?.signals ?? null
  if (signals !== null) {
    const lv = livenessOf(signals, now)
    if (lv.state === "permission") {
      const detail = signals.tool?.words
        ? `Permission · ${signals.tool.words}`
        : "Permission needed in Terminal"
      return {
        kind: "permission",
        summary: detail,
        actionLabel: "Focus Terminal",
        target: { surface: "terminal" },
        urgent: "amber",
        since: lv.at,
      }
    }
  }
  return null
}

const UNDELIVERED_WAKE_DELAY_MS = 15_000

const WAKE_LABELS: Readonly<Record<string, string>> = {
  "gate-approved": "Plan approval waiting for agent",
  "gate-changes": "Change request waiting for agent",
  "answers-ready": "Your answers waiting for agent",
  "feedback-batch": "Your feedback waiting for agent",
  "need-resolved": "Resolved prerequisite waiting for agent",
  "jira-sync": "Jira update waiting for agent",
  "review-done": "Review result waiting for agent",
}

const PAST_PLAN_STAGES = new Set(["verify", "shipped", "abandoned"])

function isStalePlanWake(task: AttentionTaskInput, trigger: string): boolean {
  if (trigger !== "gate-approved") return false
  if (PAST_PLAN_STAGES.has(task.stage)) return true
  return task.stage === "implement" && task.action !== "implement"
}

function undeliveredWakeAttention(task: AttentionTaskInput, now: number): TaskAttention | null {
  const wake = task.pendingWake
  if (!wake || isStalePlanWake(task, wake.trigger)) return null
  // The run waits on the person again, so the agent has gone on from the last gate's decision.
  if (wake.trigger === "factory-gate" && task.factoryRun?.status === "waiting-human") return null
  // A failed fresh-build launch has no queued continue wake (count === 0): let Start build surface instead.
  if (wake.count === 0 && wake.trigger === "gate-approved" && task.action === "implement")
    return null
  const failed = Boolean(wake.error)
  const stale = wake.count > 0 && now - wake.since >= UNDELIVERED_WAKE_DELAY_MS
  if (!failed && !stale) return null
  return {
    kind: "undelivered-wake",
    summary: wake.error ?? WAKE_LABELS[wake.trigger] ?? "Wake-up waiting for agent",
    actionLabel: "Wake agent",
    target: { surface: "wake" },
    urgent: failed ? "danger" : "amber",
    since: wake.since,
  }
}

function isPendingPlanGate(task: AttentionTaskInput): boolean {
  if (task.stage !== "plan" || task.gate?.decision !== "pending") return false
  return !task.gate.settled && !task.gate.locked
}

const waitingQuestion = (task: AttentionTaskInput) =>
  (task.question === undefined ? task.live?.question : task.question) ?? null

const openBatchCount = (task: AttentionTaskInput): number =>
  task.batch?.members.filter((m) => m.answer === undefined).length ?? 0

/**
 * The questions the person owes before the approval they stand at; the approval's own question is not
 * one of them. The list's report leaves a Plan approval's own question out, so there it is a real one.
 */
export function questionsBeforeApproval(task: AttentionTaskInput): number {
  const question = waitingQuestion(task)
  const listed = task.question === undefined && task.stage === "plan"
  const approval =
    !listed && question?.gate != null && !("item" in question && question.item !== undefined)
  return Math.max(question !== null && !approval ? 1 : 0, openBatchCount(task))
}

const questionsHoldPlan = (task: AttentionTaskInput): boolean =>
  task.stage === "plan" && questionsBeforeApproval(task) > 0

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

const planApproval = (task: AttentionTaskInput, now: number): TaskAttention => ({
  kind: "plan-approval",
  summary: "Plan ready to approve",
  actionLabel: "Review the Plan",
  target: { surface: "step", step: "plan" },
  urgent: "amber",
  since: sinceOf(task, now),
})

function workflowAttention(task: AttentionTaskInput, now: number): TaskAttention | null {
  const step = flowStepOf(task.stage) ?? "plan"
  const question = waitingQuestion(task)
  const openBatch = openBatchCount(task)
  if (question !== null || openBatch > 0) {
    const count = Math.max(openBatch, question !== null ? 1 : 0)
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
  const openNeeds = (task.live?.needs ?? []).filter((n) => n.state === "open").length
  if (openNeeds > 0) {
    return {
      kind: "verify-need",
      summary: openNeeds === 1 ? "1 prerequisite needs you" : `${openNeeds} prerequisites need you`,
      actionLabel: "Review need",
      target: { surface: "need", step: flowStepOf(task.stage) ?? "verify" },
      urgent: "amber",
      since: sinceOf(task, now),
    }
  }
  if (
    task.stage === "verify" &&
    (task.verifyMode === "yours" || task.verifyMode === "rechecking")
  ) {
    return {
      kind: "verify-approval",
      summary:
        task.verifyMode === "rechecking"
          ? "Rechecking your Verify feedback"
          : "Verify passed · ready to review",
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
      actionLabel: task.stopped === undefined ? "Resume" : "Send a message",
      target,
      urgent: stoppedByPerson(task.stopped) ? "neutral" : "danger",
      since: sinceOf(task, now),
    }
  }
  return null
}

function factoryAttention(task: AttentionTaskInput, now: number): TaskAttention | null {
  if (task.factoryReadinessIssue) {
    const issue = task.factoryReadinessIssue
    return {
      kind: "factory-readiness",
      summary: issue.summary,
      actionLabel: "Fix readiness",
      target: {
        surface: "factory-readiness",
        projectId: issue.projectId,
        checkoutId: issue.checkoutId,
        factoryId: issue.factoryId,
        ...(issue.workerId ? { workerId: issue.workerId } : {}),
      },
      urgent: "amber",
      since: sinceOf(task, now),
    }
  }
  const run = task.factoryRun
  if (!run) return null
  const activeAttempt = run.attempts.find((a) => a.attemptId === run.executingAttemptId)
  if (activeAttempt && (stageBlocked(run) !== null || run.status === "blocked-recovery")) {
    return {
      kind: "factory-blocked",
      summary:
        activeAttempt.recoveryAction?.label ??
        activeAttempt.error ??
        `${activeAttempt.stageLabel} needs recovery`,
      actionLabel: `Review ${activeAttempt.stageLabel}`,
      target: {
        surface: "factory-stage",
        factoryRunId: run.runId,
        stageId: activeAttempt.stageId,
        attemptId: activeAttempt.attemptId,
      },
      urgent: "danger",
      since: activeAttempt.endedAt ?? run.updatedAt ?? sinceOf(task, now),
    }
  }
  // Approve is locked until the person answers, so the questions are what needs them.
  if (run.status === "waiting-human" && activeAttempt && !questionsHoldPlan(task)) {
    const pendingGate = activeAttempt.gates.find((g) => g.state === "pending")
    const stage = run.pinnedSpec.blueprint.stages[activeAttempt.stageId]
    const standard = stage && pendingGate ? standardDecides(stage, pendingGate) : false
    // The Plan holds no change to review: its approval is the header's.
    if (standard && stage?.surface === "plan") return planApproval(task, now)
    // A factory's own stage has no change to review: the person decides on what it recorded.
    const own = stageGateHold(run)
    const [summary, actionLabel] =
      pendingGate?.kind === "publish"
        ? ["ready to create PR", "Review PR"]
        : own !== null
          ? ["your decision", `Review ${activeAttempt.stageLabel}`]
          : ["ready to approve", "Review changes"]
    return {
      kind: "factory-gate",
      summary: `${activeAttempt.stageLabel} · ${summary}`,
      actionLabel,
      // Verify's own page is where the person already stands, so its decision opens the diff.
      target: standard
        ? { surface: "change-review" }
        : {
            surface: "factory-stage",
            factoryRunId: run.runId,
            stageId: activeAttempt.stageId,
            attemptId: activeAttempt.attemptId,
            ...(pendingGate ? { gateId: pendingGate.gateId } : {}),
          },
      urgent: "amber",
      since: run.updatedAt ?? sinceOf(task, now),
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
