import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { folderArtifactOf } from "./format.ts"
import { type ArtifactHome, commentsHolder } from "./store.ts"
import { safeArtifactPath } from "./workspace.ts"

/** Review requests outlive delivery. Keep them alongside existing artifact records and apart from retired annotations. */
export async function reviewHolder(ctx: Ctx, home: ArtifactHome) {
  const base = commentsHolder(ctx, home).runtimeDir
  const runtimeDir = home.scope === "task" ? base : join(base, "artifact-review")
  for (const file of ["comments.json", "comments.lock"])
    await safeArtifactPath(ctx, ctx.home, join(runtimeDir, file))
  return { runtimeDir }
}

export const sameArtifact = (file: string, doc: string) => {
  if (file === doc) return true
  const a = folderArtifactOf(file)
  const b = folderArtifactOf(doc)
  return a !== null && b !== null && a.name === b.name && a.root === b.root
}
