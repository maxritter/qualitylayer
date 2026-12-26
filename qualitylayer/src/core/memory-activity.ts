import type { Ctx } from "../ctx.ts"
import type { FactoryMemoryAttemptRecord } from "../factory-contracts.ts"
import type { MemoryKeptList, MemoryTaskActivity } from "../memory-contracts.ts"
import { readTaskMemoryPolicy } from "./factory-runtime/memory-policy.ts"
import { segment } from "./memory/validation.ts"
import { memoryActivityPath, readMemoryActivity } from "./memory-activity-read.ts"
import { persistBoundedActivity } from "./memory-activity-size.ts"
import {
  emptySteps,
  isValidStepKey,
  KEEPING_STEP,
  KEPT_LISTS,
  MEMORY_KEPT_IDS_MAX,
  MEMORY_STEP_IDS_MAX,
  stepOf,
  withStepIds,
} from "./memory-activity-steps.ts"
import type { Task } from "./task/store.ts"

export { memoryActivityPath, readMemoryActivity } from "./memory-activity-read.ts"
export { fitMemoryActivityBytes } from "./memory-activity-size.ts"

export const MEMORY_ACTIVITY_RECORD = "memory-activity.md"

/** The task and the step its lessons count under. */
type ActivityPlace = Pick<Task, "repoId" | "slug"> & { stage: string }

/** Where a task's lessons count: the factory stage its run executes, else the task's own step. */
export const activityPlace = (task: ActivityPlace, stageId: string | undefined): ActivityPlace => ({
  repoId: task.repoId,
  slug: task.slug,
  stage: stageId ?? task.stage,
})

/**
 * Counts lessons a task read or saved, and keeps their `ids` under the task's current step (or the
 * factory stage of its `activityPlace`). Guaranteed `<= 32,768` bytes before every write.
 */
export async function recordMemoryActivity(
  ctx: Ctx,
  task: ActivityPlace,
  kind: "reads" | "saves",
  count: number,
  ids: readonly string[] = [],
): Promise<void> {
  if (!Number.isSafeInteger(count) || count < 1) return
  const path = memoryActivityPath(ctx, task.repoId, task.slug)
  await ctx.fs.withLock(`${path}.lock`, async () => {
    const current = await readMemoryActivity(ctx, task.repoId, task.slug)
    const next: MemoryTaskActivity = {
      ...withStepIds(current, task.stage, kind === "reads" ? "used" : "saved", ids),
      [kind]: Math.min(1000000, current[kind] + Math.max(0, count)),
      lastAt: ctx.clock.now(),
    }
    await persistBoundedActivity(ctx, task.repoId, task.slug, next)
  })
}

/**
 * Record one attempt-scoped factory memory activity entry (`FactoryMemoryAttemptRecord`) while
 * strictly enforcing the 32,768-byte UTF-8 ceiling and spilling older details to capped pages.
 */
export async function recordFactoryMemoryAttempt(
  ctx: Ctx,
  task: Pick<Task, "repoId" | "slug">,
  entry: Omit<FactoryMemoryAttemptRecord, "recordedAt"> & { recordedAt?: number },
): Promise<void> {
  if (!isValidStepKey(entry.stageId)) return
  const path = memoryActivityPath(ctx, task.repoId, task.slug)
  await ctx.fs.withLock(`${path}.lock`, async () => {
    const current = await readMemoryActivity(ctx, task.repoId, task.slug)
    const now = entry.recordedAt ?? ctx.clock.now()
    const record: FactoryMemoryAttemptRecord = {
      ...entry,
      recordedAt: now,
      used: entry.used.filter((id) => segment(id)).slice(-MEMORY_STEP_IDS_MAX),
      saved: entry.saved.filter((id) => segment(id)).slice(-MEMORY_STEP_IDS_MAX),
    }
    const existingAttempts = current.attempts ? [...current.attempts] : []
    const idx = existingAttempts.findIndex((a) => a.attemptId === record.attemptId)
    if (idx >= 0) existingAttempts[idx] = record
    else existingAttempts.push(record)

    let updated = withStepIds(current, record.stageId, "used", record.used)
    updated = withStepIds(updated, record.stageId, "saved", record.saved)
    if (record.canMaintain && record.kept) {
      const steps = Object.assign(emptySteps(), updated.steps ?? emptySteps())
      const stepRec = steps[record.stageId] ?? { used: [], saved: [] }
      for (const list of KEPT_LISTS) {
        const items = record.kept[list]
        if (!items?.length) continue
        const keptIds = items.map((i) => i.id).filter((id) => segment(id))
        stepRec[list] = [
          ...(stepRec[list] ?? []).filter((id) => !keptIds.includes(id)),
          ...keptIds,
        ].slice(-MEMORY_KEPT_IDS_MAX)
      }
      steps[record.stageId] = stepRec
      updated = { ...updated, steps }
    }

    const next: MemoryTaskActivity = {
      ...updated,
      reads: Math.min(1000000, current.reads + record.used.length),
      saves: Math.min(1000000, current.saves + record.saved.length),
      lastAt: now,
      attempts: existingAttempts,
    }
    await persistBoundedActivity(ctx, task.repoId, task.slug, next)
  })
}

/**
 * Keeps one lesson id in Verify's list — or any factory stage whose capability grants
 * `canMaintain === true`! Outside maintenance-capable stages nothing is kept.
 */
export async function recordKept(
  ctx: Ctx,
  task: Pick<Task, "repoId" | "slug" | "stage"> & { runtimeDir?: string },
  list: MemoryKeptList,
  id: string,
  options: { canMaintain?: boolean; stageId?: string } = {},
): Promise<void> {
  if (!segment(id)) return
  let stageKey = options.stageId ?? stepOf(task.stage)
  let allowed = stageKey === KEEPING_STEP || options.canMaintain === true
  if (!allowed && task.runtimeDir) {
    const activePolicy = await readTaskMemoryPolicy(ctx, task.runtimeDir)
    if (activePolicy?.policy.canMaintain === true) {
      allowed = true
      stageKey = options.stageId ?? activePolicy.stageId
    }
  }
  if (!allowed || !isValidStepKey(stageKey)) return
  const path = memoryActivityPath(ctx, task.repoId, task.slug)
  await ctx.fs.withLock(`${path}.lock`, async () => {
    const current = await readMemoryActivity(ctx, task.repoId, task.slug)
    const steps = Object.assign(emptySteps(), current.steps ?? emptySteps())
    const review = steps[stageKey] ?? { used: [], saved: [] }
    steps[stageKey] = {
      ...review,
      [list]: [...(review[list] ?? []).filter((kept) => kept !== id), id].slice(
        -MEMORY_KEPT_IDS_MAX,
      ),
    }
    await persistBoundedActivity(ctx, task.repoId, task.slug, {
      ...current,
      steps,
      lastAt: ctx.clock.now(),
    })
  })
}

export function memoryActivityText(activity: MemoryTaskActivity): string {
  const steps = Object.entries(activity.steps ?? {})
    .filter(([, { used, saved }]) => used.length + saved.length > 0)
    .map(
      ([step, { used, saved }]) =>
        `- ${step[0]?.toUpperCase()}${step.slice(1)}: ${used.length} used · ${saved.length} saved`,
    )
  return `# Memory activity\n\n${activity.reads} ${activity.reads === 1 ? "lesson read" : "lessons read"} · ${activity.saves} ${activity.saves === 1 ? "lesson saved" : "lessons saved"}.\n\n${steps.length ? `${steps.join("\n")}\n\n` : ""}${activity.issue ? `${activity.issue}\n\n` : ""}Project lessons are historical evidence. Required instructions and the approved plan remain authoritative.\n`
}
