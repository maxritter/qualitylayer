import { agentAtWork, shellStatus } from "../../core/interaction-shell/status.ts"
import { agoShort } from "../../core/live/liveness.ts"
import type { TaskDetail } from "../api.ts"
import { clockWords } from "./progress/work-facts.ts"

const QUIET_THINKING_MS = 15_000

/** A draft names work only while an attached agent is actually working or quietly thinking. */
export function stepIsWorking(task: TaskDetail, now = Date.now()): boolean {
  const attached =
    task.session != null ||
    task.live?.signals != null ||
    task.helpers.some((helper) => helper.state === "running")
  if (!attached) return false
  const status = shellStatus(task, now)
  // An agent whose turn is over while its reviewers read is at work, as the sidebar says too.
  if (status.state === "working" || status.state === "waits-for-you") return agentAtWork(task, now)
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
