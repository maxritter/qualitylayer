// What an approval covers beyond the commit it was given on. The workflow leaves commits to the
// person, so the approved work is often still only in the working tree: the approved head is then the
// commit the build started from, which the base holds already. This module names the task's files no
// commit holds, keeps what each held at the approval, and finds the commit that later takes them in.
// Everything that pushes, lands or shows an approved change asks here. Git and the disk only.

import { lstat, readdir, readlink } from "node:fs/promises"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { plannedPaths, within } from "../gate/build-paths.ts"
import { effectiveBase } from "../git/base.ts"
import { readBuildStart } from "../git/build-start.ts"
import { revisionPaths } from "../git/revision-paths.ts"
import { ownEdits } from "../git/session-edits.ts"
import { workFileState } from "../git/worktree-status.ts"
import { readmeFrontmatter, type Task } from "../task/store.ts"
import { personGit } from "./person-git.ts"

/**
 * A file as git stores it, "<mode> <object>"; null for a deleted file, "" for one git cannot name (a
 * folder). The object alone in a record of an earlier version.
 */
type Content = string | null

/** The object of a file's content, without its mode. */
export const objectOf = (content: string): string => content.split(" ").at(-1) ?? ""

/** Whether two readings name the same file: by mode and object, or the object where one has no mode. */
export function sameContent(a: Content | undefined, b: Content | undefined): boolean {
  if (typeof a !== "string" || typeof b !== "string" || (a.includes(" ") && b.includes(" ")))
    return a === b
  return objectOf(a) === objectOf(b)
}

export type ApprovedChange = {
  /** The approved head holds work of the task made since the build began. */
  committed: boolean
  /** The approved files no commit held then, each with its content at the approval. */
  open: Record<string, Content>
}

const SOURCE = [".", ":(exclude)docs/plans/**"]
const HASH_BATCH = 200
const COMMIT_SCAN = 100

const literal = (paths: string[]) => paths.map((path) => `:(literal)${path}`)

async function lines(ctx: Ctx, cwd: string, args: string[]): Promise<string[] | null> {
  const run = await ctx.git.run(cwd, args, { fresh: true })
  return run.code === 0 ? run.stdout.split("\0").filter(Boolean) : null
}

/** The paths `git status` calls changed or new, both sides of a rename; the task documents left out. */
export async function dirtyPaths(ctx: Ctx, cwd: string, among = SOURCE): Promise<string[]> {
  const rows = await lines(ctx, cwd, [
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=all",
    "--",
    ...among,
  ])
  const paths: string[] = []
  for (let i = 0; i < (rows?.length ?? 0); i++) {
    const row = rows?.[i] ?? ""
    paths.push(row.slice(3))
    if (/^(?:[RC]|.[RC])/.test(row)) paths.push(rows?.[++i] ?? "")
  }
  return paths.filter(Boolean)
}

/** The files this task's Plan names in this checkout, and the ones its sessions edited. */
async function ownPaths(ctx: Ctx, task: Task) {
  const planned = revisionPaths(
    task.repoRoot,
    (await plannedPaths(ctx, task).catch(() => null)) ?? [],
  )
  const edited = await ownEdits(ctx, { id: task.repoId, root: task.repoRoot }, task.slug).catch(
    () => [] as string[],
  )
  return { planned, edited }
}

/** The task's own files in this checkout, as far as its Plan and its sessions name them. */
export async function ownFiles(ctx: Ctx, task: Task): Promise<string[]> {
  const { planned, edited } = await ownPaths(ctx, task)
  return [...new Set([...planned.local, ...edited])]
}

/** Whether the build found the file changed already and nobody touched it since. */
async function fromBefore(ctx: Ctx, task: Task): Promise<(path: string) => Promise<boolean>> {
  const start = await readBuildStart(ctx, task)
  return async (path) => {
    const then = start?.state[path]
    return then !== undefined && (await workFileState(task.repoRoot, path)) === then
  }
}

/**
 * The task's files no commit holds. Its own are the ones its Plan names or its sessions edited, so
 * another session's files in the same checkout stay out. When no edit was ever recorded, none of the
 * Plan's files is changed and nothing was committed, an agent without edit hooks built it: then
 * every file changed since the build began counts.
 */
export async function openFiles(ctx: Ctx, task: Task, committed: boolean): Promise<string[]> {
  const before = await fromBefore(ctx, task)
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
  const files = await lines(ctx, task.repoRoot, [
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

async function linkContent(ctx: Ctx, cwd: string, path: string, store: boolean): Promise<string> {
  const target = await readlink(join(cwd, path))
  const args = ["hash-object", ...(store ? ["-w"] : []), "--stdin"]
  const run = await personGit(ctx, cwd, args, { input: target })
  return run.code === 0 ? `120000 ${run.out.trim()}` : ""
}

/** What this checkout's disk does not keep, as git found it out: modes and links on Windows, case on a Mac. */
export async function diskOf(ctx: Ctx, cwd: string) {
  const args = ["config", "--type=bool", "--get-regexp", "^core\\.(filemode|symlinks|ignorecase)$"]
  const said = (await ctx.git.run(cwd, args, { fresh: true })).stdout.split("\n")
  const last = (name: string) => said.findLast((row) => row.startsWith(`core.${name} `))
  return {
    modes: last("filemode") !== "core.filemode false",
    links: last("symlinks") !== "core.symlinks false",
    case: last("ignorecase") !== "core.ignorecase true",
  }
}

/** The mode git's index has for each of these files; one it does not track is left out. */
async function trackedModes(ctx: Ctx, cwd: string, paths: string[]): Promise<Map<string, string>> {
  const rows = await lines(ctx, cwd, ["ls-files", "--stage", "-z", "--", ...literal(paths)])
  return new Map(
    (rows ?? []).map((row) => {
      const [meta = "", path = ""] = row.split("\t")
      return [path, meta.split(" ")[0] ?? ""] as const
    }),
  )
}

/** Whether the disk has this path only under another spelling: `calc.py` where `Calc.py` stands. */
async function spelledOtherwise(cwd: string, path: string, read: Map<string, string[]>) {
  let folder = cwd
  for (const part of path.split("/")) {
    const names =
      read.get(folder) ?? (await readdir(folder).catch(() => [])).map((name) => name.normalize())
    read.set(folder, names)
    const wanted = part.normalize()
    if (!names.includes(wanted))
      return names.some((name) => name.toLowerCase() === wanted.toLowerCase())
    folder = join(folder, part)
  }
  return false
}

/**
 * What these files hold in the checkout now, named as git would store them. `store` keeps the bytes
 * in the repository's object store too, so what changes later can be shown against them.
 */
export async function contentsNow(
  ctx: Ctx,
  cwd: string,
  paths: string[],
  store = false,
): Promise<ApprovedChange["open"]> {
  const open: Record<string, Content> = {}
  const regular: string[] = []
  const modes = new Map<string, string>()
  const disk = await diskOf(ctx, cwd)
  const folders = new Map<string, string[]>()
  for (const path of paths) {
    const info = await lstat(join(cwd, path)).catch(() => null)
    // The old side of a rename that only changes case: the disk answers for it with the new file.
    const renamed =
      info !== null &&
      !disk.case &&
      (await spelledOtherwise(cwd, path, folders)) &&
      (await trackedModes(ctx, cwd, [path])).size === 0
    if (info === null || renamed) open[path] = null
    else if (info.isFile()) {
      regular.push(path)
      if (disk.modes) modes.set(path, (info.mode & 0o100) === 0 ? "100644" : "100755")
    } else open[path] = info.isSymbolicLink() ? await linkContent(ctx, cwd, path, store) : ""
  }
  for (let at = 0; at < regular.length; at += HASH_BATCH) {
    const batch = regular.slice(at, at + HASH_BATCH)
    // Where the disk keeps no modes, git's index does, and a new file has none set.
    const tracked = disk.modes ? modes : await trackedModes(ctx, cwd, batch)
    const args = ["hash-object", ...(store ? ["-w"] : []), "--", ...batch]
    const run = await ctx.git.run(cwd, args, { fresh: true })
    const ids = run.code === 0 ? run.stdout.split("\n") : []
    for (const [i, path] of batch.entries()) {
      const id = ids[i]?.trim() ?? ""
      const mode = tracked.get(path) ?? ""
      const kept = mode === "100755" || (mode === "120000" && !disk.links)
      open[path] = id === "" ? "" : `${kept ? mode : "100644"} ${id}`
    }
  }
  return open
}

/** The approved files that hold something else in this reading. */
export const differing = (now: ApprovedChange["open"], open: ApprovedChange["open"]): string[] =>
  Object.keys(open).filter((path) => !sameContent(now[path], open[path]))

/** The approved files that hold something else in the checkout now than when they were approved. */
export async function changedSince(
  ctx: Ctx,
  cwd: string,
  open: ApprovedChange["open"],
): Promise<string[]> {
  return differing(await contentsNow(ctx, cwd, Object.keys(open)), open)
}

/** What the approval of `head` covers, read as it is given. */
export async function approvedChange(ctx: Ctx, task: Task, head: string): Promise<ApprovedChange> {
  const committed = await holdsWork(ctx, task, head)
  const files = await openFiles(ctx, task, committed)
  return { committed, open: await contentsNow(ctx, task.repoRoot, files, true) }
}

async function contentsIn(ctx: Ctx, cwd: string, commit: string, paths: string[]) {
  const rows = await lines(ctx, cwd, ["ls-tree", "-z", "--full-tree", commit, "--", ...paths])
  if (rows === null) return null
  return new Map(
    rows.map((row) => {
      const [meta = "", path = ""] = row.split("\t")
      const [mode = "", , object = ""] = meta.split(" ")
      return [path, `${mode} ${object}`] as const
    }),
  )
}

/** The open files `commit` does not hold as approved; null when git cannot say. */
export async function missingIn(
  ctx: Ctx,
  cwd: string,
  commit: string,
  open: ApprovedChange["open"],
): Promise<string[] | null> {
  const paths = Object.keys(open)
  if (paths.length === 0) return []
  const held = await contentsIn(ctx, cwd, commit, paths)
  if (held === null) return null
  return paths.filter((path) => {
    const wanted = open[path]
    const found = held.get(path)
    if (wanted === null) return found !== undefined
    return wanted === "" ? found === undefined : !sameContent(found, wanted)
  })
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
  return { committed, open: Object.fromEntries(open) }
}

/** The files a commit changed against its first parent, the task documents left out. */
const filesOf = (ctx: Ctx, cwd: string, commit: string) =>
  lines(ctx, cwd, [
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
  open: ApprovedChange["open"],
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
  open: ApprovedChange["open"],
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
  const raw = value as { committed?: unknown; open?: unknown } | null | undefined
  if (typeof raw?.committed !== "boolean" || raw.open === null || typeof raw.open !== "object")
    return undefined
  const open = Object.entries(raw.open as Record<string, unknown>).filter(
    (row): row is [string, Content] => row[1] === null || typeof row[1] === "string",
  )
  return { committed: raw.committed, open: Object.fromEntries(open) }
}
