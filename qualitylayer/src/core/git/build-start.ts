// What the checkout held when the build started, recorded by the first `next` into Implement: the
// paths git reported as changed and what each held, so Verify and build prompts can distinguish
// pre-existing edits and staged baselines from this task's own working-tree changes.

import { lstat } from "node:fs/promises"
import { join, relative, sep } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { byCode } from "../code-order.ts"
import { allTasks, type Outline } from "../docs/outline.ts"
import type { Task } from "../task/store.ts"
import {
  covers,
  stagedPaths,
  startBlobs,
  statusEntries,
  workFileState,
  workState,
} from "./worktree-status.ts"

export {
  COMMIT_ALIAS_HINT,
  recordSliceCommit,
  removeDuplicateSliceCommits,
  sliceCommits,
} from "./build-start-receipts.ts"

export type BuildStart = {
  at: number
  /** Commits after this ancestor can consume a dirty baseline before a later slice edits it. */
  head?: string
  /** Every path git reported as changed, with what it held (see `workState`). */
  state: Record<string, string>
  /** The content of each tracked file that was already changed then, as stored blobs (`startBlobs`). */
  blobs?: Record<string, string>
  /** The paths staged then, the task's own plan folder left out. */
  staged: string[]
  /** Files the task cards named when this exact dirty baseline was captured (absent before the cards). */
  approvedFiles?: string[]
}

const startPath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "build-start.json")

/** The task's plan folder, as git names paths below it. */
export const planFolder = (task: Pick<Task, "repoRoot" | "dir">): string =>
  `${relative(task.repoRoot, task.dir).split(sep).join("/")}/`

/** Record what the checkout holds as the build starts; null when git cannot say. */
export async function recordBuildStart(
  ctx: Ctx,
  task: Task,
  approvedFiles?: string[],
): Promise<BuildStart | null> {
  const head = await ctx.git.run(task.repoRoot, ["rev-parse", "HEAD"])
  const state = await workState(task.repoRoot)
  const staged = await stagedPaths(task.repoRoot)
  if (state === null || staged === null) return null
  const own = planFolder(task)
  const start: BuildStart = {
    at: ctx.clock.now(),
    ...(head.code === 0 ? { head: head.stdout.trim() } : {}),
    state: Object.fromEntries(state),
    blobs: await startBlobs(
      task.repoRoot,
      [...state.keys()].filter((path) => !path.startsWith(own)),
    ),
    staged: staged.filter((path) => !path.startsWith(own)),
    ...(approvedFiles ? { approvedFiles: [...new Set(approvedFiles)].sort(byCode) } : {}),
  }
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.atomicWrite(startPath(task), `${JSON.stringify(start)}\n`)
  return start
}

/** Nobody wrote, renamed or replaced this file since the task began. */
async function olderThan(task: Pick<Task, "repoRoot" | "created">, path: string): Promise<boolean> {
  const info = await lstat(join(task.repoRoot, path)).catch(() => null)
  return info?.isFile() === true && Math.max(info.mtimeMs, info.ctimeMs) < task.created
}

/**
 * A build that moved to the checkout its code stands in: what that checkout holds is the build's, but
 * for what was changed before the task and what is staged there, which can be another pull request's.
 * Returns those files: nothing says that a session of the task wrote them.
 */
export async function restartBuildRecord(
  ctx: Ctx,
  task: Task,
  head: string | null,
): Promise<string[]> {
  const at = (await readBuildStart(ctx, task))?.at ?? ctx.clock.now()
  const own = planFolder(task)
  const changed = [...((await statusEntries(task.repoRoot)) ?? [])].filter(
    ([path]) => !path.startsWith(own),
  )
  const state: BuildStart["state"] = {}
  for (const [path] of changed)
    if (await olderThan(task, path)) state[path] = await workFileState(task.repoRoot, path)
  // Staged as it is: an edit made since would stand beside it in the second column.
  const staged = changed.flatMap(([path, code]) => (code[1] === " " ? [path] : []))
  const start: BuildStart = {
    at,
    ...(head === null ? {} : { head }),
    state,
    blobs: await startBlobs(task.repoRoot, Object.keys(state)),
    staged,
  }
  await ctx.fs.atomicWrite(startPath(task), `${JSON.stringify(start)}\n`)
  return [...new Set([...Object.keys(state), ...staged])]
}

export async function readBuildStart(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<BuildStart | null> {
  try {
    return JSON.parse(await ctx.fs.readFile(startPath(task))) as BuildStart
  } catch {
    return null
  }
}

/** Tells the files that were changed when the build started and that nobody touched since. */
export async function untouchedSinceBuildStart(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir" | "repoRoot">,
): Promise<(path: string) => Promise<boolean>> {
  const start = await readBuildStart(ctx, task)
  return async (path) => {
    const then = start?.state[path]
    return then !== undefined && (await workFileState(task.repoRoot, path)) === then
  }
}

/** A staged baseline this large is surfaced before the first slice, whatever its files are. */
export const LARGE_STAGED = 20

export type StagedBaseline = { files: number; named_by_cards: string[] }

/** The work staged when the build started, when it is large or a card's file is in it; else null. */
export function stagedBaseline(start: BuildStart, outline: Outline): StagedBaseline | null {
  const files = allTasks(outline).flatMap((t) => t.files)
  const named = start.staged.filter((path) => files.some((file) => covers(file, path))).sort(byCode)
  if (start.staged.length < LARGE_STAGED && named.length === 0) return null
  return { files: start.staged.length, named_by_cards: named }
}

/** The build's first reply with the staged baseline named first and listed as `staged_before_build`. */
export function withStagedBaseline<P extends Record<string, unknown>>(
  payload: P,
  found: StagedBaseline | null,
): P {
  if (found === null) return payload
  const rest = typeof payload.instructions === "string" ? payload.instructions : ""
  return {
    ...payload,
    staged_before_build: found,
    instructions: [stagedBaselineText(found), rest].filter((part) => part !== "").join("\n\n"),
  }
}

/** What the session is told about a staged baseline, first thing in the build's first reply. */
export function stagedBaselineText(found: StagedBaseline): string {
  const shown = found.named_by_cards.slice(0, 5).map((path) => `\`${path}\``)
  const more = found.named_by_cards.length - shown.length
  const named =
    found.named_by_cards.length > 0
      ? `, ${found.named_by_cards.length} of them files the Plan's cards change (${shown.join(", ")}${more > 0 ? ` and ${more} more` : ""})`
      : ""
  return (
    `**${found.files} file${found.files === 1 ? " is" : "s are"} staged and not committed**, from before the build${named}. ` +
    "Leave the index unchanged. Note the staged edits on a `- Baseline:` line and keep this task's changes in the working tree."
  )
}
