// The parts of a large change as its own task counts them: `done`, the final approval and the App's lists
// read them here, so all agree on what has still to ship.

import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { updateProgress } from "./progress.ts"
import { counts } from "./search.ts"
import { type Ledger, readLedger } from "./store.ts"
import type { BoardCard } from "./types.ts"

/** The name `done` gives a part that has not shipped. */
export const partName = (id: string): string => `part:${id}`

type Parts = {
  whole: BoardCard
  /** Those the large change still counts. */
  parts: BoardCard[]
  /** Those of them that have not shipped. */
  open: BoardCard[]
  /** The ids of the others. */
  gone: string[]
  claims: Ledger["claims"]
}

/** The parts of the task's large change as they stand now; null where it has none. */
export async function partsOfTask(ctx: Ctx, task: Task): Promise<Parts | null> {
  if (task.stage !== "implement" && task.stage !== "verify") return null
  const repo = { root: task.repoRoot, id: task.repoId }
  const { cards, claims } = await readLedger(ctx, repo)
  const whole = cards.find((card) => card.task === `${task.repoId}~${task.slug}`)
  const all = cards.filter(({ partOf }) => whole !== undefined && partOf === whole.id)
  if (whole === undefined || all.length === 0) return null
  // The Board is saved as the App last saw it; since then a part may have shipped, or be open again.
  for (const part of all) await updateProgress(ctx, repo, part)
  const parts = all.filter(counts)
  const gone = all.flatMap((part) => (counts(part) ? [] : part.id))
  return { whole, parts, open: parts.filter(({ state }) => state !== "shipped"), gone, claims }
}

/** What stands in Approve's place while parts have not shipped; null for every other task. */
export async function partsLock(ctx: Ctx, task: Task): Promise<string | null> {
  const open = (await partsOfTask(ctx, task))?.open.length ?? 0
  return open === 0 ? null : `Waits for ${open === 1 ? "1 part" : `${open} parts`} to ship`
}
