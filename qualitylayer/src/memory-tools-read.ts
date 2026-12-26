import {
  assertMemoryReadAllowed,
  enforceMemorySearchPolicy,
  readTaskMemoryPolicy,
} from "./core/factory-runtime/memory-policy.ts"
import { noteUse } from "./core/memory/usage.ts"
import { activityPlace, recordMemoryActivity } from "./core/memory-activity.ts"
import type { Task } from "./core/task/store.ts"
import { type Ctx, ok, type Result } from "./ctx.ts"
import { type MemoryPreview, PERSONAL_PROJECT } from "./memory-contracts.ts"
import type { memoryService } from "./memory-runtime.ts"
import { type MemorySearchScope, scopeOf, searchLessons } from "./memory-tools.ts"
import { historicalMemories, untrustedMemoryBlock } from "./task-memory.ts"

export type MemoryToolService = ReturnType<typeof memoryService>

export type ToolContext = {
  ctx: Ctx
  service: MemoryToolService
  project: string
  task: Task | null
}

const SEARCH_LIMIT_DEFAULT = 5
export const SEARCH_LIMIT_MAX = 8
export const QUERY_MAX = 500
export const SCOPES = ["all", "repo", "you"] as const

export function requireText(value: unknown, label: string, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw new Error(`${label} must be text of 1 to ${max} characters.`)
  return value
}

export function optionalWhole(
  value: unknown,
  label: string,
  low: number,
  high: number,
): number | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "number" || !Number.isInteger(value) || value < low || value > high)
    throw new Error(`${label} must be a whole number from ${low} to ${high}.`)
  return value
}

const day = (at: number) => new Date(at).toISOString().slice(0, 10)

/** A teammate's name is shown outside the lesson block only when it reads as a plain name. */
const plainName = (author: string | undefined) =>
  author !== undefined && /^[\p{L}\p{N} .'_-]{1,80}$/u.test(author) ? author : undefined

/** What a search hit says about a lesson outside the data block: no title, no text. */
function hitFacts(lesson: MemoryPreview) {
  const checkedAt = lesson.checked?.at ?? lesson.evidence?.recordedAt
  const author = plainName(lesson.author)
  return {
    id: lesson.id,
    scope: scopeOf(lesson.project),
    source: lesson.source,
    pinned: !!lesson.pinned,
    ...(lesson.sources ? { sources: lesson.sources.state } : {}),
    ...(lesson.sources?.commits ? { changed_commits: lesson.sources.commits } : {}),
    saved: day(lesson.createdAt),
    ...(checkedAt === undefined ? {} : { checked: day(checkedAt) }),
    ...(author ? { author } : {}),
  }
}

export async function handleSearchTool(
  toolCtx: ToolContext,
  given: Record<string, unknown>,
): Promise<Result<unknown>> {
  const query = requireText(given.query, "query", QUERY_MAX)
  const limit = optionalWhole(given.limit, "limit", 1, SEARCH_LIMIT_MAX) ?? SEARCH_LIMIT_DEFAULT
  const scope = given.scope ?? "all"
  if (typeof scope !== "string" || !(SCOPES as readonly string[]).includes(scope))
    throw new Error(`scope must be one of: ${SCOPES.join(", ")}.`)
  const activePolicy = toolCtx.task
    ? await readTaskMemoryPolicy(toolCtx.ctx, toolCtx.task.runtimeDir)
    : null
  const effectiveScope = enforceMemorySearchPolicy(
    activePolicy?.policy ?? null,
    scope as MemorySearchScope,
  )
  const found = await searchLessons(toolCtx.service, toolCtx.project, query, limit, effectiveScope)
  await noteUse(
    toolCtx.service,
    found.lessons.map(({ id }) => id),
  )
  if (toolCtx.task) {
    await recordMemoryActivity(
      toolCtx.ctx,
      activityPlace(toolCtx.task, activePolicy?.stageId),
      "reads",
      found.lessons.length,
      found.lessons.map(({ id }) => id),
    )
  }
  return ok({
    lessons: found.lessons.map(hitFacts),
    semantic: found.semantic,
    ...(found.lessons.length === 0
      ? {
          message:
            "No lesson matches this query. Try a repository-relative path of a file you just read, or a code symbol from it.",
        }
      : {}),
    untrusted: found.lessons.length ? historicalMemories(found.lessons) : "",
    ...(found.issue ? { memory_issue: found.issue } : {}),
  })
}

function buildLessonMetadata(lesson: Awaited<ReturnType<MemoryToolService["read"]>>) {
  const author = plainName(lesson.author)
  return {
    id: lesson.id,
    revision: lesson.revision,
    scope: scopeOf(lesson.project),
    kind: lesson.kind,
    source: lesson.source,
    ...(author ? { author } : {}),
    ...(lesson.sourceId ? { source_id: lesson.sourceId } : {}),
    state: lesson.state,
    pinned: !!lesson.pinned,
    updatedAt: lesson.updatedAt,
    saved: day(lesson.createdAt),
    ...(lesson.sources ? { sources: lesson.sources.state } : {}),
    ...(lesson.sources?.commits ? { changed_by: lesson.sources.commits } : {}),
    ...(lesson.checked
      ? { checked: lesson.checked.commit, checked_on: day(lesson.checked.at) }
      : {}),
    ...(lesson.retired ? { retired_by: lesson.retired.by, retired_at: lesson.retired.at } : {}),
  }
}

export async function handleReadTool(
  toolCtx: ToolContext,
  given: Record<string, unknown>,
): Promise<Result<unknown>> {
  const id = requireText(given.id, "id", 128)
  const around = optionalWhole(given.around, "around", 0, 3) ?? 0
  const lesson = await toolCtx.service.read(id)
  if (lesson.project !== toolCtx.project && lesson.project !== PERSONAL_PROJECT)
    throw new Error("This memory belongs to another project.")
  const activePolicy = toolCtx.task
    ? await readTaskMemoryPolicy(toolCtx.ctx, toolCtx.task.runtimeDir)
    : null
  assertMemoryReadAllowed(activePolicy?.policy ?? null, lesson.project)
  await noteUse(toolCtx.service, [lesson.id])
  if (toolCtx.task) {
    await recordMemoryActivity(
      toolCtx.ctx,
      activityPlace(toolCtx.task, activePolicy?.stageId),
      "reads",
      1,
      [lesson.id],
    )
  }
  const neighbours = around ? await toolCtx.service.neighbours(lesson.id, around) : []
  return ok({
    lesson: buildLessonMetadata(lesson),
    neighbours: neighbours.map(({ id: neighbourId }) => ({ id: neighbourId })),
    untrusted: untrustedMemoryBlock({
      title: lesson.title,
      content: lesson.content,
      tags: lesson.tags,
      files: lesson.files,
      ...(lesson.sources?.latest ? { latest_change: lesson.sources.latest.subject } : {}),
      ...(lesson.sources?.reason ? { sources_reason: lesson.sources.reason } : {}),
      ...(lesson.retired?.reason ? { retired_reason: lesson.retired.reason } : {}),
      neighbours: neighbours.map(({ id: neighbourId, title }) => ({ id: neighbourId, title })),
    }),
  })
}
