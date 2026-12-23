// An earlier version of an artifact's page, looked at without restoring it.

import { dirname } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { reactRuntime } from "../../server/react-runtime.ts"
import { withoutNotice } from "../../workflow/notice.ts"
import { artifactMeta, folderArtifactOf } from "./format.ts"
import { packArtifactPage } from "./pack.ts"
import type { ArtifactHome } from "./store.ts"
import { type ArtifactSource, checkedPath, failure, sourceRevision } from "./workspace.ts"
import { artifactHistory, resolveRestoredHtml } from "./workspace-history.ts"

/** The page's own source as the revision holds it; `id` is the one `artifact history` lists. */
export async function revisionSource(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  id: string,
): Promise<Result<ArtifactSource>> {
  const history = await artifactHistory(ctx, home, file)
  if (!history.ok) return history
  if (!history.data.revisions.some((each) => each.id === id))
    return failure("No such revision for this artifact; artifact history lists their ids.")
  try {
    const kept = await resolveRestoredHtml(ctx, home, file, id)
    if (!kept.ok) return kept
    const html = kept.data
    return ok({ file, html, revision: sourceRevision(html), meta: artifactMeta(html) })
  } catch (cause) {
    return failure(cause)
  }
}

/** The revision as it is drawn: with the files that sit beside the page today. */
export async function revisionPage(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  id: string,
): Promise<Result<{ html: string }>> {
  try {
    const kept = await resolveRestoredHtml(ctx, home, file, id)
    if (!kept.ok) return kept
    const html = withoutNotice(kept.data)
    const page = folderArtifactOf(file)?.page
    if (page === undefined) return ok({ html })
    const dir = dirname(await checkedPath(ctx, home, file))
    const packed = await packArtifactPage(dir, page, reactRuntime, () => html)
    return packed.ok ? ok({ html: packed.data.html }) : packed
  } catch (cause) {
    return failure(cause)
  }
}
