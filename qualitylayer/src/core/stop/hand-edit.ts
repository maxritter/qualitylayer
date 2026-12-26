// The person changed a stop's page by hand. Nothing was drawn anew, so the page keeps the code it was
// drawn on: one that was older than the code stays that way, however fresh its file is.

import type { Ctx } from "../../ctx.ts"
import { stopPageAt } from "../artifact/page-lock.ts"
import type { ArtifactHome } from "../artifact/store.ts"
import { carryStamp, stampStopPage } from "./record.ts"

export async function byHand<T>(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  write: () => Promise<T>,
): Promise<T> {
  const at = await stopPageAt(ctx, home, file)
  if (at === null) return write()
  const before = await stampStopPage(ctx, at.task, at.stop)
  const done = await write()
  if (before !== null) await carryStamp(ctx, at.task, at.stop, before)
  return done
}
