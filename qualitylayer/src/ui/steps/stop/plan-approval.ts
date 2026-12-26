// Where the Plan's approval stands, for the line under its title: still written, open for the person,
// or behind them. Read from the task's gate and, once a later gate took its place, from the run.

import { pageAhead } from "../../../core/factory-runtime/stage-hold.ts"
import { flattenItems, type ItemAnswer } from "../../../core/items.ts"
import { livenessOf } from "../../../core/live/liveness.ts"
import type { TaskDetail } from "../../api.ts"
import { pendingGate, reviewGate } from "../../model-core.ts"

export type PlanApproval = {
  /** open: the gate waits for you. writing: the agent has not opened it. decided: it is behind you. */
  phase: "open" | "writing" | "decided"
  /** Why Approve is locked now; null when it is not. */
  locked: string | null
  /** Approve waits while the planner folds a late answer in: when the person sent it. */
  folding?: number
  decided?: { decision: string; at?: number }
}

const approvedAt = ({ factoryRun }: TaskDetail): number | undefined =>
  factoryRun?.attempts
    .findLast(({ surface }) => surface === "plan")
    ?.gates.find(({ state }) => state === "approved")?.decidedAt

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
  const at = decided ? gate?.decided : approvedAt(task)
  return {
    phase: "decided",
    locked: null,
    decided: {
      decision: decided ? (gate?.decision ?? "approved") : "approved",
      ...(at !== undefined ? { at } : {}),
    },
  }
}

/**
 * Whether the planner has yet to bring the Plan's text in line with the person's edit of its page: it
 * has not ended a turn since it was told, and what it wrote it may still be writing.
 */
export function editOnItsWay(task: TaskDetail, now: number): boolean {
  const edited = pendingGate(task) === null ? undefined : task.gate?.edited
  if (edited === undefined) return false
  const signals = task.live?.signals
  if (signals?.end?.kind === "turn-end" && signals.end.at > edited.at) return false
  const working = signals != null && livenessOf(signals, now).state === "working"
  return working || !edited.written
}

/** The Plan's own calls the person has not answered yet, a pick not sent yet counted as answered. */
export const callsLeftOf = (
  task: Pick<TaskDetail, "items">,
  answers: Readonly<Record<string, ItemAnswer>>,
): number =>
  flattenItems(task.items ?? []).filter(
    (item) =>
      item.step === "plan" &&
      item.call !== undefined &&
      item.state === "open" &&
      answers[item.id] === undefined,
  ).length
