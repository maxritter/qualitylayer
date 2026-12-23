// The lines a review's drafted comment stands on, read from the commit the review looked at: the
// checkout is back on the person's own branch by the time they read the drafts.

import { readTaskFactoryRun } from "../core/factory-runtime/pin-store.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { locate } from "./api-projects.ts"

export type ReviewedCode = { path: string; start: number; lines: string[] }
type Place = { path: string; line: number; end: number }

const BEFORE = 3
const AFTER = 2
const MOST_LINES = 20
const MAX_BYTES = 2 * 1024 * 1024

const refused = (message: string) => err({ code: "bad_args", message })

/** A path inside the repository as Git names it, never one that walks out of it. */
const isRepoPath = (path: string) =>
  path !== "" && !path.split("/").some((part) => ["", ".", ".."].includes(part))

/** The commented lines of one file at a commit, with a few around them. */
export async function codeAt(
  ctx: Ctx,
  repoRoot: string,
  head: string,
  { path, line, end }: Place,
): Promise<Result<ReviewedCode>> {
  if (!isRepoPath(path) || !Number.isSafeInteger(line) || line < 1 || !Number.isSafeInteger(end))
    return refused("Expected a file of the repository and a line.")
  if (!/^[a-f0-9]{40,64}$/.test(head)) return refused("No reviewed commit is recorded.")
  const read = await ctx.git
    .run(repoRoot, ["cat-file", "blob", `${head}:${path}`], { maxOutputBytes: MAX_BYTES })
    .catch(() => null)
  if (read === null || read.code !== 0 || read.stdout.includes("\0"))
    return refused("This file cannot be shown at the reviewed commit.")
  const all = read.stdout.replace(/\r?\n$/, "").split(/\r?\n/)
  if (line > all.length) return refused("The reviewed file has no such line.")
  const start = Math.max(1, line - BEFORE)
  const last = Math.min(Math.max(line, end) + AFTER, start + MOST_LINES - 1)
  return ok({ path, start, lines: all.slice(start - 1, last) })
}

export async function reviewedCode(ctx: Ctx, id: string, at: Place): Promise<Result<ReviewedCode>> {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { task } = found.data
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  // The reviewers' own commit: a later stage may already stand on the person's branch again.
  const read = run?.attempts.findLast((each) => each.surface === "reviews" && each.candidate)
  return codeAt(ctx, task.repoRoot, read?.candidate?.headSha ?? "", at)
}
