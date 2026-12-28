import { readPendingWakes } from "../core/run/pending-wake.ts"
import { isTerminal, type Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import type { TaskSummary } from "./api-types.ts"
import { taskRunsSorted } from "./task-runs.ts"

/** What still waits to reach the task's agent, or why the last Plan handover failed. */
export async function pendingWakeOf(
  ctx: Ctx,
  task: Task,
): Promise<TaskSummary["pendingWake"] | undefined> {
  if (isTerminal(task.stage)) return undefined
  const key = `${task.repoId}~${task.slug}`
  const wakes = await readPendingWakes(ctx, task)
  const erroredRun =
    taskRunsSorted(ctx, task).find(
      (run) => run.pendingHandover?.task === key && Boolean(run.pendingHandover.error),
    ) ?? null
  const error = erroredRun?.pendingHandover?.error
  if (wakes.length === 0 && !error) return undefined
  const oldest = wakes[0]
  const since =
    oldest?.createdAt ??
    (erroredRun?.pendingHandover?.requestedAt
      ? Date.parse(erroredRun.pendingHandover.requestedAt) || ctx.clock.now()
      : ctx.clock.now())
  return {
    count: wakes.length,
    since,
    trigger: oldest?.trigger.kind ?? "gate-approved",
    ...(wakes.some(({ trigger }) => trigger.kind === "answers-ready" && trigger.more === true)
      ? { more: true as const }
      : {}),
    ...(error ? { error } : {}),
  }
}
