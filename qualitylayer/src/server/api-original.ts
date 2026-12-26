// An artifact's page as the original a task can start from.

import { artifactAnchor, safeArtifactPath } from "../core/artifact/workspace.ts"
import { isReceived, markedAsShared } from "../core/share/received.ts"
import { HTML_LIMIT, HTML_ORIGINAL, packPlanPage, tooLarge } from "../core/task/adoption-page.ts"
import { checkOriginal } from "../core/task/adoption-source.ts"
import { type Ctx, err, ok } from "../ctx.ts"

/** Read exactly one registered page, without adding the viewer's script or policy to the original. */
export async function originalArtifact(
  ctx: Ctx,
  scope: "task" | "project",
  id: string,
  file: string,
) {
  const { locateArtifact } = await import("./artifacts-locate.ts")
  const found = await locateArtifact(ctx, scope, id, file)
  if (!found.ok) return found
  const { home, path } = found.data
  try {
    await safeArtifactPath(ctx, artifactAnchor(home), path)
    if (!ctx.fs.readRegularFile) throw Error("Cannot verify the original file.")
    const checked = checkOriginal(await ctx.fs.readRegularFile(path, HTML_LIMIT), HTML_ORIGINAL)
    if (!checked.ok) return checked
    const packed = await packPlanPage(ctx, path, checked.data)
    if (!packed.ok) return packed
    const theirs = await isReceived(ctx, { scope, id, file })
    return ok({ html: theirs ? markedAsShared(packed.data) : packed.data })
  } catch (error) {
    return err({
      code: "bad_args",
      message:
        error instanceof Error && error.message.includes("oversized")
          ? tooLarge
          : "Could not read this artifact. Choose another page or attach a file.",
    })
  }
}
