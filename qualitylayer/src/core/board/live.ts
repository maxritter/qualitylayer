import type { Ctx } from "../../ctx.ts"
import { docCache } from "../../server/doc-cache.ts"
import { slicesOf } from "../docs/slices.ts"
import { readGate } from "../gate/gate-types.ts"
import { readSession, type Task, taskDocPath } from "../task/store.ts"
import type { BoardLive } from "./types.ts"

/** The slice of the first task still open, as the Implement page has it; once all are ticked, the last. */
async function sliceNow(ctx: Ctx, task: Task): Promise<BoardLive> {
  if (task.stage !== "implement") return {}
  const slices = await docCache.read(ctx, taskDocPath(task, "implement"), "slices", slicesOf)
  if (!slices?.length) return {}
  const at = slices.findIndex(({ tasks }) => tasks.some(({ done }) => !done))
  const now = slices[at]?.title
  return {
    slice: { at: at === -1 ? slices.length : at + 1, of: slices.length },
    ...(now ? { now } : {}),
  }
}

/** What the card's task does now, and since when: the times the sidebar's row counts from. */
export async function liveOf(ctx: Ctx, task: Task, heldSince = 0): Promise<BoardLive> {
  const [slice, gate, session] = await Promise.all([
    sliceNow(ctx, task),
    readGate(ctx, task),
    readSession(ctx, task),
  ])
  const since = Math.max(
    task.created,
    heldSince,
    gate?.opened ?? 0,
    gate?.decided ?? 0,
    session?.since ?? 0,
  )
  return { ...slice, ...(since > 0 ? { since } : {}) }
}
