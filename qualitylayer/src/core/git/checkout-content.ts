// What a whole checkout holds, as one value that names no path, commit or branch: committing the work,
// or taking it to another worktree, leaves it as it is, and changing one byte of one file does not.

import { createHash } from "node:crypto"
import type { Ctx } from "../../ctx.ts"
import { gitRows } from "../ship/change-paths.ts"
import { contentsNow } from "../ship/file-contents.ts"
import { headSha } from "./repo.ts"
import { EMPTY_TREE } from "./workflow-net-patch.ts"

/** `git ls-files -v` marks a file git was told not to look at: by a small letter, or by S. */
const UNWATCHED = /^[a-zS] /

/**
 * Every file git does not ignore, with its mode, but for the tasks' own folders. Null when git cannot
 * say it of one of them (a changed submodule, a file it was told to skip): that equals nothing.
 */
export async function checkoutContent(ctx: Ctx, root: string): Promise<string | null> {
  // A repository without a commit yet holds only new files.
  const head = (await headSha(ctx, root)) === null ? EMPTY_TREE[40] : "HEAD"
  const [committed, changed, added, tracked] = await Promise.all([
    gitRows(ctx, root, ["ls-tree", "-r", "-z", head]),
    gitRows(ctx, root, ["diff", "--name-only", "--no-renames", "-z", head]),
    gitRows(ctx, root, ["ls-files", "--others", "--exclude-standard", "-z"]),
    gitRows(ctx, root, ["ls-files", "-v", "-z"]),
  ])
  if (committed === null || changed === null || added === null || tracked === null) return null
  if (tracked.some((row) => UNWATCHED.test(row))) return null
  const files = new Map<string, string | null>()
  for (const row of committed) {
    const [meta = "", path = ""] = row.split("\t")
    const [mode = "", , object = ""] = meta.split(" ")
    files.set(path, `${mode} ${object}`)
  }
  // Git names a repository that lies here as a folder (`clone/`), and takes no file of it.
  const own = added.filter((path) => !path.endsWith("/"))
  const open = await contentsNow(ctx, root, [...changed, ...own])
  for (const [path, held] of Object.entries(open)) files.set(path, held)
  const held = [...files].filter(([path, what]) => what !== null && !path.startsWith("docs/plans/"))
  if (held.some(([, what]) => what === "")) return null
  held.sort(([a], [b]) => (a < b ? -1 : 1))
  return createHash("sha256").update(JSON.stringify(held)).digest("hex")
}
