import type { RunRecord } from "./contracts.ts"

/** The session and the agent that work on the task by their own signals; absent before any spoke. */
type TaskAgent = { session?: string | null | undefined; agent?: string | null | undefined }

/** A planner the App ran has ended, and nothing took its place: the sidebar and the Board ask this one. */
export function plannerExited(run: RunRecord, now: TaskAgent): boolean {
  if (run.status !== "stopped" || run.handedOff !== undefined || !run.nativeSession) return false
  if (run.purpose.kind === "task" && run.purpose.phase !== "planning") return false
  if (run.fresh?.generation === run.generation && run.fresh.state !== "started") return false
  return (
    (now.session ?? run.nativeSession) === run.nativeSession &&
    (now.agent ?? run.agent) === run.agent
  )
}
