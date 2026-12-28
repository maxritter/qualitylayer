// What of a checkout's change is the task's. A person's notes, or another task's work, often lie
// uncommitted beside it: Verify neither scans nor counts them. Left out is only what is surely not
// the task's; a file whose author no record settles stays in, and is named as such.

import { stat } from "node:fs/promises"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { plannedPaths, within } from "../gate/build-paths.ts"
import { shellQuote } from "../shell.ts"
import type { Task } from "../task/store.ts"
import { codeDiff } from "../verification-types.ts"
import { buildBase } from "./base.ts"
import { readBuildStart, untouchedSinceBuildStart } from "./build-start.ts"
import { revisionPaths } from "./revision-paths.ts"
import { exactForeignEdits, otherTasksOnly, ownEdits } from "./session-edits.ts"
import { taskCommitDiff } from "./task-diff.ts"
import { verifyPaths } from "./verify-paths.ts"
import { type WorkingTreeDiffSummary, workingTreeDiffSummary } from "./verify-range.ts"

/** The files the task's cards name in this checkout, and the ones its sessions edited. */
export async function ownPaths(ctx: Ctx, task: Task) {
  const planned = revisionPaths(
    task.repoRoot,
    (await plannedPaths(ctx, task).catch(() => null)) ?? [],
  )
  const edited = await ownEdits(ctx, { id: task.repoId, root: task.repoRoot }, task.slug).catch(
    () => [] as string[],
  )
  return { planned, edited }
}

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

/** Of `paths`, uncommitted in the task's checkout: not the task's, and without a known author. */
async function sortLoose(ctx: Ctx, task: Task, paths: string[]) {
  const { planned, edited } = await ownPaths(ctx, task)
  const own = [...planned.local, ...edited]
  const open = paths.filter((path) => !within(own, path))
  const repo = { id: task.repoId, root: task.repoRoot }
  const foreign = await exactForeignEdits(ctx, repo, task.slug, open, true)
  const before = await fromBeforeTask(ctx, task)
  const others: string[] = []
  const unclear: string[] = []
  for (const path of open)
    (foreign[path]?.sameMode === true || (await before(path)) ? others : unclear).push(path)
  // Without a record of the build's start nothing tells the task's files from older ones.
  return { others, unclear: (await readBuildStart(ctx, task)) === null ? [] : unclear }
}

export type TaskChange = WorkingTreeDiffSummary & {
  /** Uncommitted files left out: changed before the task, or as another task's session left them. */
  others: string[]
  /** Uncommitted files counted although no record says who changed them. */
  unclear: string[]
}

/** The checkout's change against `base` without the uncommitted files that are not the task's. */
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
  const { others, unclear } = await sortLoose(ctx, task, loose)
  const out = new Set(others)
  const kept = (paths: string[]) => paths.filter((path) => !out.has(path))
  return {
    ...whole,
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

/** The command that shows a reviewer the change over `range`, without `leaveOut`. */
export async function taskDiffCommand(
  ctx: Ctx,
  task: Task,
  range: string,
  leaveOut?: readonly string[],
): Promise<string> {
  const others = leaveOut ?? (await otherWork(ctx, task))
  const quoted = shellQuote(range)
  if (others.length <= NAMED_OTHERS_MAX) return codeDiff(quoted, others)
  const names = async (args: string[]) => {
    const all = [...args, "-z", "--", ...verifyPaths]
    const { code, stdout, stderr } = await ctx.git.run(task.repoRoot, all, { fresh: true })
    if (code !== 0) throw new Error(`Git could not list the change: ${stderr.trim()}`)
    return stdout.split("\0").filter(Boolean)
  }
  // An untracked file has no diff; the list still names it for the reviewer.
  const changed = await names(["diff", "--name-only", "--no-renames", range])
  const loose = await names(["ls-files", "--others", "--exclude-standard"])
  const out = new Set(others)
  const own = [...new Set([...changed, ...loose])].filter((path) => !out.has(path))
  const text = own.map((path) => `:(literal)${path}\0`).join("")
  // One list per content: a command handed out earlier keeps showing what it showed.
  const list = join(task.runtimeDir, `own-files-${Bun.hash(text).toString(36)}`)
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.atomicWrite(list, text)
  return `xargs -0 -r git diff ${quoted} -- < ${shellQuote(list)}`
}

/** What Verify's reply says about the uncommitted files it left out or could not place. */
export function changeWords({ others = [], unclear = [] }: Partial<TaskChange>): string {
  const one = (count: number, single: string, many: string) => (count === 1 ? single : many)
  return [
    others.length > 0 &&
      `${others.length} other uncommitted ${one(others.length, "file is", "files are")} not part of this task and ${one(others.length, "was", "were")} not checked.`,
    unclear.length > 0 &&
      `No record says who changed ${unclear.length} uncommitted ${one(unclear.length, "file", "files")}, so ${one(unclear.length, "it was", "they were")} checked too (\`diff.unclear\`).`,
  ]
    .filter(Boolean)
    .join(" ")
}
