import type { Ctx } from "../../ctx.ts"
import { pendingRunApproval } from "../conversation/approvals.ts"
import { listRuns, readRun } from "../run/registry.ts"
import type { Task } from "../task/store.ts"

type RunRecord = ReturnType<typeof listRuns>[number]

function runTaskId(run: RunRecord): string | undefined {
  if (run.task !== undefined) return run.task
  return run.purpose.kind === "task" ? run.purpose.task : undefined
}

function isSameLivePermissionRun(
  current: RunRecord | null,
  run: RunRecord,
  taskId: string,
  runtimeDir: string,
): current is RunRecord {
  if (current?.terminalPrompt !== "permission") return false
  if (current.status !== "running" && current.status !== "starting") return false
  const sameRun =
    current.generation === run.generation && current.nativeSession === run.nativeSession
  return sameRun && runTaskId(current) === taskId && current.taskRuntimeDir === runtimeDir
}

/** A permission one of the task's agents asks for now, and since when; null when none does. */
export async function permissionAsked(
  ctx: Ctx,
  task: Task,
): Promise<{ since: number | null } | null> {
  const taskId = `${task.repoId}~${task.slug}`
  for (const run of listRuns(ctx.home)) {
    if (runTaskId(run) !== taskId || run.taskRuntimeDir !== task.runtimeDir) continue
    const request = await pendingRunApproval(ctx, run)
    if (request) return { since: Date.parse(request.createdAt) }
    const current = readRun(ctx.home, run.id)
    if (isSameLivePermissionRun(current, run, taskId, task.runtimeDir)) {
      const since = Date.parse(current.waitSince ?? current.updatedAt)
      return { since: Number.isFinite(since) ? since : null }
    }
  }
  return null
}
