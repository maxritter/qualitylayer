// Helper-set persistence, duration recording and slice-helper lifecycle.

import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import type { FiledHelper, Helper } from "./briefs.ts"
import { type BuildPlace, buildPlace, stillPlaced } from "./git/build-place.ts"
import { helperKind, recordDuration } from "./helper-history.ts"
import type { Task } from "./task/store.ts"

/** `done` is set when the helper's last command was `progress <id> done`: it is over. */
export type HelperLine = {
  id: string
  line: string
  at: number
  /** First reported work, never the allocation time. Absent until a line reports work. */
  started?: number
  done?: true
}

/** One Chat slice helper's hand-out: its slice and when; a stop releases it. */
export type SliceEntry = {
  n: number
  at: number
  released?: true
}

export type HelperFile = {
  started: number
  /** The stage the task was in when these were handed out. */
  stage?: string
  /** What the set is for (research, judge, …): the kind its duration is remembered under. */
  role?: Helper["role"]
  /** The role of each helper of a set that holds more than one. */
  roles?: Record<string, Helper["role"]>
  /** The most minutes any helper of the set was told it has. */
  minutes?: number
  /** Its duration is in the machine's history; set once. */
  recorded?: boolean
  ids: string[]
  lines: Record<string, HelperLine>
  offers?: Record<string, FiledHelper>
  /** In Verify, where the change stood that the briefs name. */
  place?: BuildPlace
  /** The slice each Chat slice helper builds, and when it was handed out. */
  slices?: Record<string, SliceEntry>
  /**
   * Helpers of a replaced set that had not said `done` (a quality pass still running when an
   * amendment sends the build back to Implement): their progress is accepted until they do.
   */
  retired?: string[]
}

/** One set of helpers that is over, kept for the Verify header's minutes: when it ran and what for. */
export type PastSet = { role: string; stage: string; started: number; ended: number }

export const helpersPath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "helpers.json")
export const helpersLockPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "helpers.lock")
const setsPath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "helper-sets.json")

export async function readHelperFile(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<HelperFile | null> {
  const path = helpersPath(task)
  if (!(await ctx.fs.exists(path))) return null
  try {
    return JSON.parse(await ctx.fs.readFile(path)) as HelperFile
  } catch {
    return null
  }
}

/** Quality readers keep their dispatch identity until their actual completion report. */
export async function unfinishedQualityOffers(ctx: Ctx, task: Task): Promise<FiledHelper[]> {
  const file = await readHelperFile(ctx, task)
  if (file?.stage !== task.stage || file.recorded === true) return []
  // Its brief names a checkout or a diff that is no longer the task's: it is written anew.
  if (!stillPlaced(file.place, await buildPlace(ctx, task))) return []
  return file.ids.flatMap((id) => {
    const offer = file.offers?.[id]
    return offer && offer.role === "security" && file.lines[id]?.done !== true ? [offer] : []
  })
}

/**
 * A set's measured span begins at its first work report. Allocation is not evidence of work;
 * older reports without that first timestamp cannot provide a measured duration.
 */
export function reportedSpan(
  file: HelperFile,
  /** Only these helpers' lines count: one role of a set that holds several. */
  ids?: readonly string[],
): { started: number; ended: number } | null {
  const timed = Object.values(file.lines).filter(
    (line): line is HelperLine & { started: number } =>
      line.started !== undefined && (ids === undefined || ids.includes(line.id)),
  )
  if (timed.length === 0) return null
  return {
    started: Math.min(...timed.map((line) => line.started)),
    ended: Math.max(...timed.map((line) => line.at)),
  }
}

/** The role a helper of the set was handed out for. */
const roleOfHelper = (file: HelperFile, id: string): Helper["role"] | undefined =>
  file.roles?.[id] ?? (file.slices?.[id] !== undefined ? "slice" : file.role)

export async function rememberSet(ctx: Ctx, file: HelperFile): Promise<boolean> {
  if (file.recorded === true || file.role === undefined) return false
  // Each role of the set is remembered on its own.
  const byRole = new Map<Helper["role"], string[]>()
  for (const id of file.ids) {
    const role = roleOfHelper(file, id)
    if (role === undefined) continue
    byRole.set(role, [...(byRole.get(role) ?? []), id])
  }
  for (const [role, ids] of byRole) {
    const span = reportedSpan(file, ids)
    if (span !== null && span.ended > span.started)
      await recordDuration(ctx, helperKind(role), span.ended - span.started)
  }
  return Object.keys(file.lines).length > 0
}

export async function readPastSets(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<PastSet[]> {
  try {
    const parsed = JSON.parse(await ctx.fs.readFile(setsPath(task))) as unknown
    return Array.isArray(parsed) ? (parsed as PastSet[]) : []
  } catch {
    return []
  }
}

/** A replaced set keeps its measured report span in the task's list of past sets. */
export async function archiveSet(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  file: HelperFile,
): Promise<void> {
  if (file.role === undefined || file.stage === undefined) return
  const span = reportedSpan(file)
  if (span === null || span.ended <= span.started) return
  const past = await readPastSets(ctx, task)
  await ctx.fs.atomicWrite(
    setsPath(task),
    `${JSON.stringify([...past, { role: file.role, stage: file.stage, ...span }], null, 2)}\n`,
  )
}

/** The current set's measured report span; null without a known first work report. */
export async function currentSet(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<(PastSet & { running: boolean }) | null> {
  const file = await readHelperFile(ctx, task)
  if (file === null || file.role === undefined || file.stage === undefined) return null
  const span = reportedSpan(file)
  if (span === null) return null
  const running = file.ids.some(
    (id) => file.lines[id] !== undefined && file.lines[id]?.done !== true,
  )
  return { role: file.role, stage: file.stage, ...span, running }
}

/** The running helpers in launch order, with their latest line when they have reported one. */
export async function helperLines(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<{ id: string; line: string | null; at: number | null; done: boolean }[]> {
  const file = await readHelperFile(ctx, task)
  if (file === null) return []
  return file.ids.map((id) => ({
    id,
    line: file.lines[id]?.line ?? null,
    at: file.lines[id]?.at ?? null,
    done: file.lines[id]?.done === true,
  }))
}

/**
 * End the Chat helpers handed slice `n` that have not said `done`, as their own `progress <id>
 * done` would, with `line` as their last word. The ids it ended; none when no helper held the slice.
 */
export async function endSliceHelpers(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  n: number,
  line: string,
): Promise<string[]> {
  return ctx.fs.withLock(helpersLockPath(task), async () => {
    const file = await readHelperFile(ctx, task)
    if (file === null) return []
    const owners = file.ids.filter(
      (id) =>
        file.slices?.[id]?.n === n &&
        file.slices[id]?.released !== true &&
        file.lines[id]?.done !== true,
    )
    if (owners.length === 0) return []
    const at = ctx.clock.now()
    for (const id of owners) {
      const entry = file.slices?.[id]
      if (entry !== undefined) entry.released = true
      const previous = file.lines[id]
      file.lines[id] = {
        id,
        line,
        at,
        ...(previous?.started !== undefined ? { started: previous.started } : {}),
        done: true,
      }
    }
    await ctx.fs.atomicWrite(helpersPath(task), `${JSON.stringify(file, null, 2)}\n`)
    return owners
  })
}
