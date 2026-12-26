import type { RunRecord } from "../core/run/contracts.ts"
import { runTaskLeaseKey } from "../core/run/lease.ts"
import { listRuns } from "../core/run/registry.ts"
import type { Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"

/** The task's agent sessions, newest start first. */
export function taskRunsSorted(ctx: Ctx, task: Task): RunRecord[] {
  const key = `${task.repoId}~${task.slug}`
  return listRuns(ctx.home)
    .filter((run) => runTaskLeaseKey(run) === key)
    .sort(
      (a, b) =>
        (Date.parse(b.startedAt) || 0) - (Date.parse(a.startedAt) || 0) ||
        b.generation - a.generation ||
        b.id.localeCompare(a.id),
    )
}

export function newestTaskRun(ctx: Ctx, task: Task): RunRecord | null {
  const runs = taskRunsSorted(ctx, task)
  const active = runs.find((run) => ["running", "starting", "validated"].includes(run.status))
  if (active) return active
  const resumable = runs.find((run) => canAutoResume(run))
  return resumable ?? runs[0] ?? null
}

export function userPaused(run: RunRecord): boolean {
  const cancelled =
    run.recovery?.generation === run.generation && run.recovery.state === "cancelled"
  return run.intent?.state === "paused" || cancelled
}

export function canAutoResume(run: RunRecord): boolean {
  if (userPaused(run) || run.agent === "other" || !run.nativeSession) return false
  return run.status === "stopped" || run.status === "failed"
}
