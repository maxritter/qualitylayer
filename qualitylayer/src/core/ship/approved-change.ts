// What an approval covers beyond the commit it was given on. The workflow leaves commits to the
// person, so the approved work is often still only in the working tree: the approved head is then the
// commit the build started from, which the base holds already. This module names the task's files no
// commit holds, keeps what each held at the approval, and finds the commit that later takes them in.
// Everything that pushes, lands or shows an approved change asks here. Git and the disk only.

import type { Ctx } from "../../ctx.ts"
import { within } from "../gate/build-paths.ts"
import { effectiveBase } from "../git/base.ts"
import { readBuildStart, untouchedSinceBuildStart } from "../git/build-start.ts"
import { ownPaths } from "../git/task-change.ts"
import { readmeFrontmatter, type Task } from "../task/store.ts"
import { dirtyPaths, gitRows, literal, SOURCE } from "./change-paths.ts"
import { type Content, type Contents, contentsNow, missingIn } from "./file-contents.ts"

export type ApprovedChange = {
  /** The approved head holds work of the task made since the build began. */
  committed: boolean
  /** The approved files no commit held then, each with its content at the approval. */
  open: Contents
  /** The open files that may hold more than this task's work, which is said before a commit takes them. */
  unsure?: string[]
}

const COMMIT_SCAN = 100

/** The task's own files in this checkout, as far as its Plan and its sessions name them. */
export async function ownFiles(ctx: Ctx, task: Task): Promise<string[]> {
  const { planned, edited } = await ownPaths(ctx, task)
  return [...new Set([...planned.local, ...edited])]
}

/**
 * The task's files no commit holds. Its own are the ones its Plan names or its sessions edited, so
 * another session's files in the same checkout stay out. When no edit was ever recorded, none of the
 * Plan's files is changed and nothing was committed, an agent without edit hooks built it: then
 * every file changed since the build began counts.
 */
export async function openFiles(ctx: Ctx, task: Task, committed: boolean): Promise<string[]> {
  const before = await untouchedSinceBuildStart(ctx, task)
  const dirty: string[] = []
  for (const path of await dirtyPaths(ctx, task.repoRoot))
    if (!(await before(path))) dirty.push(path)
  if (dirty.length === 0) return []
  const { planned, edited } = await ownPaths(ctx, task)
  const mine = dirty.filter((path) => within([...planned.local, ...edited], path))
  if (mine.length > 0 || committed || edited.length > 0) return mine
  const elsewhere = planned.external.length > 0 && planned.local.length === 0
  return elsewhere ? [] : dirty
}

/** Whether `head` holds work of this task made since the build began; true when git cannot say. */
export async function holdsWork(ctx: Ctx, task: Task, head: string): Promise<boolean> {
  const start = await effectiveBase(
    ctx,
    task.repoRoot,
    await readmeFrontmatter(ctx, task),
    head,
  ).catch(() => null)
  if (start === null) return true
  const files = await gitRows(ctx, task.repoRoot, [
    "diff",
    "--name-only",
    "--no-renames",
    "-z",
    start,
    head,
    "--",
    ...SOURCE,
  ])
  return files === null || files.length > 0
}

/** What the approval of `head` covers, read as it is given. */
export async function approvedChange(ctx: Ctx, task: Task, head: string): Promise<ApprovedChange> {
  const committed = await holdsWork(ctx, task, head)
  const files = await openFiles(ctx, task, committed)
  const unsure = files.length === 0 ? [] : await unsureOf(ctx, task, files)
  return {
    committed,
    open: await contentsNow(ctx, task.repoRoot, files, true),
    ...(unsure.length > 0 ? { unsure } : {}),
  }
}

/**
 * Of the task's files, the ones that were changed or staged already when its build began here, and the
 * ones neither its Plan nor its sessions name.
 */
async function unsureOf(ctx: Ctx, task: Task, files: string[]): Promise<string[]> {
  const start = await readBuildStart(ctx, task)
  const { planned, edited } = await ownPaths(ctx, task)
  const before = new Set([...Object.keys(start?.state ?? {}), ...(start?.staged ?? [])])
  const own = [...planned.local, ...edited]
  return files.filter((path) => before.has(path) || !within(own, path))
}

/**
 * What is left of `earlier` once the person approves `head`, a commit made after it: the files it
 * lacks that are still changed in the checkout. A file the commit holds in another form was seen there.
 */
export async function changeAt(
  ctx: Ctx,
  task: Task,
  head: string,
  earlier: ApprovedChange | undefined,
): Promise<ApprovedChange> {
  const committed = await holdsWork(ctx, task, head)
  const missing = (await missingIn(ctx, task.repoRoot, head, earlier?.open ?? {})) ?? []
  if (missing.length === 0) return { committed, open: {} }
  const still = new Set(await dirtyPaths(ctx, task.repoRoot, literal(missing)))
  const open = Object.entries(earlier?.open ?? {}).filter(
    ([path]) => missing.includes(path) && still.has(path),
  )
  return withUnsure({ committed, open: Object.fromEntries(open) }, earlier?.unsure)
}

/** The change with what was said of its files before, for the ones that are still open. */
export function withUnsure(change: ApprovedChange, unsure: string[] = []): ApprovedChange {
  const still = unsure.filter((path) => Object.hasOwn(change.open, path))
  return still.length > 0 ? { ...change, unsure: still } : change
}

/** The files a commit changed against its first parent, the task documents left out. */
const filesOf = (ctx: Ctx, cwd: string, commit: string) =>
  gitRows(ctx, cwd, [
    "show",
    "--first-parent",
    "--no-renames",
    "--name-only",
    "--format=",
    "-z",
    commit,
    "--",
    ...SOURCE,
  ])

/** Whether these commits take in the open files and nothing else the person has not seen. */
async function onlyOpenFiles(
  ctx: Ctx,
  cwd: string,
  commits: string[],
  open: Contents,
  shared: boolean,
): Promise<boolean> {
  for (const commit of commits) {
    const files = (await filesOf(ctx, cwd, commit))?.map((path) => path.trim()).filter(Boolean)
    if (files === undefined) return false
    const seen = files.filter((path) => Object.hasOwn(open, path)).length
    // On a branch others commit to as well, a commit without any of these files is not this task's.
    if (seen < files.length && !(shared && seen === 0)) return false
  }
  return true
}

/**
 * The first commit after the approved head that holds every open file as it was approved, when the
 * commits up to it add nothing else: the approval then covers that commit. Null while there is none.
 */
export async function commitOfOpen(
  ctx: Ctx,
  cwd: string,
  range: { from: string; to: string; shared: boolean },
  open: Contents,
): Promise<string | null> {
  const paths = Object.keys(open)
  if (paths.length === 0 || range.from === range.to) return null
  const walk = async (among: string[]) => {
    const run = await ctx.git.run(
      cwd,
      ["rev-list", "--first-parent", `${range.from}..${range.to}`, "--", ...among],
      { fresh: true },
    )
    return run.code === 0 ? run.stdout.split("\n").filter(Boolean).reverse() : []
  }
  const touching = await walk(literal(paths))
  let found: string | null = null
  for (const commit of touching.slice(0, COMMIT_SCAN)) {
    if ((await missingIn(ctx, cwd, commit, open))?.length === 0) {
      found = commit
      break
    }
  }
  if (found === null) return null
  const all = await walk(SOURCE)
  const upTo = all.slice(0, all.indexOf(found) + 1)
  return (await onlyOpenFiles(ctx, cwd, upTo, open, range.shared)) ? found : null
}

/** An approved file as the record keeps it, read back: anything else is dropped. */
export function changeOf(value: unknown): ApprovedChange | undefined {
  const raw = value as { committed?: unknown; open?: unknown; unsure?: unknown } | null | undefined
  if (typeof raw?.committed !== "boolean" || raw.open === null || typeof raw.open !== "object")
    return undefined
  const open = Object.entries(raw.open as Record<string, unknown>).filter(
    (row): row is [string, Content] => row[1] === null || typeof row[1] === "string",
  )
  const unsure = Array.isArray(raw.unsure) ? raw.unsure.filter((p) => typeof p === "string") : []
  return withUnsure({ committed: raw.committed, open: Object.fromEntries(open) }, unsure)
}
