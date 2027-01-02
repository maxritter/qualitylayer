// An earlier version of an artifact's page, looked at without restoring it.

import { dirname } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { packPage } from "../../server/artifact-pack.ts"
import { withoutNotice } from "../../workflow/notice.ts"
import { artifactMeta, folderArtifactOf } from "./format.ts"
import type { ArtifactHome } from "./store.ts"
import { findVersion } from "./versions.ts"
import { type ArtifactSource, checkedPath, failure, sourceRevision } from "./workspace.ts"
import { resolveRestoredHtml } from "./workspace-history.ts"

/** The page's own source as it was then; `id` is a version (`v2`) or a revision `artifact history` lists. */
export async function revisionSource(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  id: string,
): Promise<Result<ArtifactSource>> {
  try {
    const kept = await resolveRestoredHtml(ctx, home, file, id)
    if (!kept.ok) return kept
    const html = kept.data
    return ok({ file, html, revision: sourceRevision(html), meta: artifactMeta(html) })
  } catch (cause) {
    return failure(cause)
  }
}

/** The page as it was drawn then; without files of its own it takes the ones beside the page today. */
export async function revisionPage(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  id: string,
): Promise<Result<{ html: string }>> {
  try {
    const version = await findVersion(ctx, home, file, id)
    if (version?.page) return ok({ html: withoutNotice(version.page) })
    const kept = version ? ok(version.html) : await resolveRestoredHtml(ctx, home, file, id)
    if (!kept.ok) return kept
    const html = withoutNotice(kept.data)
    const page = folderArtifactOf(file)?.page
    if (page === undefined) return ok({ html })
    const dir = dirname(await checkedPath(ctx, home, file))
    const packed = await packPage(dir, page, html)
    return packed.ok ? ok({ html: packed.data.html }) : packed
  } catch (cause) {
    return failure(cause)
  }
}
