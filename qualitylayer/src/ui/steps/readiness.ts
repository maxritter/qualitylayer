import { agentAtWork, shellStatus } from "../../core/interaction-shell/status.ts"
import { agoShort, livenessOf } from "../../core/live/liveness.ts"
import type { TaskDetail } from "../api.ts"
import { clockWords } from "./progress/work-facts.ts"

const QUIET_THINKING_MS = 15_000

/** The agent asked for a permission in its own window and does nothing until the person answers. */
export const asksPermission = ({ live }: Pick<TaskDetail, "live">, now: number): boolean =>
  live?.signals != null && livenessOf(live.signals, now).state === "permission"

/** It waits for the person: for a permission, or for the answer to a question. */
function waitsForAnswer(task: TaskDetail, now: number): boolean {
  const question = task.question === undefined ? task.live?.question : task.question
  return question != null || asksPermission(task, now)
}

/** A draft names work only while an attached agent is actually working or quietly thinking. */
export function stepIsWorking(task: TaskDetail, now = Date.now()): boolean {
  const attached =
    task.session != null ||
    task.live?.signals != null ||
    task.helpers.some((helper) => helper.state === "running")
  if (!attached) return false
  const status = shellStatus(task, now)
  // An agent whose turn is over while its reviewers read is at work, as the sidebar says too.
  if (status.state === "waits-for-you") return !waitsForAnswer(task, now) && agentAtWork(task, now)
  if (status.state === "working") return agentAtWork(task, now)
  return (
    status.state === "quiet" && status.doing !== "No active turn" && status.signals?.limit == null
  )
}

/**
 * What it is quiet over, once that is worth saying: its own background work, or a long thought. The
 * commands, files and searches of the session stand in the Agent panel: on a step's page they say nothing.
 */
export function quietWords(task: TaskDetail, now: number): string | undefined {
  const signals = task.live?.signals
  if (task.live?.backgroundRunning && signals?.end)
    return `Waits for its own background work since ${clockWords(signals.end.at, now)}`
  if (signals?.modelWaiting !== true || signals.tool != null) return undefined
  const last = shellStatus(task, now).lastActivity
  if (last === null) return undefined
  const age = Math.max(0, now - last)
  return age >= QUIET_THINKING_MS ? `Thinking for ${agoShort(age)}` : undefined
}
