// Repository input inventory for check freshness proofs.

import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import { fileRevision } from "./git/entry-revision.ts"

/** What a path holds and whether it may run: a file, a link (also to a folder, or to nothing) or a submodule. */
export async function inputEntry(ctx: Ctx, absolute: string): Promise<[string, number]> {
  const entry = await ctx.fs.lstat?.(absolute)
  return [await fileRevision(ctx, absolute), (entry?.mode ?? 0) & 0o111]
}

/** Not another repository that lies here (`clone/`) and is no submodule: git takes no file of that. */
const isOwn = (path: string): boolean => path !== "" && !path.endsWith("/")

/** What the files of a checkout hold, without `others`. */
export async function repositoryInputs(
  ctx: Ctx,
  root: string,
  others: ReadonlySet<string>,
): Promise<unknown[]> {
  const files = await ctx.git.run(root, [
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "-z",
  ])
  if (files.code !== 0) throw new Error(`Git input inventory is unavailable at ${root}`)
  const paths = [...new Set(files.stdout.split("\0").filter(isOwn))]
  const contents: unknown[] = []
  for (const path of paths.sort((a, b) => a.localeCompare(b))) {
    if (path.startsWith("docs/plans/") || others.has(path)) continue
    contents.push([path, await inputEntry(ctx, join(root, path))])
  }
  return contents
}
