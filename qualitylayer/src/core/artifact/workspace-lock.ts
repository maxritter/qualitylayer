// The one lock of a project's or task's artifacts: a page, its canvas and its versions are read and
// written under it, by the App and by every agent's commands.

import { dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { type ArtifactHome, commentsHolder } from "./store.ts"
import { settleNames } from "./versions-names.ts"
import { bringOlder } from "./versions-older.ts"
import { type Index, readIndex } from "./versions-store.ts"
import { safeArtifactPath } from "./workspace.ts"
import { workspaceFolder } from "./workspace-adopt.ts"
import { historyDir } from "./workspace-history.ts"

/** Nobody else shows, writes, joins, renames or deletes one of these artifacts meanwhile. */
export async function withVersions<T>(
  ctx: Ctx,
  home: ArtifactHome,
  work: () => Promise<T>,
): Promise<T> {
  const lock = join(commentsHolder(ctx, home).runtimeDir, "workspace.lock")
  await safeArtifactPath(ctx, ctx.home, lock)
  await ctx.fs.mkdir(dirname(lock))
  return ctx.fs.withLock(lock, async () => {
    const index = await settleNames(ctx, home)
    if (!index.ready) await bringOlder(ctx, home, index)
    return work()
  })
}

/** The same, with the folder new pages and canvases go into. */
export async function withWorkspace<T>(ctx: Ctx, home: ArtifactHome, work: () => Promise<T>) {
  await workspaceFolder(ctx, home)
  return withVersions(ctx, home, work)
}

/** What earlier releases kept is in the index before anything else is added or read. */
export async function readyIndex(ctx: Ctx, home: ArtifactHome): Promise<Index> {
  const index = await readIndex(ctx, home)
  return index.ready ? index : withVersions(ctx, home, () => readIndex(ctx, home))
}

/** For a look alone: a project that never kept anything stays untouched. */
export const shownIndex = async (ctx: Ctx, home: ArtifactHome) =>
  (await ctx.fs.exists(historyDir(ctx, home))) ? readyIndex(ctx, home) : readIndex(ctx, home)
