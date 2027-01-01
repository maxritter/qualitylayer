// The states in which no turn of the agent is under way: the work is over, the person decides, or it stopped.

import type { AgentStatus } from "../../interaction/contracts.ts"
import { agentName, type Liveness, type LiveSignals } from "../live/liveness.ts"
import { STARTUP_PROMPT_LINES, type StartupPrompt } from "../run/startup-prompt.ts"
import { buildsNextLine } from "../task/builds-next.ts"
import { invokeOf, limitWords, type StatusInput, workEnded } from "./status-helpers.ts"

export type ShellTask = StatusInput & { startupPrompt?: StartupPrompt }

export type ShellBase = Omit<AgentStatus, "state" | "doing">

/** How a run ends that ships nothing: one in the background, or a review of someone's pull request; null for any other. */
export function endedWord({
  background,
  kind,
}: {
  background?: true
  kind?: string
} = {}): "Done" | "Reviewed" | null {
  if (background) return "Done"
  return kind === "review" ? "Reviewed" : null
}

/** The task's work is over: archived, shipped or closed. */
function finishedStatus(task: ShellTask, base: ShellBase): AgentStatus | null {
  const done = { ...base, state: "step-done" as const, openItems: 0, blocked: false }
  if (task.archived) return { ...done, doing: "Archived" }
  if (!workEnded(task)) return null
  return {
    ...done,
    doing: task.stage === "shipped" ? (endedWord(task.factory) ?? "Shipped") : "Closed",
  }
}

/** Nothing can go on before the person decides, whatever the agent's signals say. */
function decisionStatus(task: ShellTask, base: ShellBase): AgentStatus | null {
  const waits = { ...base, state: "waits-for-you" as const, blocked: true }
  // The agent waits on its own start-up question (trust this folder, …), which only its terminal shows.
  if (task.startupPrompt !== undefined)
    return { ...waits, doing: STARTUP_PROMPT_LINES[task.startupPrompt] }
  // A factory's own stage waits at its gate: the person decides on that stage's page.
  if (!task.factory?.gate) return null
  return {
    ...waits,
    openItems: Math.max(base.openItems, 1),
    doing: `${task.factory.stageLabel ?? "The stage"} · your decision`,
  }
}

/** The Plan is approved and no build runs yet. */
function approvedPlanStatus(task: ShellTask, base: ShellBase, ask: boolean): AgentStatus | null {
  if (task.action !== "implement" || ask) return null
  return {
    ...base,
    state: "step-done",
    // Approved for its own outside session: who builds next, as the Implement header says it.
    doing:
      buildsNextLine(
        task.start,
        (agent) => (agent === "other" || agent === "" ? "your agent" : agentName(agent)),
        task.gate?.decided,
      ) ?? "Plan approved · choose how to implement",
    resume: `${invokeOf(base.agent)} implement ${task.slug}`,
  }
}

/** Where the task stands when no turn of the agent decides it; null while one does. */
export const settledStatus = (task: ShellTask, base: ShellBase, ask: boolean): AgentStatus | null =>
  finishedStatus(task, base) ?? decisionStatus(task, base) ?? approvedPlanStatus(task, base, ask)

export function stoppedOrLimitedStatus(params: {
  task: ShellTask
  base: ShellBase
  life: Liveness["state"] | null
  signals: LiveSignals | null
  verifying: boolean
  verifyIntervention: boolean
  resume: string
  now: number
}): AgentStatus | null {
  const { task, base, life, signals, verifying, verifyIntervention, resume, now } = params
  if (task.stopped !== undefined && !verifyIntervention) {
    return { ...base, state: "stopped", doing: `${agentName(base.agent)} stopped`, resume: null }
  }
  if (life === "stopped") {
    return { ...base, state: "stopped", doing: `${agentName(base.agent)} stopped`, resume }
  }
  // Held by the agent's plan limit: nothing runs until it resets, so no spinner. With a resume
  // planned QualityLayer goes on by itself; without one the person continues the session.
  if (signals?.limit != null && !verifyIntervention) {
    const planned = signals.limit.resumeAt != null
    const asks = !verifying && !planned
    return {
      ...base,
      state: asks ? "waits-for-you" : "quiet",
      blocked: asks,
      doing: limitWords(signals.limit, now).row,
      resume: planned ? null : resume,
    }
  }
  return null
}
