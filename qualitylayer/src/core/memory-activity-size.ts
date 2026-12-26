// Keeping a task's memory activity within its byte limit: older attempts move to a few detail pages.

import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import type { FactoryMemoryAttemptRecord } from "../factory-contracts.ts"
import type { MemoryStepActivity, MemoryTaskActivity } from "../memory-contracts.ts"
import { MEMORY_ACTIVITY_MAX_BYTES } from "./home-caps.ts"
import { memoryActivityPath } from "./memory-activity-read.ts"
import { emptySteps } from "./memory-activity-steps.ts"
import { projectRuntimeDir } from "./paths.ts"

const MAX_DETAIL_PAGES = 8

const MAX_ATTEMPTS_IN_SUMMARY = 40

function memoryActivityPagePath(ctx: Ctx, project: string, task: string, page: number): string {
  const base = join(projectRuntimeDir(ctx, project), "tasks", task)
  return join(base, `memory-activity-page-${page}.json`)
}

/** What `memory-activity.json` will hold while it is cut to size, and the attempts moved out of it. */
type Summary = {
  activity: MemoryTaskActivity
  steps: Record<string, MemoryStepActivity>
  attempts: FactoryMemoryAttemptRecord[] | undefined
  spilled: FactoryMemoryAttemptRecord[]
}

function serialize({ activity, steps, attempts }: Summary): string {
  return JSON.stringify({
    reads: activity.reads,
    saves: activity.saves,
    lastAt: activity.lastAt,
    ...(activity.issue ? { issue: activity.issue } : {}),
    steps,
    ...(attempts !== undefined ? { attempts } : {}),
  })
}

/** Drops a step's oldest ids: half of a long list, then one at a time; false once one of each is left. */
function trimStepIds(entry: MemoryStepActivity): boolean {
  for (const list of ["used", "saved"] as const) {
    if (entry[list].length <= 4) continue
    entry[list] = entry[list].slice(Math.ceil(entry[list].length / 2))
    return true
  }
  for (const list of ["used", "saved"] as const) {
    if (entry[list].length <= 1) continue
    entry[list] = entry[list].slice(1)
    return true
  }
  return false
}

/** One pass over the steps, ending as soon as the summary fits; false when none had ids to give. */
function trimSteps(summary: Summary, fits: (json: string) => boolean): boolean {
  let trimmed = false
  for (const entry of Object.values(summary.steps)) {
    if (trimStepIds(entry)) trimmed = true
    if (fits(serialize(summary))) break
  }
  return trimmed
}

/** Last resort: drop the oldest stage key (beyond the newest 12), else cut or archive the attempts. */
function dropOldest(summary: Summary): boolean {
  const { steps, attempts } = summary
  const [oldestKey, ...newerKeys] = Object.keys(steps)
  if (oldestKey !== undefined && newerKeys.length >= 12) {
    delete steps[oldestKey]
    return true
  }
  const last = attempts?.at(-1)
  if (!attempts || !last) return false
  if (last.used.length > 2 || last.saved.length > 2) {
    attempts[attempts.length - 1] = {
      ...last,
      used: last.used.slice(-2),
      saved: last.saved.slice(-2),
    }
  } else {
    // Nothing left to trim inside the summary: archive the remaining attempts.
    summary.spilled.push(...attempts)
    summary.attempts = []
  }
  return true
}

/**
 * Enforce the strict UTF-8 byte ceiling (`MEMORY_ACTIVITY_MAX_BYTES = 32,768`) BEFORE writing
 * `memory-activity.json`. Returns the serialized JSON guaranteed `<= maxBytes` and any older
 * attempts spilled out so callers can archive them to bounded detail pages.
 */
export function fitMemoryActivityBytes(
  activity: MemoryTaskActivity,
  maxBytes = MEMORY_ACTIVITY_MAX_BYTES,
): { json: string; spilledAttempts: FactoryMemoryAttemptRecord[] } {
  const fits = (json: string) => Buffer.byteLength(json, "utf8") <= maxBytes
  const attempts = activity.attempts ? [...activity.attempts] : undefined
  const summary: Summary = {
    activity,
    steps: Object.assign(emptySteps(), activity.steps ?? emptySteps()),
    attempts,
    // First cap attempt count in summary to keep pages bounded.
    spilled: attempts?.splice(0, Math.max(0, attempts.length - MAX_ATTEMPTS_IN_SUMMARY)) ?? [],
  }

  let json = serialize(summary)
  // Phase 1: spill oldest attempts until within byte cap.
  while (!fits(json) && attempts && attempts.length > 1) {
    summary.spilled.push(...attempts.splice(0, 1))
    json = serialize(summary)
  }
  // Phase 2: trim oldest step id entries across stages if >10 stages still exceed 32 KiB.
  while (!fits(json) && (trimSteps(summary, fits) || dropOldest(summary))) json = serialize(summary)

  return { json, spilledAttempts: summary.spilled }
}

async function writeSpilledAttemptsPage(
  ctx: Ctx,
  project: string,
  task: string,
  spilled: readonly FactoryMemoryAttemptRecord[],
): Promise<void> {
  if (spilled.length === 0) return
  const taskDir = join(projectRuntimeDir(ctx, project), "tasks", task)
  await ctx.fs.mkdir(taskDir)
  const existing = (await ctx.fs.readdir(taskDir).catch(() => []))
    .map((name) => /^memory-activity-page-(\d+)\.json$/.exec(name))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => Number(m[1]))
    .sort((a, b) => a - b)
  const nextPage = (existing.at(-1) ?? 0) + 1
  const payload = JSON.stringify({ page: nextPage, attempts: spilled })
  if (Buffer.byteLength(payload, "utf8") <= MEMORY_ACTIVITY_MAX_BYTES) {
    await ctx.fs.atomicWrite(memoryActivityPagePath(ctx, project, task, nextPage), payload)
  }
  // Evict oldest pages beyond MAX_DETAIL_PAGES to keep home bounded.
  const allPages = [...existing, nextPage]
  if (allPages.length > MAX_DETAIL_PAGES) {
    for (const drop of allPages.slice(0, allPages.length - MAX_DETAIL_PAGES)) {
      await ctx.fs.remove(memoryActivityPagePath(ctx, project, task, drop)).catch(() => {})
    }
  }
}

export async function persistBoundedActivity(
  ctx: Ctx,
  project: string,
  taskSlug: string,
  activity: MemoryTaskActivity,
): Promise<void> {
  const path = memoryActivityPath(ctx, project, taskSlug)
  const { json, spilledAttempts } = fitMemoryActivityBytes(activity, MEMORY_ACTIVITY_MAX_BYTES)
  await ctx.fs.mkdir(join(projectRuntimeDir(ctx, project), "tasks", taskSlug))
  await writeSpilledAttemptsPage(ctx, project, taskSlug, spilledAttempts)
  await ctx.fs.atomicWrite(path, json)
}
