// What an approval covers beyond the commit it was given on. The workflow leaves commits to the
// person, so the approved work is often still only in the working tree: the approved head is then the
// commit the build started from, which the base holds already. This module names the task's files no
// commit holds, keeps what each held at the approval, and finds the commit that later takes them in.
// Everything that pushes, lands or shows an approved change asks here. Git and the disk only.

import { stat } from "node:fs/promises"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { freshFinalContext } from "../gate/gate-phase.ts"
import { effectiveBase } from "../git/base.ts"
import { readBuildStart } from "../git/build-start.ts"
import { leftOutWords } from "../git/left-out.ts"
import { headSha } from "../git/repo.ts"
import { editedByTask, taskFiles } from "../git/task-change.ts"
import type { RepoRef } from "../paths.ts"
import { listTasks, readmeFrontmatter, type Task } from "../task/store.ts"
import { dirtyPaths, gitRows, literal, SOURCE } from "./change-paths.ts"
import { names } from "./commit-stopped.ts"
import {
  type Content,
  type Contents,
  changedSince,
  contentsNow,
  missingIn,
} from "./file-contents.ts"
import { readReviewed } from "./reviewed.ts"

export type ApprovedChange = {
  /** The approved head holds work of the task made since the build began. */
  committed: boolean
  /** The approved files no commit held then, each with its content at the approval. */
  open: Contents
  /** The open files that may hold more than this task's work, which is said before a commit takes them. */
  unsure?: string[]
}

const COMMIT_SCAN = 100

/** The task's files no commit holds, as the checkout is now. */
export const openFiles = async (ctx: Ctx, task: Task): Promise<string[]> =>
  (await taskFiles(freshFinalContext(ctx), task)).own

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

/** What the approval of `head` covers where no review was kept: read as it is given. */
export async function approvedChange(ctx: Ctx, task: Task, head: string): Promise<ApprovedChange> {
  const committed = await holdsWork(ctx, task, head)
  const files = await openFiles(ctx, task)
  const unsure = await unsureOf(ctx, task, files)
  return {
    committed,
    open: await contentsNow(ctx, task.repoRoot, files, true),
    ...(unsure.length > 0 ? { unsure } : {}),
  }
}

/**
 * What the person's review showed, and so what their approval covers: the commit and the files of the
 * last passed `done`, whatever is in the checkout by now; where the person has committed exactly those
 * files since, that commit. Null for a review of 16.0.
 */
export async function reviewedChange(
  ctx: Ctx,
  task: Task,
): Promise<{ head: string; change: ApprovedChange } | null> {
  const reviewed = await readReviewed(ctx, task)
  if (reviewed === null) return null
  const { head, open } = reviewed
  const root = task.repoRoot
  const to = await headSha(ctx, root)
  const since = { from: head, to: to ?? head, shared: false }
  const made = await commitOfOpen(ctx, root, since, open)
  if (made !== null) return { head: made, change: { committed: true, open: {} } }
  const unsure = await unsureOf(ctx, task, Object.keys(open))
  return {
    head,
    change: withUnsure({ committed: await holdsWork(ctx, task, head), open }, unsure),
  }
}

/**
 * Of the task's files, the ones that were changed or staged already when its build began here. Where
 * another task was at work in this checkout since, also the ones no session of this task is known to have
 * written: an agent's shell leaves no record, so alone that says nothing.
 */
async function unsureOf(ctx: Ctx, task: Task, files: string[]): Promise<string[]> {
  if (files.length === 0) return []
  const start = await readBuildStart(ctx, task)
  const before = new Set([...Object.keys(start?.state ?? {}), ...(start?.staged ?? [])])
  const alone = start !== null && !(await othersSince(ctx, task, start.at))
  const edited = new Set(alone ? files : await editedByTask(ctx, task))
  return files.filter((path) => before.has(path) || !edited.has(path))
}

/** Whether another task of this checkout did anything since `at`, by its own log. */
async function othersSince(ctx: Ctx, task: Task, at: number): Promise<boolean> {
  const tasks = await listTasks(ctx, { root: task.repoRoot, id: task.repoId } as RepoRef)
  const logs = tasks
    .filter(({ slug }) => slug !== task.slug)
    .map(({ runtimeDir }) => stat(join(runtimeDir, "events.ndjson")).catch(() => null))
  return (await Promise.all(logs)).some((log) => log !== null && log.mtimeMs >= at)
}

/**
 * What the checkout holds that the approval does not cover: files that came after the review or stay out
 * by name or reason, and reviewed ones that were changed since. Empty when there is nothing.
 */
export async function notApprovedWords(ctx: Ctx, task: Task, open: Contents = {}): Promise<string> {
  const { own, out } = await taskFiles(freshFinalContext(ctx), task)
  const reviewed = await readReviewed(ctx, task)
  const seen = new Set(reviewed?.files ?? own)
  const later = own.filter((path) => !seen.has(path)).map((path) => ({ path, as: "late" as const }))
  const edited = [
    ...(await changedSince(ctx, task.repoRoot, open)),
    ...own.filter((path) => seen.has(path) && !Object.hasOwn(open, path) && reviewed !== null),
  ]
  return [
    leftOutWords([...later, ...out]),
    edited.length > 0 ? `Changed after the review, and not approved as now: ${names(edited)}.` : "",
  ]
    .filter(Boolean)
    .join(" ")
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
