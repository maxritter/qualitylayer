// What of a checkout's change is the task's. A person's notes, or another task's work, often lie
// uncommitted beside it, or were committed there by another session (commits-since.ts): Verify neither
// scans nor counts them. Left out is only what is surely not
// the task's; a file whose author no record settles stays in, and is named as such.

import { stat } from "node:fs/promises"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { byCode } from "../code-order.ts"
import { windows } from "../platform.ts"
import { shellQuote } from "../shell.ts"
import { dirtyPaths, gitRows, SOURCE } from "../ship/change-paths.ts"
import type { Task } from "../task/store.ts"
import { buildBase } from "./base.ts"
import { readBuildStart, untouchedSinceBuildStart } from "./build-start.ts"
import { codeDiff, codePaths } from "./code-specs.ts"
import { commitsSince } from "./commits-since.ts"
import { type LeftOut, leftOutOf, secretName } from "./left-out.ts"
import { exactForeignEdits, otherTasksOnly, ownEdits } from "./session-edits.ts"
import { taskCommitDiff } from "./task-diff.ts"
import { verifyPaths } from "./verify-paths.ts"
import { type WorkingTreeDiffSummary, workingTreeDiffSummary } from "./verify-range.ts"

/** The files the task's sessions edited in this checkout, by their agents' own records. */
export const editedByTask = (ctx: Ctx, task: Task): Promise<string[]> =>
  ownEdits(ctx, { id: task.repoId, root: task.repoRoot }, task.slug).catch(() => [] as string[])

/**
 * Whether a file was changed before the task and by nobody since: its content is what the build
 * found, last written before the task began. A plan's helper, a factory's earlier stage or a Chat
 * can write between those two moments, so what is younger than the task stays in.
 */
async function fromBeforeTask(ctx: Ctx, task: Task): Promise<(path: string) => Promise<boolean>> {
  const untouched = await untouchedSinceBuildStart(ctx, task)
  return async (path) => {
    const info = await stat(join(task.repoRoot, path)).catch(() => null)
    return info?.isFile() === true && info.mtimeMs < task.created && (await untouched(path))
  }
}

/** Of `paths`, the ones that are surely not the task's, and the ones without a known author. */
async function sortByAuthor(
  ctx: Ctx,
  task: Task,
  paths: string[],
  edited: ReadonlySet<string>,
): Promise<{ others: string[]; unclear: string[] }> {
  const open = paths.filter((path) => !edited.has(path))
  if (open.length === 0) return { others: [], unclear: [] }
  const start = await readBuildStart(ctx, task)
  // A build that moved here found these staged: they can be another pull request's.
  const foundStaged = new Set(start?.staged.filter((path) => !Object.hasOwn(start.state, path)))
  const repo = { id: task.repoId, root: task.repoRoot }
  const foreign = await exactForeignEdits(ctx, repo, task.slug, open, true)
  const before = await fromBeforeTask(ctx, task)
  const others: string[] = []
  const unclear: string[] = []
  for (const path of open)
    (foreign[path]?.sameMode === true || foundStaged.has(path) || (await before(path))
      ? others
      : unclear
    ).push(path)
  // Without a record of the build's start nothing tells the task's files from older ones.
  return { others, unclear: start === null ? [] : unclear }
}

/**
 * An untracked Git repository in the checkout, which git lists as `clone/`: it can only go in as a bare
 * pointer nobody else can follow. One from before the task is not spoken of.
 */
async function sortRepositories(task: Task, paths: string[]) {
  const others: string[] = []
  const out: LeftOut[] = []
  for (const path of paths) {
    const info = await stat(join(task.repoRoot, path)).catch(() => null)
    if (info !== null && info.mtimeMs < task.created) others.push(path)
    else out.push({ path, as: "repository" })
  }
  return { others, out }
}

/** Of `paths`, uncommitted in the task's checkout: not in its change, `out` of them said by name. */
async function sortLoose(ctx: Ctx, task: Task, all: string[]) {
  const nested = await sortRepositories(
    task,
    all.filter((path) => path.endsWith("/")),
  )
  const paths = all.filter((path) => !path.endsWith("/"))
  const edited = new Set(await editedByTask(ctx, task))
  const { others, unclear } = await sortByAuthor(ctx, task, paths, edited)
  const theirs = new Set(others)
  const mine = paths.filter((path) => !theirs.has(path))
  const out = [...(await leftOutOf(ctx, task, mine, edited)), ...nested.out]
  const gone = new Set(out.map(({ path }) => path))
  return {
    others: [...others, ...nested.others, ...gone],
    unclear: unclear.filter((path) => !gone.has(path)),
    out,
  }
}

/** The App asks on every refresh: the server's git answers again only when a file changed. */
const KEPT = { fresh: false }

/**
 * The uncommitted files of the task's checkout: `own` is the task's, and holds what is `unclear`; `out`
 * says of some of the `others` why they are not in the change.
 */
export type TaskFiles = { own: string[]; others: string[]; unclear: string[]; out: LeftOut[] }

/**
 * The one answer to whose an uncommitted file is. Everything changed is the task's but for what is
 * surely not (older than the task and untouched since, or exactly as another task's session left it) and
 * for what is left out by name, by a reason or for coming after the review (left-out.ts).
 */
export async function taskFiles(ctx: Ctx, task: Task): Promise<TaskFiles> {
  const dirty = await dirtyPaths(ctx, task.repoRoot, SOURCE, KEPT)
  if (dirty.length === 0) return { own: [], others: [], unclear: [], out: [] }
  const { others, unclear, out } = await sortLoose(ctx, task, dirty)
  const gone = new Set(others)
  return { own: dirty.filter((path) => !gone.has(path)), others, unclear, out }
}

/**
 * Files with a secret's name that this task's commits brought in: a push publishes them, also one that a
 * later commit took out again.
 */
export async function secretsCommitted(ctx: Ctx, task: Task): Promise<string[]> {
  const base = await buildBase(ctx, task).catch(() => null)
  if (base === null) return []
  const added = ["log", "--first-parent", "--diff-filter=A", "--no-renames", "--name-only"]
  const range = [...added, "-z", "--format=", `${base}..HEAD`, "--", ...SOURCE]
  const paths = (await gitRows(ctx, task.repoRoot, range, KEPT)) ?? []
  return [...new Set(paths.map((path) => path.trim()).filter(secretName))].sort(byCode)
}

/** The uncommitted files of other sessions, and from before the task: nobody left them out by name. */
export async function foreignFiles(ctx: Ctx, task: Task): Promise<string[]> {
  const { others, out } = await taskFiles(ctx, task)
  const named = new Set(out.map(({ path }) => path))
  return others.filter((path) => !named.has(path))
}

/** The files that lie in the checkout and stay out of the change: whatever runs there runs with them. */
export async function besideChange(ctx: Ctx, task: Task): Promise<string[]> {
  const { out } = await taskFiles(ctx, task)
  const there = await Promise.all(out.map(({ path }) => ctx.fs.exists(join(task.repoRoot, path))))
  return out.flatMap(({ path }, at) => (there[at] ? [path] : [])).sort(byCode)
}

/**
 * Every file the build changed: what was committed since the base, but for what only other sessions
 * committed, and its uncommitted files. Null while the base is not known: nothing is then left out.
 */
export async function buildOwnPaths(ctx: Ctx, task: Task): Promise<string[] | null> {
  const base = await buildBase(ctx, task).catch(() => null)
  if (base === null) return null
  const range = ["diff", "--name-only", "--no-renames", "-z", `${base}..HEAD`, "--", ...SOURCE]
  const committed = await gitRows(ctx, task.repoRoot, range, KEPT)
  if (committed === null) return null
  const others = new Set((await commitsSince(ctx, task)).others)
  const own = committed.filter((path) => !others.has(path))
  return [...new Set([...own, ...(await taskFiles(ctx, task)).own])]
}

export type TaskChange = WorkingTreeDiffSummary & {
  /** Files left out: changed before the task, or left or committed by another session. */
  others: string[]
  /** Uncommitted files counted although no record says who changed them. */
  unclear: string[]
}

/** The checkout's change against `base` without the files that are not the task's. */
export async function taskChange(
  ctx: Ctx,
  task: Task,
  base: string | null,
  repoRoot = task.repoRoot,
): Promise<TaskChange> {
  const whole = await workingTreeDiffSummary(ctx, repoRoot, base)
  // The task's records speak of its own checkout only.
  if (repoRoot !== task.repoRoot) return { ...whole, others: [], unclear: [] }
  const committed = new Set(whole.committed)
  const loose = whole.allFiles.filter((path) => !committed.has(path))
  const { others: lying, unclear } = await sortLoose(ctx, task, loose)
  const dirty = new Set([...whole.working, ...whole.untracked])
  const theirs = (await commitsSince(ctx, task)).others.filter(
    (path) => committed.has(path) && !dirty.has(path),
  )
  const others = [...lying, ...theirs]
  const out = new Set(others)
  const kept = (paths: string[]) => paths.filter((path) => !out.has(path))
  return {
    ...whole,
    committed: kept(whole.committed),
    working: kept(whole.working),
    untracked: kept(whole.untracked),
    allFiles: kept(whole.allFiles),
    others,
    unclear,
  }
}

/**
 * What this task's reviews (Security, the independent review, the fix round, the pull request) leave
 * out of the diff: the uncommitted files Verify does not count, and what only other tasks' sessions
 * edited and this task neither committed nor holds uncommitted.
 */
export async function otherWork(ctx: Ctx, task: Task): Promise<string[]> {
  const repo = { id: task.repoId, root: task.repoRoot }
  const base = await buildBase(ctx, task).catch(() => null)
  const { working, untracked, others } = await taskChange(ctx, task, base)
  const committed = (await taskCommitDiff(ctx, task).catch(() => null))?.files ?? []
  const counted = new Set([...working, ...untracked, ...committed])
  const theirs = (await otherTasksOnly(ctx, repo, task.slug)).filter((path) => !counted.has(path))
  return [...new Set([...theirs, ...others])]
}

/** More left-out files than this would bury the diff command: it reads the task's own from a file then. */
const NAMED_OTHERS_MAX = 40

/** A pipe for the reviewer's shell. On Windows Git's own shell runs it: PowerShell has no `xargs` or `<`. */
const piped = (command: string) => (windows ? `git -c "alias.own=!${command}" own` : command)

/**
 * The command that shows a reviewer the change over `range`, without `leaveOut`: the diff and, unless
 * the range ends at a commit, the task's new files, which `git diff` leaves out until they are added.
 */
export async function taskDiffCommand(
  ctx: Ctx,
  task: Task,
  range: string,
  leaveOut?: readonly string[],
): Promise<string> {
  const others = leaveOut ?? (await otherWork(ctx, task))
  const out = new Set(others)
  const quoted = shellQuote(range)
  const names = async (args: string[]) => {
    const all = [...args, "-z", "--", ...verifyPaths]
    const { code, stdout, stderr } = await ctx.git.run(task.repoRoot, all, { fresh: true })
    if (code !== 0) throw new Error(`Git could not list the change: ${stderr.trim()}`)
    return stdout.split("\0").filter(Boolean)
  }
  const untracked = range.includes("..")
    ? []
    : (await names(["ls-files", "--others", "--exclude-standard"])).filter((path) => !out.has(path))
  const showNew = "xargs -0 -r -n 1 git diff --no-index -- /dev/null"
  const listNew = "git ls-files -z --others --exclude-standard --"
  // A path with a `$` would not survive PowerShell's quotes, so Windows always gets the list.
  if (others.length <= (windows ? 0 : NAMED_OTHERS_MAX)) {
    const diff = codeDiff(quoted, others)
    if (untracked.length === 0) return diff
    return `${diff}; ${piped(`${listNew} ${codePaths(others)} | ${showNew}`)}`
  }
  const changed = await names(["diff", "--name-only", "--no-renames", range])
  const own = [...changed.filter((path) => !out.has(path)), ...untracked]
  const text = own.map((path) => `:(literal)${path}\0`).join("")
  // One list per content: a command handed out earlier keeps showing what it showed.
  const list = join(task.runtimeDir, `own-files-${Bun.hash(text).toString(36)}`)
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.atomicWrite(list, text)
  const from = `< ${shellQuote(list)}`
  const diff = piped(`xargs -0 -r git diff ${quoted} -- ${from}`)
  if (untracked.length === 0) return diff
  return `${diff}; ${piped(`xargs -0 -r ${listNew} ${from} | ${showNew}`)}`
}
