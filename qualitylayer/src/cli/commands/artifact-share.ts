// `artifact share <name>`.

import type { SharedArtifact } from "../../core/share/gather.ts"
import { stopOfFile } from "../../core/stop/stops.ts"
import type { Ctx, Result } from "../../ctx.ts"
import type { ShareTarget } from "../../server/share-page.ts"
import { artifactTarget, stopTarget } from "../../server/share-target.ts"
import { type ArtifactFlags, locateArtifact, type Where } from "./artifact-shared.ts"
import { taskOfHome } from "./artifact-stop-page.ts"
import { shareTarget } from "./share.ts"

/** What an artifact's share is about: a task's page at a stop is that stop's page, not one of its designs. */
export async function artifactShareTarget(
  ctx: Ctx,
  at: Where,
  found: SharedArtifact,
): Promise<ShareTarget> {
  const task = taskOfHome(at, found.home)
  const stop = task === null ? null : await stopOfFile(ctx, task, found.entry.file)
  return task !== null && stop !== null ? stopTarget(task, stop) : artifactTarget(at.repo.id, found)
}

export async function shareCmd(
  ctx: Ctx,
  at: Where,
  name: string,
  flags: ArtifactFlags,
): Promise<Result<unknown>> {
  const found = await locateArtifact(ctx, at, name, flags.project === true)
  if (!found.ok) return found
  return shareTarget(ctx, await artifactShareTarget(ctx, at, found.data), flags)
}
