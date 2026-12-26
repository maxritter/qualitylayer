// A run's tree can move while it runs: another session edits the checkout, or the build commits.
// Nothing is refused for it. A run keeps a snapshot of the files it ran against; when its record
// is read against a moved tree, the changed paths are split into the code the run
// exercised and everything else, one deviation line counts them, and the build session judges
// whether to run again.

import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import { byCode } from "./code-order.ts"
import { appendToSection, NOTES } from "./docs/build-log.ts"
import type { Outline } from "./docs/outline.ts"
import { fileRevision, within } from "./gate/revision.ts"
import { buildBase } from "./git/base.ts"
import { untrackedFiles } from "./git/repo.ts"
import type { Task } from "./task/store.ts"

/** One run read against a tree that had moved since it ran. */
export type Moved = {
  /** The verification round. */
  iteration: number
  at: number
  /** Changed paths the run exercised: built code, and anything committed. */
  exercised: string[]
  /** Changed paths it did not: files only a later slice names, or another session's. */
  others: string[]
}

const movedPath = (task: Task) => join(task.runtimeDir, "moved.json")
const snapshotPath = (task: Task, name: string) =>
  join(task.runtimeDir, "snapshots", `${name}.json`)
const codeOnly = (paths: string[]) => paths.filter((p) => p !== "" && !p.startsWith("docs/plans/"))

async function lines(ctx: Ctx, task: Task, args: string[]): Promise<string[]> {
  const result = await ctx.git.run(task.repoRoot, args)
  return result.code === 0 ? codeOnly(result.stdout.split("\0")) : []
}

/** Every file that differs from the build's base, with a digest of what it holds now. */
async function filesNow(ctx: Ctx, task: Task): Promise<Record<string, string>> {
  const base = await buildBase(ctx, task)
  if (base === null) return {}
  const paths = new Set([
    ...(await lines(ctx, task, ["diff", "--name-only", "-z", base])),
    ...codeOnly((await untrackedFiles(ctx, task.repoRoot)) ?? []),
  ])
  const files: Record<string, string> = {}
  for (const path of [...paths].sort(byCode))
    files[path] = await fileRevision(ctx, join(task.repoRoot, path))
  return files
}

/** Remember the files a run is handed out against. */
export async function saveSnapshot(ctx: Ctx, task: Task, name: string): Promise<void> {
  await ctx.fs.mkdir(join(task.runtimeDir, "snapshots"))
  await ctx.fs.atomicWrite(
    snapshotPath(task, name),
    `${JSON.stringify(await filesNow(ctx, task))}\n`,
  )
}

/** The digest of each file that differed from the base when the snapshot `name` was kept. */
export async function readSnapshot(
  ctx: Ctx,
  task: Task,
  name: string,
): Promise<Record<string, string>> {
  try {
    return JSON.parse(await ctx.fs.readFile(snapshotPath(task, name))) as Record<string, string>
  } catch {
    // A run handed out before snapshots existed: everything that differs counts as changed.
    return {}
  }
}

/**
 * What changed since the snapshot `name`, split by whether the run exercised it: the files of the
 * slices built so far, and every file the build committed. Without a plan, every change counts.
 */
export async function movedSince(
  ctx: Ctx,
  task: Task,
  outline: Outline | null,
  name: string,
): Promise<{ exercised: string[]; others: string[] }> {
  const before = await readSnapshot(ctx, task, name)
  const now = await filesNow(ctx, task)
  const changed = [...new Set([...Object.keys(before), ...Object.keys(now)])]
    .filter((path) => before[path] !== now[path])
    .sort(byCode)
  const base = await buildBase(ctx, task)
  const committed = new Set(
    base !== null ? await lines(ctx, task, ["diff", "--name-only", "-z", base, "HEAD"]) : [],
  )
  const built =
    outline?.slices
      .filter((s) => s.tasks.length > 0 && s.tasks.every((t) => t.checked))
      .flatMap((s) => s.tasks.flatMap((t) => t.files)) ?? []
  const ran = (path: string) => outline === null || committed.has(path) || within(built, path)
  return { exercised: changed.filter(ran), others: changed.filter((p) => !ran(p)) }
}

export async function movedEntries(ctx: Ctx, task: Task): Promise<Moved[]> {
  try {
    return JSON.parse(await ctx.fs.readFile(movedPath(task))) as Moved[]
  } catch {
    return []
  }
}

const listed = (paths: string[]) =>
  paths.length > 6
    ? `${paths.slice(0, 6).join(", ")} and ${paths.length - 6} more`
    : paths.join(", ")

/**
 * Keep what moved, and say so once in the build log's deviations: `what` names the run
 * ("verification round 1"). Returns the log text to write when the caller holds the log, so a
 * rewrite of the run's revision and this note land in one write.
 */
export async function recordMoved(
  ctx: Ctx,
  task: Task,
  entry: Omit<Moved, "at">,
  what: string,
  log: string,
): Promise<string> {
  const saved = await movedEntries(ctx, task)
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.atomicWrite(
    movedPath(task),
    `${JSON.stringify([...saved, { ...entry, at: ctx.clock.now() }])}\n`,
  )
  const total = entry.exercised.length + entry.others.length
  const files = `${total} ${total === 1 ? "file" : "files"}`
  const ran =
    entry.exercised.length === 0
      ? "none of it code the run exercised"
      : `${entry.exercised.length} of them code the run exercised`
  return appendToSection(
    log,
    NOTES,
    `- ${what} was recorded while ${files} changed, ${ran}; rerun it or keep it and say why here; nothing you approved changes`,
  )
}

/** The words `next` adds to its reply for the runs that moved while they ran. */
export function movedNote(entries: Moved[]): string {
  const what = (m: Moved) => `verification round ${m.iteration}`
  const lead =
    "**The tree moved while a run was in progress, and nothing was refused for it.** The record now names the code it stands on, and one deviation line in the build log counts how many files changed."
  const per = entries.map((m) =>
    m.exercised.length > 0
      ? `- ${what(m)}: code it ran changed (${listed(m.exercised)})${m.others.length > 0 ? `; other files changed too (${listed(m.others)})` : ""}.`
      : `- ${what(m)}: only files it did not run changed (${listed(m.others)}).`,
  )
  const judge = entries.some((m) => m.exercised.length > 0)
    ? 'Recheck only affected behavior. Passing reviewer-added tests and records do not by themselves require another round: keep unaffected evidence, explain why in that deviation line (ending with "nothing you approved changes"), and go on with the moves `qualitylayer next` lists. When the reply says the pass no longer covers the change, `qualitylayer verify recheck` hands it to a fresh reviewer.'
    : "Nothing it ran changed: go on."
  return [lead, ...per, judge].join("\n")
}
