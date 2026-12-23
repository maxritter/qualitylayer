import { join } from "node:path"
import type { CanvasDocument, Placement } from "../core/artifact/canvas-types.ts"
import { type ArtifactHome, commentsHolder } from "../core/artifact/store.ts"
import { tokenFiles } from "../core/artifact/tokens-find.ts"
import { safeArtifactPath, sourceRevision } from "../core/artifact/workspace.ts"
import type { Ctx } from "../ctx.ts"

const bundleLimit = 24 * 1024 * 1024
export function selectedTransitions(doc: CanvasDocument, frame: Placement) {
  return doc.links
    .filter((link) => link.frame === frame.id)
    .map((link) => {
      const to = doc.frames.find((f) => f.id === link.target)
      if (!to || to.note) throw Error("Choose a current destination for this prototype link.")
      const revision =
        to.source === "original"
          ? doc.sourceRevision
          : doc.variations.find((v) => v.id === to.source)?.revision
      if (!revision) throw Error("Refresh the destination of this prototype link.")
      return {
        kind: "prototype" as const,
        element: link.element,
        target: to.id,
        revision,
        section: to.section,
        state: to.state,
      }
    })
}

/** Keep the packed source in the owner's private runtime. The portable picture carries
 * only the content identity, the selected path and explicitly pinned excerpts. */
export async function designKit(ctx: Ctx, root?: string) {
  const files: string[] = []
  if (root && ctx.fs.readRegularFile) {
    const kit = await tokenFiles(ctx, root)
    for (const file of [...kit.designs, ...(kit.palette ? [kit.palette] : [])]) {
      const path = join(root, file)
      await safeArtifactPath(ctx, root, path)
      files.push(new TextDecoder().decode(await ctx.fs.readRegularFile(path, 2 * 1024 * 1024)))
    }
  }
  return { files, revision: sourceRevision(JSON.stringify(files)) }
}

export async function retainBundle(
  ctx: Ctx,
  home: ArtifactHome,
  html: string,
  kit: Awaited<ReturnType<typeof designKit>>,
  path: ReturnType<typeof selectedTransitions>,
) {
  const data = JSON.stringify({ version: 1, html, kit, path })
  if (Buffer.byteLength(data) > bundleLimit)
    throw Error("The selection is too large. Reduce its embedded assets and try again.")
  const digest = sourceRevision(data)
  const folder = join(commentsHolder(ctx, home).runtimeDir, "selection-sources")
  const file = join(folder, digest + ".json")
  await safeArtifactPath(ctx, ctx.home, file)
  await ctx.fs.mkdir(folder)
  await safeArtifactPath(ctx, ctx.home, file)
  if (!(await ctx.fs.exists(file))) await ctx.fs.atomicWrite(file, data)
  if (
    !(await validBundle(ctx, commentsHolder(ctx, home).runtimeDir, {
      bundle: digest,
      packedRevision: sourceRevision(html),
      kitRevision: kit.revision,
      transitions: path,
    }))
  )
    throw Error("Reopen the design to verify this selection.")
  return digest
}

/** A selection receipt's bundle fields: the bundle digest, the packed page, kit and path it holds. */
type BundleReceipt = {
  bundle: string
  packedRevision: string
  kitRevision: string
  transitions: unknown
}

export async function validBundle(ctx: Ctx, dir: string, receipt: BundleReceipt) {
  const { bundle: digest, packedRevision: packed, kitRevision: kit, transitions: path } = receipt
  if (!ctx.fs.readRegularFile || !/^[a-f0-9]{64}$/.test(digest)) return false
  const file = join(dir, "selection-sources", digest + ".json")
  await safeArtifactPath(ctx, ctx.home, file)
  // Other machines receive the verified still and its receipt only.
  if (!(await ctx.fs.exists(file))) return true
  const data = new TextDecoder().decode(await ctx.fs.readRegularFile(file, bundleLimit))
  if (sourceRevision(data) !== digest) return false
  const bundle = JSON.parse(data)
  return (
    bundle.version === 1 &&
    sourceRevision(bundle.html) === packed &&
    sourceRevision(JSON.stringify(bundle.kit.files)) === kit &&
    JSON.stringify(bundle.path) === JSON.stringify(path)
  )
}
