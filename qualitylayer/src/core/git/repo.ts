// Small, typed readings of a checkout. Every function takes the checkout's
// root; nothing here writes.

import type { Ctx } from "../../ctx.ts"
import { byCode } from "../code-order.ts"

/** Wire-format paths for the App parser, independent of the person's Git display settings. */
export const DIFF_PREFIXES = ["--src-prefix=a/", "--dst-prefix=b/"]

async function out(ctx: Ctx, cwd: string, args: string[]): Promise<string | null> {
  const result = await ctx.git.run(cwd, args)
  return result.code === 0 ? result.stdout.trim() : null
}

export async function currentBranch(ctx: Ctx, cwd: string): Promise<string | null> {
  const branch = await out(ctx, cwd, ["branch", "--show-current"])
  return branch === null || branch === "" ? null : branch
}

export async function headSha(ctx: Ctx, cwd: string): Promise<string | null> {
  return out(ctx, cwd, ["rev-parse", "HEAD"])
}

/** The files git neither tracks nor ignores, sorted; null when git cannot say. */
export async function untrackedFiles(ctx: Ctx, cwd: string): Promise<string[] | null> {
  const result = await ctx.git.run(cwd, ["ls-files", "--others", "--exclude-standard", "-z"])
  return result.code === 0 ? result.stdout.split("\0").filter(Boolean).sort(byCode) : null
}

/** An untracked file as a patch. Git exits 1 for "a difference", so 0 and 1 are both an answer. */
export function newFileDiff(ctx: Ctx, cwd: string, path: string) {
  return ctx.git.run(cwd, [
    "diff",
    ...DIFF_PREFIXES,
    "--no-index",
    "--binary",
    "--",
    "/dev/null",
    path,
  ])
}

export type Worktree = { path: string; branch: string | null }

/** Every checkout of this repository, the current one included. */
export async function worktrees(ctx: Ctx, cwd: string): Promise<Worktree[]> {
  const text = await out(ctx, cwd, ["worktree", "list", "--porcelain"])
  if (text === null) return []
  const list: Worktree[] = []
  let current: Worktree | null = null
  for (const line of text.split("\n")) {
    if (line.startsWith("worktree ")) {
      current = { path: line.slice("worktree ".length), branch: null }
      list.push(current)
    } else if (line.startsWith("branch ") && current !== null) {
      current.branch = line.slice("branch ".length).replace(/^refs\/heads\//, "")
    }
  }
  return list
}
