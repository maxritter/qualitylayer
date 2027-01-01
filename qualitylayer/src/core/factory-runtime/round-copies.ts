// The copies of the repository that rounds run in (round-frozen.ts), and which of them nobody needs: a
// trigger switched off or on anew, one whose checkout or factory is gone, a copy that was never finished.

import { readdir } from "node:fs/promises"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { projectRuntimeDir } from "../paths.ts"
import { recordLiveness } from "../process-info.ts"
import { readFactoriesLocalState } from "./local-state.ts"
import { removeTree } from "./round-cheap-copy.ts"
import { readSchedulerState } from "./scheduler-state.ts"

/** Where a project keeps them: a folder for each trigger, in it one for each copy. */
export const ROUND_COPIES = "round-copies"

/** A checkout on another branch or an unplugged disk comes back; past this a trigger's copy goes. */
const UNUSED_MS = 14 * 24 * 3_600_000
/** The copy for one round now is made right before that round starts. */
const ONCE_MS = 3_600_000
/** Making one of a large repository takes its time. */
const WAIT_MS = 5 * 60_000

/** Nothing removes a copy while another is being made and written down. */
export const holdingCopies = <T>(
  ctx: Ctx,
  projectId: string,
  action: () => Promise<T>,
  waitMs = WAIT_MS,
): Promise<T> =>
  ctx.fs.withLock(join(projectRuntimeDir(ctx, projectId), `${ROUND_COPIES}.lock`), action, {
    waitMs,
  })

/** The copies a switched-on trigger or a round at work runs in. */
async function inUse(ctx: Ctx, projectId: string, ticked: boolean): Promise<Set<string>> {
  const [{ checkouts }, { entries }] = await Promise.all([
    readFactoriesLocalState(ctx, projectId),
    readSchedulerState(ctx, projectId),
  ])
  const used = Object.values(entries).flatMap(({ round }) =>
    round?.copy && recordLiveness(round) !== "dead" ? [round.copy] : [],
  )
  for (const [checkoutId, { automations }] of Object.entries(checkouts))
    for (const [name, { enabledLocally, frozen, once }] of Object.entries(automations)) {
      // Until its round holds it itself.
      if (once && ctx.clock.now() - once.at < ONCE_MS) used.push(once.id)
      if (!enabledLocally || !frozen) continue
      const seen = Math.max(frozen.at, entries[`${checkoutId}::${name}`]?.lastTickAt ?? 0)
      if (!ticked || ctx.clock.now() - seen < UNUSED_MS) used.push(frozen.id)
    }
  return new Set(used)
}

/** Removes the copies nobody can run any more. `ticked`: every trigger that can has just been looked at. */
export async function dropLeftCopies(ctx: Ctx, projectId: string, ticked = false): Promise<void> {
  const folder = join(projectRuntimeDir(ctx, projectId), ROUND_COPIES)
  const left = async () => {
    const triggers = await readdir(folder).catch(() => [])
    if (triggers.length === 0) return []
    const used = await inUse(ctx, projectId, ticked)
    const found = await Promise.all(
      triggers.map(async (trigger) => {
        const ids = await readdir(join(folder, trigger)).catch(() => [])
        const gone = ids.filter((id) => !used.has(id)).map((id) => join(folder, trigger, id))
        return gone.length === ids.length ? [join(folder, trigger)] : gone
      }),
    )
    return found.flat()
  }
  if ((await left()).length === 0) return
  const drop = async () => {
    for (const path of await left()) await removeTree(path)
  }
  // While one is being made, this waits for the next look.
  await holdingCopies(ctx, projectId, drop, 1000).catch(() => {})
}
