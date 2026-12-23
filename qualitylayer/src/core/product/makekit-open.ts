import { existsSync } from "node:fs"
import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { designArtifactDir } from "../design/store.ts"
import { assertSafePath } from "./safe-fs.ts"
import { readProductWorkspace } from "./store.ts"

/** The MakeKit project the person named, or this Product's design folder. */
async function folderToOpen(root: string, sourceDir?: string): Promise<Result<string>> {
  if (sourceDir) {
    const safe = await assertSafePath(sourceDir, join(sourceDir, "product.json"))
    if (!safe.ok) return safe
    return existsSync(safe.data)
      ? ok(sourceDir)
      : err({
          code: "bad_args",
          message: "Choose a MakeKit project folder containing product.json.",
        })
  }
  const workspace = await readProductWorkspace(root)
  if (!workspace.ok) return workspace
  const artifact = workspace.data.product.defaultDesignArtifact
  const design = artifact ? designArtifactDir(root, artifact) : null
  return ok(design?.ok ? design.data : workspace.data.dir)
}

export async function openInMakekit(ctx: Ctx, root: string, sourceDir?: string) {
  const folder = await folderToOpen(root, sourceDir)
  if (!folder.ok) return folder
  const path = folder.data
  if (process.platform !== "darwin")
    return ok({ opened: false, path, reason: "Opening MakeKit requires macOS." })
  const app = await ctx.makekitApp?.()
  if (!app) return ok({ opened: false, path, reason: "MakeKit is not installed." })
  const processResult = Bun.spawn(["/usr/bin/open", "-a", app, "--", path], {
    stdout: "ignore",
    stderr: "pipe",
  })
  const detail = await new Response(processResult.stderr).text()
  return ok({
    opened: (await processResult.exited) === 0,
    path,
    ...(detail.trim() ? { reason: detail.trim() } : {}),
  })
}
