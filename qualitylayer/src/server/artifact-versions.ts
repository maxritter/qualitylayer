// The versions of a page as the App's menu lists them, each with its picture once that is drawn.

import { DESIGN_ENTRY, lastingDocOf } from "../core/artifact/format.ts"
import type { ArtifactHome } from "../core/artifact/store.ts"
import { versionOf, versionRows } from "../core/artifact/versions.ts"
import { keepAsItStands } from "../core/artifact/versions-keep.ts"
import { type ArtifactVersion, versionPicture } from "../core/artifact/versions-store.ts"
import { withVersions } from "../core/artifact/workspace-lock.ts"
import { type Ctx, ok, type Result } from "../ctx.ts"
import type { Thumbs } from "./thumbs.ts"

/** What the App's version menu lists; `thumb` is the picture's key once it is drawn. */
export type ArtifactVersions = { versions: (ArtifactVersion & { thumb?: string })[] }

/** A lasting design's page is its `design.json`; its history is the design workspace's own. */
const isDesignEntry = (file: string) => lastingDocOf(file)?.page === DESIGN_ENTRY

/** Versions whose pictures the menu shows at once; an older one keeps its words. */
const PICTURED = 10

export async function historyOf(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  thumbs: Thumbs | undefined,
  repoId: string,
): Promise<Result<ArtifactVersions>> {
  if (isDesignEntry(file)) return ok({ versions: [] })
  const first = (await versionOf(ctx, home, file)).version === undefined
  const lasting = home.scope === "project" && home.lasting !== undefined
  // The Library's pages change in the repository, and a page may never have been shown by command: what
  // the person looks at now is a version too.
  if (first || lasting)
    await withVersions(ctx, home, () => keepAsItStands({ ctx, home, file })).catch(() => undefined)
  return ok({
    versions: await Promise.all(
      (await versionRows(ctx, home, file)).map(async ({ of, row, version }, at) => {
        if (at >= PICTURED || !thumbs) return version
        const picture = await versionPicture(ctx, home, of, row)
        const thumb = picture && thumbs.lookup(repoId, picture.path, version.at, picture.size)
        return thumb ? { ...version, thumb } : version
      }),
    ),
  })
}
