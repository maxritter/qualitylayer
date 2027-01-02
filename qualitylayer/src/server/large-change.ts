// How many parts of a large change have shipped, for its row in the lists.

import { heldUp, shippedOf } from "../core/board/search.ts"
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
  const holds = parts.flatMap((part) => (part.task && heldUp(parts, part).length ? part.task : []))
  return { largeChange: { ...shippedOf(parts), ...(holds.length ? { holds } : {}) } }
}

/** The approved parts another one waits for say so themselves: their pull request is the person's next step. */
export function markHolding(tasks: TaskSummary[]): TaskSummary[] {
  const holding = new Set(tasks.flatMap(({ largeChange }) => largeChange?.holds ?? []))
  return tasks.map((task) =>
    holding.has(task.id) && !task.pullRequest ? { ...task, holdsPart: true as const } : task,
  )
}
