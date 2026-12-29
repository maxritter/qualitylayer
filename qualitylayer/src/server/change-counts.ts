// How large each changed file is. The list of a task's files is read without counting, because it is asked
// for again as agents write; a file is counted once for each version of its text.

import { join } from "node:path"
import { buildBase } from "../core/git/base.ts"
import type { WalkFile } from "../core/review/walkthrough.ts"
import type { Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"

type Counts = { additions: number; deletions: number }

/** More files than this are not counted on the way: Code counts the ones it shows. */
const FILES_MAX = 300
/** A new file over this is not read for its number of lines. */
const BYTES_MAX = 1024 * 1024
const KEPT = 4000
const counted = new Map<string, Counts>()

function keep(stamp: string, counts: Counts): void {
  counted.set(stamp, counts)
  const oldest = counted.keys().next().value
  if (counted.size > KEPT && oldest !== undefined) counted.delete(oldest)
}

/** `git diff --numstat -z` against the base: added, removed and path; git counts no binary file. */
async function trackedCounts(ctx: Ctx, task: Task, base: string, paths: readonly string[]) {
  const out = await ctx.git.run(task.repoRoot, [
    "diff",
    "--numstat",
    "--no-renames",
    "-z",
    base,
    "--",
    ...paths.map((path) => `:(literal)${path}`),
  ])
  const rows = out.code === 0 ? out.stdout.split("\0").filter(Boolean) : []
  return new Map(
    rows.flatMap((row): [string, Counts][] => {
      const [added = "", removed = "", path = ""] = row.split("\t")
      return /^\d+$/.test(added)
        ? [[path, { additions: Number(added), deletions: Number(removed) }]]
        : []
    }),
  )
}

async function linesOf(ctx: Ctx, path: string): Promise<Counts | null> {
  const size = (await ctx.fs.stat?.(path))?.size ?? 0
  if (size > BYTES_MAX) return null
  const text = await ctx.fs.readFile(path).catch(() => null)
  if (text === null || text.includes("\0")) return null
  return { additions: text === "" ? 0 : text.replace(/\n$/, "").split("\n").length, deletions: 0 }
}

async function countFiles(
  ctx: Ctx,
  task: Task,
  files: readonly { path: string; status: string; stamp: string }[],
) {
  const base = await buildBase(ctx, task)
  if (base === null) return
  const tracked = await trackedCounts(
    ctx,
    task,
    base,
    files.map(({ path }) => path),
  )
  for (const { path, stamp, status } of files) {
    const counts =
      tracked.get(path) ??
      (status === "A" ? await linesOf(ctx, join(task.repoRoot, path)) : undefined)
    if (counts) keep(stamp, counts)
  }
}

/** The files with the size of each, as far as it can be counted. */
export async function withCounts<
  T extends Pick<WalkFile, "path" | "status" | "stamp" | "additions" | "deletions">,
>(ctx: Ctx, task: Task, files: readonly T[]): Promise<T[]> {
  const open = files.flatMap(({ path, status, stamp, additions }) =>
    additions === null && stamp && !counted.has(stamp) ? [{ path, status, stamp }] : [],
  )
  if (open.length > 0 && open.length <= FILES_MAX)
    await countFiles(ctx, task, open).catch(() => undefined)
  return files.map((file) =>
    file.additions === null && file.stamp ? { ...file, ...counted.get(file.stamp) } : file,
  )
}
