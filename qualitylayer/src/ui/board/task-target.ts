// Where a click on a Board card leads: its task's own page, on the machine that runs it.

import type { BoardCard } from "../../core/board/types.ts"
import type { Route } from "../hooks-route.ts"

/**
 * Where a card's task opens: its waiting move (Start the build → Implement, Review the change →
 * Verify, Answer a question → the Plan's questions), on the machine that runs it.
 */
type TaskTarget = { route: Route } | { hash: string }
export function taskTarget(card: BoardCard): TaskTarget | undefined {
  const task = card.task
  if (!task) return undefined
  const move = card.state === "needs-you" ? card.status : undefined
  const doc =
    move === "Start the build" ? "implement" : move === "Review the change" ? "verify" : null
  if (card.remote) {
    const suffix = doc ? `/${doc}` : ""
    return {
      hash: `#/machine/${encodeURIComponent(card.remote.machine)}/task/${encodeURIComponent(card.remote.task)}${suffix}`,
    }
  }
  return {
    route: {
      view: "task",
      id: task,
      doc,
      ...(move === "Answer a question" ? { focus: "plan" } : {}),
    },
  }
}

/**
 * A card waiting for the person or running with agents opens its task straight away, as Home's
 * rows do. Unavailable workflows, failed starts and an offline machine keep the card's dialog.
 */
export function directTarget(card: BoardCard, machineOffline: boolean): TaskTarget | undefined {
  if (card.state !== "needs-you" && card.state !== "active") return undefined
  if (card.status === "Workflow unavailable") return undefined
  if (card.remote && machineOffline) return undefined
  return taskTarget(card)
}

export function openTarget(target: TaskTarget, go: (route: Route) => void) {
  if ("hash" in target) window.location.hash = target.hash
  else go(target.route)
}
