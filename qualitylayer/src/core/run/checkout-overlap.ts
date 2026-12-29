import { join, relative, sep } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { extractPaths } from "../docs/cited-paths.ts"
import { folderDoc } from "../docs/names.ts"
import type { Task } from "../task/store.ts"

export type Place = Pick<Task, "slug" | "repoId" | "repoRoot" | "dir">

const ownFolder = (task: Place) => `${relative(task.repoRoot, task.dir).split(sep).join("/")}/`

/**
 * Files with uncommitted tracked changes or staged paths, outside the task's own plan folder. A
 * renamed or copied file also reports the path it came from, as `from`. Read-only: git is told not
 * to take its optional lock, so the checkout's index is never refreshed by this question. Throws when
 * git cannot answer, so the caller proposes no worktree on a guess.
 */
export async function changedFiles(
  ctx: Ctx,
  task: Place,
): Promise<{ paths: Set<string>; from: Set<string> }> {
  const own = ownFolder(task)
  const paths = new Set<string>()
  const from = new Set<string>()
  const status = await ctx.git.run(task.repoRoot, [
    "--no-optional-locks",
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=no",
  ])
  // A failed inspection is unknown, never "nothing changed": throwing keeps the checkout the default.
  if (status.code !== 0) throw new Error("git could not report the checkout's changes")
  const fields = status.stdout.split("\0").filter(Boolean)
  for (let at = 0; at < fields.length; at++) {
    const field = fields[at] as string
    if (field.length < 4) continue
    const renamed = /[RC]/.test(field.slice(0, 2))
    const path = field.slice(3)
    // A rename or copy is followed by the old path as a field of its own.
    if (renamed) {
      at++
      const old = fields[at]
      if (old !== undefined && !old.startsWith(own)) from.add(old)
    }
    if (!path.startsWith(own)) paths.add(path)
  }
  return { paths, from }
}

/** A path in the Plan's text with its `:line` suffix and a leading `./` removed; null when it is no repository path. */
function repositoryPath(token: string): string | null {
  const path = token.replace(/:\d+(?:-\d+)?$/, "").replace(/^\.\//, "")
  return path === "" || path.startsWith("/") || path.split("/").includes("..") ? null : path
}

async function approvedFiles(ctx: Ctx, task: Place): Promise<string[]> {
  const own = ownFolder(task)
  const named = new Set<string>()
  const addTokens = (tokens: Iterable<string>) => {
    for (const token of tokens) {
      const path = repositoryPath(token)
      if (path !== null) named.add(path)
    }
  }
  const plan = join(task.dir, folderDoc("plan"))
  if (await ctx.fs.exists(plan)) addTokens(extractPaths(await ctx.fs.readFile(plan)))
  return [...named].filter((path) => !path.startsWith(own))
}

const covers = (entry: string, path: string) =>
  path === entry || path.startsWith(entry.endsWith("/") ? entry : `${entry}/`)

/** At most this many pathspecs go to one git call. */
const PATHSPECS = 200

async function untrackedApproved(ctx: Ctx, task: Place, approved: string[]): Promise<string[]> {
  const found: string[] = []
  for (let at = 0; at < approved.length; at += PATHSPECS) {
    const specs = approved.slice(at, at + PATHSPECS).map((path) => `:(literal)${path}`)
    for (const ignored of [false, true]) {
      const listed = await ctx.git.run(task.repoRoot, [
        "--no-optional-locks",
        "ls-files",
        "--others",
        ...(ignored ? ["--ignored"] : []),
        "--exclude-standard",
        "-z",
        "--",
        ...specs,
      ])
      if (listed.code !== 0) throw new Error("git could not list the Plan's untracked files")
      found.push(...listed.stdout.split("\0").filter(Boolean))
    }
  }
  return found
}

/**
 * How many of the Plan's files hold uncommitted edits here: changed or staged paths the approved
 * Plan names, and untracked files it names. Zero when the Plan names nothing yet.
 */
export async function overlapCount(
  ctx: Ctx,
  task: Place,
  changed: { paths: Set<string>; from: Set<string> },
): Promise<number> {
  const approved = await approvedFiles(ctx, task)
  if (approved.length === 0) return 0
  const hit = new Set<string>()
  for (const path of [...changed.paths, ...changed.from])
    if (approved.some((entry) => covers(entry, path))) hit.add(path)
  for (const path of await untrackedApproved(ctx, task, approved)) hit.add(path)
  return hit.size
}
