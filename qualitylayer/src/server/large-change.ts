// How many parts of a large change have shipped, for its row in the lists.

import { readLedger } from "../core/board/store.ts"
import type { Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import type { TaskSummary } from "./api-types.ts"

/** The parts of the task's card on the Board; nothing before its Plan is approved, or without any. */
export async function largeChangeOf(
  ctx: Ctx,
  project: string,
  task: Task,
): Promise<Pick<TaskSummary, "largeChange">> {
  if (task.stage !== "implement" && task.stage !== "verify") return {}
  const { cards } = await readLedger(ctx, { id: project }).catch(() => ({ cards: [] }))
  const whole = cards.find((card) => card.task === `${project}~${task.slug}`)
  const parts = cards.filter(
    ({ partOf, state }) => whole !== undefined && partOf === whole.id && state !== "archived",
  )
  if (parts.length === 0) return {}
  const shipped = parts.filter(({ state }) => state === "shipped").length
  return { largeChange: { shipped, of: parts.length } }
}
