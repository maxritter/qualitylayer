// How many parts of a large change have shipped, for its row in the lists.

import { partsOfTask } from "../core/board/task-parts.ts"
import type { Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import type { TaskSummary } from "./api-types.ts"

/** The parts of the task's card on the Board; nothing before its Plan is approved, or without any. */
export async function largeChangeOf(
  ctx: Ctx,
  task: Task,
): Promise<Pick<TaskSummary, "largeChange">> {
  const parts = (await partsOfTask(ctx, task).catch(() => null))?.parts ?? []
  if (parts.length === 0) return {}
  const shipped = parts.filter(({ state }) => state === "shipped").length
  return { largeChange: { shipped, of: parts.length } }
}
