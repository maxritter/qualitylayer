// Where the Plan's approval stands, for the line under its title: still written, open for the person,
// or behind them. Read from the task's gate and, once a later gate took its place, from the run. And
// whether the result's approval stands, and whether an open one is asked of the person yet.

import { pageAhead } from "../../../core/factory-runtime/stage-hold.ts"
import { undeliveredWakeAttention } from "../../../core/interaction-shell/attention-agent.ts"
import { planUnwritten } from "../../../core/interaction-shell/status-helpers.ts"
import { livenessOf } from "../../../core/live/liveness.ts"
import { agentsHold } from "../../../core/stop/drawing.ts"
import { STANDARD_FACTORY_ID } from "../../../factory-contracts.ts"
import type { TaskDetail } from "../../api.ts"
import { pendingGate, personVerify, reviewGate } from "../../model-core.ts"
import { asksPermission } from "../readiness.ts"

export type PlanApproval = {
  /** open: the gate waits for you. writing: the agent has not opened it. decided: it is behind you. */
  phase: "open" | "writing" | "decided"
  /** Why Approve is locked now; null when it is not. */
  locked: string | null
  /** Approve waits while the planner folds a late answer in: when the person sent it. */
  folding?: number
  /** `unasked`: this task goes on without the person's approval of its Plan. */
  decided?: { decision: string; at?: number; unasked?: true }
}

const settledInRun = ({ factoryRun }: TaskDetail) =>
  factoryRun?.attempts
    .findLast(({ surface }) => surface === "plan")
    ?.gates.find(({ state }) => state === "approved" || state === "skipped")

export function planApproval(task: TaskDetail): PlanApproval {
  const gate = reviewGate(task)
  if (pendingGate(task)?.endsWith("plan.md")) {
    const locked = gate?.locked ?? null
    return {
      phase: "open",
      locked,
      ...(locked !== null && gate?.folding !== undefined ? { folding: gate.folding } : {}),
    }
  }
  const decided = gate?.target.endsWith("plan.md") === true && gate.decision !== "pending"
  // Reproduce stands before Bugfix's Plan on Implement's place: nobody has approved a Plan yet.
  if (!decided && (task.stage === "plan" || pageAhead(task.factoryRun, "plan")))
    return { phase: "writing", locked: null }
  // Once a later gate opened, the approval's time is in the run: the task's gate is that later one.
  const settled = settledInRun(task)
  const at = decided ? gate?.decided : settled?.decidedAt
  return {
    phase: "decided",
    locked: null,
    decided: {
      decision: decided ? (gate?.decision ?? "approved") : "approved",
      ...(at !== undefined ? { at } : {}),
      ...(settled?.state === "skipped" ? { unasked: true as const } : {}),
    },
  }
}

/** The result waits for the person's approval, by the task's gate or by a factory's own final one. */
export function resultPending(task: TaskDetail): boolean {
  if (task.archived) return false
  if (personVerify(task) && pendingGate(task) === "final") return true
  const run = task.factoryRun
  // Standard declares its gate when Verify starts. Only the final document gate opens review.
  return (
    run?.status === "waiting-human" &&
    run.factoryId !== STANDARD_FACTORY_ID &&
    run.attempts.some(
      (attempt) =>
        attempt.attemptId === run.executingAttemptId &&
        attempt.surface === "verify" &&
        attempt.gates.some((gate) => gate.kind === "approve" && gate.state === "pending"),
    )
  )
}

/**
 * An approval that stands is asked now: nobody still writes, reads or checks what it is about, and its
 * agent waits for no permission, which comes first.
 */
export const approvalAsked = (task: TaskDetail, now: number): boolean =>
  (reviewGate(task)?.locked ?? null) === null &&
  !planUnwritten(task) &&
  !agentsHold(task, now) &&
  !asksPermission(task, now)

/**
 * Whether the planner has yet to bring the Plan's text in line with the person's edit of its page: it
 * has not ended a turn since it heard of it, and what it wrote it may still be writing.
 */
function editOnItsWay(task: TaskDetail, now: number): boolean {
  const edited = pendingGate(task) === null ? undefined : task.gate?.edited
  if (edited === undefined) return false
  const signals = task.live?.signals
  // It has not heard of it: what it did since was about something else.
  if (task.pendingWake) return true
  if (signals?.end?.kind === "turn-end" && signals.end.at > edited.at) return false
  const working = signals != null && livenessOf(signals, now).state === "working"
  return working || !edited.written
}

const TAKING_EDIT = {
  label: "Taking in your edit",
  explanation: "The planner brings the Plan's text in line with the page. Click to approve anyway.",
}
/** No planner has the edit: the bar at the top offers Wake agent. */
const EDIT_WAITS = {
  label: "Waiting for the planner",
  explanation: "Your edit has not reached the planner yet. Click to approve anyway.",
}

/** What Approve says while the person's edit is on its way; null once nothing is. */
export function editWait(task: TaskDetail, now: number) {
  if (!editOnItsWay(task, now)) return null
  const asleep = undeliveredWakeAttention(task, now) !== null
  return { asleep, ...(asleep ? EDIT_WAITS : TAKING_EDIT) }
}
