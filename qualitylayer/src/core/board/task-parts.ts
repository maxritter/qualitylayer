// The parts of a large change as its own task counts them: `done`, the final approval and the App's lists
// read them here, so all agree on what has still to ship.

import type { Ctx } from "../../ctx.ts"
import { leftNow } from "../done/left-open.ts"
import type { Task } from "../task/store.ts"
import { updateProgress } from "./progress.ts"
import { readLedger } from "./store.ts"
import type { BoardCard } from "./types.ts"

/** The name `done` gives a part that has not shipped. */
export const partName = (id: string): string => `part:${id}`

/** The card of the task and its parts, without those put away or left with the person's reason. */
export async function partsOfTask(
  ctx: Ctx,
  task: Task,
): Promise<{ whole: BoardCard; parts: BoardCard[]; open: BoardCard[] } | null> {
  if (task.stage !== "implement" && task.stage !== "verify") return null
  const repo = { root: task.repoRoot, id: task.repoId }
  const { cards } = await readLedger(ctx, repo)
  const whole = cards.find((card) => card.task === `${task.repoId}~${task.slug}`)
  const all = cards.filter(({ partOf }) => whole !== undefined && partOf === whole.id)
  if (whole === undefined || all.length === 0) return null
  // The Board is saved as the App last saw it; a part may have shipped since.
  for (const part of all) if (part.state !== "shipped") await updateProgress(ctx, repo, part)
  const left = await leftNow(ctx, task)
  const parts = all.filter(({ id, state }) => state !== "archived" && !left.has(partName(id)))
  return { whole, parts, open: parts.filter(({ state }) => state !== "shipped") }
}

/** What stands in Approve's place while parts have not shipped; null for every other task. */
export async function partsLock(ctx: Ctx, task: Task): Promise<string | null> {
  const open = (await partsOfTask(ctx, task))?.open.length ?? 0
  return open === 0 ? null : `Waits for ${open === 1 ? "1 part" : `${open} parts`} to ship`
}
