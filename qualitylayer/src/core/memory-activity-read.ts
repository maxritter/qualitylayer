// Reading a task's memory activity back from its record, keeping only what it may hold.

import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import type { FactoryMemoryAttemptRecord } from "../factory-contracts.ts"
import type { MemoryTaskActivity } from "../memory-contracts.ts"
import { MEMORY_ACTIVITY_MAX_BYTES } from "./home-caps.ts"
import { segment } from "./memory/validation.ts"
import {
  emptySteps,
  idList,
  isValidStepKey,
  KEPT_LISTS,
  MEMORY_KEPT_IDS_MAX,
  readSteps,
} from "./memory-activity-steps.ts"
import { projectRuntimeDir } from "./paths.ts"

export function memoryActivityPath(ctx: Ctx, project: string, task: string): string {
  const safe = /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/
  if (!safe.test(project) || !safe.test(task) || project.includes("..") || task.includes(".."))
    throw new Error("Invalid task memory scope.")
  return join(projectRuntimeDir(ctx, project), "tasks", task, "memory-activity.json")
}

type KeptLessons = NonNullable<FactoryMemoryAttemptRecord["kept"]>

type KeptLesson = { id: string; replacedBy?: string; reason?: string }

const isKeptLesson = (entry: unknown): entry is KeptLesson => {
  const id = (entry as Partial<KeptLesson> | null | undefined)?.id
  return typeof id === "string" && segment(id)
}

function readKept(value: FactoryMemoryAttemptRecord["kept"]): KeptLessons | undefined {
  if (!value || typeof value !== "object") return undefined
  const kept: { -readonly [K in keyof KeptLessons]: KeptLessons[K] } = Object.create(null)
  for (const list of KEPT_LISTS) {
    const entries = value[list]
    if (Array.isArray(entries) && entries.length > 0)
      kept[list] = entries.filter(isKeptLesson).slice(-MEMORY_KEPT_IDS_MAX)
  }
  return Object.keys(kept).length > 0 ? kept : undefined
}

function readAttempt(raw: unknown): FactoryMemoryAttemptRecord | null {
  if (!raw || typeof raw !== "object") return null
  const item = raw as Partial<FactoryMemoryAttemptRecord>
  const { attemptId, runId, stageId } = item
  if (typeof attemptId !== "string" || typeof runId !== "string") return null
  if (typeof stageId !== "string" || !isValidStepKey(stageId)) return null
  const kept = readKept(item.kept)
  return {
    attemptId,
    runId,
    stageId,
    stageLabel: typeof item.stageLabel === "string" ? item.stageLabel : stageId,
    round: typeof item.round === "number" && Number.isSafeInteger(item.round) ? item.round : 1,
    canMaintain: item.canMaintain === true,
    recordedAt: typeof item.recordedAt === "number" ? item.recordedAt : 0,
    used: idList(item.used),
    saved: idList(item.saved),
    ...(kept !== undefined ? { kept } : {}),
  }
}

function readAttempts(value: unknown): FactoryMemoryAttemptRecord[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.map(readAttempt).filter((attempt) => attempt !== null)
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
