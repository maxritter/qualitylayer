import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import type { FactoryMemoryAttemptRecord } from "../factory-contracts.ts"
import type { MemoryKeptList, MemoryStepActivity, MemoryTaskActivity } from "../memory-contracts.ts"
import { readTaskMemoryPolicy } from "./factory-runtime/memory-policy.ts"
import { MEMORY_ACTIVITY_MAX_BYTES } from "./home-caps.ts"
import { segment } from "./memory/validation.ts"
import { projectRuntimeDir } from "./paths.ts"
import type { Task } from "./task/store.ts"

export const MEMORY_ACTIVITY_RECORD = "memory-activity.md"
const MAX_DETAIL_PAGES = 8
const MAX_ATTEMPTS_IN_SUMMARY = 40

/** Safe generalized stage key: lowercase/digits/hyphens/underscores, supporting >10 custom stages. */
const STEP_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/
const FORBIDDEN_STEP_KEYS = new Set(["__proto__", "prototype"])

function isValidStepKey(name: string): boolean {
  return STEP_NAME.test(name) && !FORBIDDEN_STEP_KEYS.has(name)
}

function emptySteps(): Record<string, MemoryStepActivity> {
  return Object.create(null) as Record<string, MemoryStepActivity>
}

export function memoryActivityPath(ctx: Ctx, project: string, task: string): string {
  const safe = /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/
  if (!safe.test(project) || !safe.test(task) || project.includes("..") || task.includes(".."))
    throw new Error("Invalid task memory scope.")
  return join(projectRuntimeDir(ctx, project), "tasks", task, "memory-activity.json")
}

function memoryActivityPagePath(ctx: Ctx, project: string, task: string, page: number): string {
  const base = join(projectRuntimeDir(ctx, project), "tasks", task)
  return join(base, `memory-activity-page-${page}.json`)
}

/** The most lesson ids one step keeps in each list. */
export const MEMORY_STEP_IDS_MAX = 20

const idList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value
        .filter((id): id is string => typeof id === "string" && segment(id))
        .slice(-MEMORY_STEP_IDS_MAX)
    : []

/** Review's lists of the lessons it kept true hold this many ids each. */
export const MEMORY_KEPT_IDS_MAX = 10
const KEPT_LISTS: MemoryKeptList[] = ["revised", "retired", "confirmed"]

function readSteps(value: unknown): Record<string, MemoryStepActivity> {
  const steps = emptySteps()
  if (!value || typeof value !== "object" || Array.isArray(value)) return steps
  for (const [name, entry] of Object.entries(value)) {
    if (!isValidStepKey(name) || !entry || typeof entry !== "object") continue
    const lists = entry as Record<string, unknown>
    const stepEntry: MemoryStepActivity = { used: idList(lists.used), saved: idList(lists.saved) }
    for (const list of KEPT_LISTS) {
      if (Array.isArray(lists[list])) {
        const kept = idList(lists[list]).slice(-MEMORY_KEPT_IDS_MAX)
        if (kept.length > 0 || name === KEEPING_STEP) stepEntry[list] = kept
      }
    }
    steps[name] = stepEntry
  }
  return steps
}

function readAttempts(value: unknown): FactoryMemoryAttemptRecord[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out: FactoryMemoryAttemptRecord[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue
    const item = raw as Partial<FactoryMemoryAttemptRecord>
    if (
      typeof item.attemptId !== "string" ||
      typeof item.runId !== "string" ||
      typeof item.stageId !== "string" ||
      !isValidStepKey(item.stageId)
    )
      continue
    const kept: Partial<
      Record<MemoryKeptList, Array<{ id: string; replacedBy?: string; reason?: string }>>
    > = Object.create(null)
    let hasKept = false
    if (item.kept && typeof item.kept === "object") {
      for (const list of KEPT_LISTS) {
        const entries = item.kept[list]
        if (Array.isArray(entries) && entries.length > 0) {
          kept[list] = entries
            .filter(
              (e): e is { id: string; replacedBy?: string; reason?: string } =>
                Boolean(e) && typeof e === "object" && typeof e.id === "string" && segment(e.id),
            )
            .slice(-MEMORY_KEPT_IDS_MAX)
          hasKept = true
        }
      }
    }
    out.push({
      attemptId: item.attemptId,
      runId: item.runId,
      stageId: item.stageId,
      stageLabel: typeof item.stageLabel === "string" ? item.stageLabel : item.stageId,
      round: typeof item.round === "number" && Number.isSafeInteger(item.round) ? item.round : 1,
      canMaintain: item.canMaintain === true,
      recordedAt: typeof item.recordedAt === "number" ? item.recordedAt : 0,
      used: idList(item.used),
      saved: idList(item.saved),
      ...(hasKept ? { kept } : {}),
    })
  }
  return out
}

export async function readMemoryActivity(
  ctx: Ctx,
  project: string,
  task: string,
): Promise<MemoryTaskActivity> {
  const path = memoryActivityPath(ctx, project, task)
  if (!(await ctx.fs.exists(path))) return { reads: 0, saves: 0, lastAt: 0, steps: emptySteps() }
  await ctx.fs.assertSafeDirectory?.(join(projectRuntimeDir(ctx, project), "tasks", task))
  const entry = await ctx.fs.lstat?.(path)
  if (entry && entry.kind !== "file")
    throw new Error("Task memory activity must be a regular file.")
  const size = (await ctx.fs.stat?.(path))?.size
  if (size !== undefined && size > MEMORY_ACTIVITY_MAX_BYTES)
    throw new Error("Task memory activity exceeds its limit.")
  try {
    const value = JSON.parse(
      (await ctx.fs.readFile(path)).slice(0, MEMORY_ACTIVITY_MAX_BYTES),
    ) as MemoryTaskActivity
    if (
      ![value.reads, value.saves, value.lastAt].every(
        (item) => Number.isSafeInteger(item) && item >= 0,
      )
    )
      throw new Error()
    const attempts = readAttempts(value.attempts)
    return {
      reads: value.reads,
      saves: value.saves,
      lastAt: value.lastAt,
      ...(typeof value.issue === "string" ? { issue: value.issue.slice(0, 160) } : {}),
      steps: readSteps(value.steps),
      ...(attempts !== undefined ? { attempts } : {}),
    }
  } catch {
    return {
      reads: 0,
      saves: 0,
      lastAt: 0,
      issue: "The task's memory activity could not be read.",
      steps: emptySteps(),
    }
  }
}

/** The step whose lists keep what the person's review did to the project's lessons in v15. */
const KEEPING_STEP = "verify"

/** The step a task's lessons count under: its stage, with a shipped one in Verify. */
export const stepOf = (stage: string): string => (stage === "shipped" ? "verify" : stage)

/** The activity with `ids` added to the step's list, newest last: an id used again moves to the end. */
export function withStepIds(
  current: MemoryTaskActivity,
  stage: string,
  list: "used" | "saved",
  ids: readonly string[],
): MemoryTaskActivity {
  const step = stepOf(stage)
  if (!isValidStepKey(step) || ids.length === 0) return current
  const steps = Object.assign(emptySteps(), current.steps ?? emptySteps())
  const entry = steps[step] ?? { used: [], saved: [] }
  const merged = [...entry[list].filter((id) => !ids.includes(id)), ...ids]
  steps[step] = { ...entry, [list]: merged.slice(-MEMORY_STEP_IDS_MAX) }
  return { ...current, steps }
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
  const steps = Object.assign(emptySteps(), activity.steps ?? emptySteps())
  let attempts = activity.attempts ? [...activity.attempts] : undefined
  const spilledAttempts: FactoryMemoryAttemptRecord[] = []

  const build = (): string =>
    JSON.stringify({
      reads: activity.reads,
      saves: activity.saves,
      lastAt: activity.lastAt,
      ...(activity.issue ? { issue: activity.issue } : {}),
      steps,
      ...(attempts !== undefined ? { attempts } : {}),
    })

  // First cap attempt count in summary to keep pages bounded.
  if (attempts && attempts.length > MAX_ATTEMPTS_IN_SUMMARY) {
    const spillCount = attempts.length - MAX_ATTEMPTS_IN_SUMMARY
    spilledAttempts.push(...attempts.slice(0, spillCount))
    attempts = attempts.slice(spillCount)
  }

  let json = build()
  // Phase 1: spill oldest attempts until within byte cap.
  while (Buffer.byteLength(json, "utf8") > maxBytes && attempts && attempts.length > 1) {
    const oldest = attempts.shift()
    if (oldest) spilledAttempts.push(oldest)
    json = build()
  }

  // Phase 2: trim oldest step id entries across stages if >10 stages still exceed 32 KiB.
  while (Buffer.byteLength(json, "utf8") > maxBytes) {
    let trimmed = false
    const stageKeys = Object.keys(steps)
    for (const key of stageKeys) {
      const entry = steps[key]
      if (!entry) continue
      if (entry.used.length > 4) {
        entry.used = entry.used.slice(Math.ceil(entry.used.length / 2))
        trimmed = true
      } else if (entry.saved.length > 4) {
        entry.saved = entry.saved.slice(Math.ceil(entry.saved.length / 2))
        trimmed = true
      } else if (entry.used.length > 1) {
        entry.used = entry.used.slice(1)
        trimmed = true
      } else if (entry.saved.length > 1) {
        entry.saved = entry.saved.slice(1)
        trimmed = true
      }
      if (Buffer.byteLength(build(), "utf8") <= maxBytes) break
    }
    if (!trimmed) {
      // Last resort: drop oldest stage keys (beyond newest 12) or trim last attempt ids.
      if (stageKeys.length > 12) {
        const dropKey = stageKeys[0]
        if (dropKey !== undefined) delete steps[dropKey]
      } else if (attempts && attempts.length > 0) {
        const last = attempts[attempts.length - 1]
        if (last && (last.used.length > 0 || last.saved.length > 0)) {
          last.used = last.used.slice(-2)
          last.saved = last.saved.slice(-2)
        } else {
          attempts = []
        }
      } else {
        break
      }
    }
    json = build()
  }

  return { json, spilledAttempts }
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

async function persistBoundedActivity(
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

/**
 * Counts lessons a task read or saved, and keeps their `ids` under the task's current step (or
 * explicit factory `stageId`). Guaranteed `<= 32,768` bytes before every write.
 */
export async function recordMemoryActivity(
  ctx: Ctx,
  task: Pick<Task, "repoId" | "slug" | "stage"> & { runtimeDir?: string },
  kind: "reads" | "saves",
  count: number,
  ids: readonly string[] = [],
  options: { stageId?: string } = {},
): Promise<void> {
  if (!Number.isSafeInteger(count) || count < 1) return
  const path = memoryActivityPath(ctx, task.repoId, task.slug)
  const stageKey = options.stageId ?? task.stage
  await ctx.fs.withLock(`${path}.lock`, async () => {
    const current = await readMemoryActivity(ctx, task.repoId, task.slug)
    const next: MemoryTaskActivity = {
      ...withStepIds(current, stageKey, kind === "reads" ? "used" : "saved", ids),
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
