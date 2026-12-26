// Search, read, pin, confirm, retire and restore actions for `qualitylayer memory`.

import {
  assertMemoryMaintainAllowed,
  assertMemoryReadAllowed,
  enforceMemorySearchPolicy,
  readTaskMemoryPolicy,
} from "../../core/factory-runtime/memory-policy.ts"
import { noteUse } from "../../core/memory/usage.ts"
import { activityPlace, recordKept, recordMemoryActivity } from "../../core/memory-activity.ts"
import { inPersonReview } from "../../core/review/in-review.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { PERSONAL_PROJECT } from "../../memory-contracts.ts"
import type { memoryService } from "../../memory-runtime.ts"
import { type MemorySearchScope, REVIEWERS_READ_ONLY, searchLessons } from "../../memory-tools.ts"
import { memorySearchPreviews } from "../../task-memory.ts"
import { MEMORY_USAGE, type ParsedMemoryArgs } from "./memory-parse.ts"
import { requireTask } from "./shared.ts"

export type MemoryService = ReturnType<typeof memoryService>

/** The task's record of a search: the lessons found. */
async function recordSearchReads(
  ctx: Ctx,
  task: Task,
  lessons: readonly { id: string }[],
  stageId: string | undefined,
): Promise<void> {
  await recordMemoryActivity(
    ctx,
    activityPlace(task, stageId),
    "reads",
    lessons.length,
    lessons.map(({ id }) => id),
  )
}

export async function runSearchOrContext(
  ctx: Ctx,
  service: MemoryService,
  project: string,
  parsed: ParsedMemoryArgs,
): Promise<Result<unknown>> {
  const { action, rest, flags } = parsed
  const words = rest.join(" ").trim() || flags.query
  if (!words || words.length > 500) throw new Error("Give a memory query of 1–500 characters.")
  // `search` looks in this repository and among the lessons about the person; `context` in the repository.
  const scope = flags.scope ?? "all"
  if (action === "search" && !["all", "repo", "you"].includes(scope))
    throw new Error("Use --scope all, repo or you.")
  if (action === "context" && flags.scope !== undefined) throw new Error(MEMORY_USAGE)
  const task = await requireTask(ctx)
  const activePolicy = task.ok ? await readTaskMemoryPolicy(ctx, task.data.runtimeDir) : null
  const requestedScope: MemorySearchScope =
    action === "context" ? "repo" : (scope as MemorySearchScope)
  const effectiveScope = enforceMemorySearchPolicy(activePolicy?.policy ?? null, requestedScope)
  const found =
    action === "search"
      ? await searchLessons(service, project, words, 8, effectiveScope)
      : await service.search(project, words)
  await noteUse(
    service,
    found.lessons.map(({ id }) => id),
  )
  if (task.ok) await recordSearchReads(ctx, task.data, found.lessons, activePolicy?.stageId)
  return ok({
    memories: memorySearchPreviews(found.lessons),
    semantic: found.semantic,
    ...(found.issue ? { memory_issue: found.issue } : {}),
  })
}

async function readRecordAction(
  ctx: Ctx,
  service: MemoryService,
  record: Awaited<ReturnType<MemoryService["read"]>>,
  around: number | undefined,
): Promise<Result<unknown>> {
  const task = await requireTask(ctx)
  const activePolicy = task.ok ? await readTaskMemoryPolicy(ctx, task.data.runtimeDir) : null
  assertMemoryReadAllowed(activePolicy?.policy ?? null, record.project)
  await noteUse(service, [record.id])
  if (task.ok) {
    await recordMemoryActivity(ctx, activityPlace(task.data, activePolicy?.stageId), "reads", 1, [
      record.id,
    ])
  }
  if (around === undefined) return ok(record)
  const neighbours = await service.neighbours(record.id, around)
  return ok({ ...record, neighbours: neighbours.map(({ id, title }) => ({ id, title })) })
}

async function keepRecordAction(
  ctx: Ctx,
  service: MemoryService,
  project: string,
  record: Awaited<ReturnType<MemoryService["read"]>>,
  parsed: ParsedMemoryArgs,
): Promise<Result<unknown>> {
  const { action, flags } = parsed
  // The CLI is an agent's way to keep lessons; a person retires in the App.
  if (action !== "restore" && ctx.env.get("QUALITYLAYER_REVIEW_READ_ONLY") === "1")
    throw new Error(REVIEWERS_READ_ONLY)
  const task = await requireTask(ctx)
  const activePolicy = task.ok ? await readTaskMemoryPolicy(ctx, task.data.runtimeDir) : null
  assertMemoryMaintainAllowed(activePolicy?.policy ?? null, record.project)
  const retireDetails =
    action === "retire"
      ? {
          reason: flags.reason ?? "",
          by: (task.ok && (await inPersonReview(ctx, task.data)) ? "review" : "agent") as
            | "review"
            | "agent",
        }
      : undefined
  const kept =
    action === "confirm"
      ? await service.confirm(record.id, flags.reason)
      : await service.retire(record.id, action === "restore", retireDetails)
  if (task.ok && action !== "restore")
    await recordKept(ctx, task.data, action === "confirm" ? "confirmed" : "retired", record.id, {
      canMaintain: activePolicy?.policy.canMaintain === true,
      stageId: activePolicy?.stageId,
    })
  // A retirement or restore reaches the shared file and LESSONS.md in the same command.
  // Nothing about the person is shared, so there is no exchange to run.
  if (action === "confirm" || record.project === PERSONAL_PROJECT) return ok(kept)
  return ok({ ...kept, exchange: await service.exchange(project) })
}

export async function runRecordAction(
  ctx: Ctx,
  service: MemoryService,
  project: string,
  parsed: ParsedMemoryArgs,
): Promise<Result<unknown>> {
  const { action, rest, flags } = parsed
  if (rest.length !== 1) throw new Error(MEMORY_USAGE)
  const around = flags.around === undefined ? undefined : Number(flags.around)
  if (around !== undefined && (!Number.isInteger(around) || around < 1 || around > 3))
    throw new Error("Choose 1 to 3 neighbours with --around.")
  const record = await service.read(rest[0] as string)
  if (record.project !== project && record.project !== PERSONAL_PROJECT)
    throw new Error("This memory belongs to another project.")
  if (action === "read") return readRecordAction(ctx, service, record, around)
  if (action === "pin" || action === "unpin")
    return ok(await service.pin(record.id, action === "pin"))
  return keepRecordAction(ctx, service, project, record, parsed)
}
