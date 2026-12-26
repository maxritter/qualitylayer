import {
  assertMemoryMaintainAllowed,
  assertMemorySaveAllowed,
  readTaskMemoryPolicy,
} from "./core/factory-runtime/memory-policy.ts"
import { MEMORY_KINDS } from "./core/memory/validation.ts"
import { activityPlace, recordKept, recordMemoryActivity } from "./core/memory-activity.ts"
import { inPersonReview } from "./core/review/in-review.ts"
import { ok, type Result } from "./ctx.ts"
import { type MemoryKind, type MemoryRecord, PERSONAL_PROJECT } from "./memory-contracts.ts"
import { withRestsOn } from "./memory-tools.ts"
import { requireText, type ToolContext } from "./memory-tools-read.ts"
import { historicalMemories } from "./task-memory.ts"

export const ABOUT = ["repo", "you"] as const
export const RESTS_ON_MAX = 200
export const REASON_MAX = 300
export const KEEP_ACTIONS = ["confirm", "retire", "restore"] as const
const SIMILAR_MAX = 3
const kinds = [...MEMORY_KINDS]

type KeepAction = (typeof KEEP_ACTIONS)[number]

function parseKeepInput(given: Record<string, unknown>): {
  id: string
  action: KeepAction
  reason: string | undefined
} {
  const id = requireText(given.id, "id", 128)
  const action = given.action
  if (typeof action !== "string" || !(KEEP_ACTIONS as readonly string[]).includes(action))
    throw new Error(`action must be one of: ${KEEP_ACTIONS.join(", ")}.`)
  const reason =
    given.reason === undefined ? undefined : requireText(given.reason, "reason", REASON_MAX)
  if (action === "retire" && reason === undefined)
    throw new Error("Give the reason this lesson no longer holds.")
  return { id, action: action as KeepAction, reason }
}

async function actorRole(toolCtx: ToolContext): Promise<"review" | "agent"> {
  return toolCtx.task && (await inPersonReview(toolCtx.ctx, toolCtx.task)) ? "review" : "agent"
}

export async function handleKeepTool(
  toolCtx: ToolContext,
  given: Record<string, unknown>,
): Promise<Result<unknown>> {
  const { id, action, reason } = parseKeepInput(given)
  const lesson = await toolCtx.service.read(id)
  if (lesson.project !== toolCtx.project && lesson.project !== PERSONAL_PROJECT)
    throw new Error("This memory belongs to another project.")
  const activePolicy = toolCtx.task
    ? await readTaskMemoryPolicy(toolCtx.ctx, toolCtx.task.runtimeDir)
    : null
  assertMemoryMaintainAllowed(activePolicy?.policy ?? null, lesson.project)
  const retireMeta =
    action === "retire" ? { reason: reason as string, by: await actorRole(toolCtx) } : undefined
  const kept =
    action === "confirm"
      ? await toolCtx.service.confirm(id, reason)
      : await toolCtx.service.retire(id, action === "restore", retireMeta)
  if (toolCtx.task && action !== "restore")
    await recordKept(
      toolCtx.ctx,
      toolCtx.task,
      action === "confirm" ? "confirmed" : "retired",
      id,
      {
        canMaintain: activePolicy?.policy.canMaintain === true,
        stageId: activePolicy?.stageId,
      },
    )
  // A retirement or restore updates the opted-in project's export; it never imports.
  const skipExchange = action === "confirm" || lesson.project === PERSONAL_PROJECT
  const exchanged = skipExchange
    ? null
    : await toolCtx.service.exchange(toolCtx.project).catch((cause: unknown) => ({
        issues: [cause instanceof Error ? cause.message : "Could not write shared lessons"],
      }))
  return ok({
    id,
    action,
    state: kept.state,
    ...(exchanged?.issues.length
      ? { memory_issue: `${exchanged.issues[0]} Run memory export to retry.` }
      : {}),
  })
}

function parseSaveInput(given: Record<string, unknown>) {
  if (given.rests_on !== undefined) requireText(given.rests_on, "rests_on", RESTS_ON_MAX)
  const files = given.files
  if (
    files !== undefined &&
    (!Array.isArray(files) || files.some((file) => typeof file !== "string"))
  )
    throw new Error("files must be a list of repository-relative paths.")
  const kind = given.kind
  if (kind !== undefined && (typeof kind !== "string" || !MEMORY_KINDS.has(kind)))
    throw new Error(`Unknown memory kind. Use one of: ${kinds.join(", ")}.`)
  const content = requireText(given.content, "content", 24000)
  const about = given.about ?? "repo"
  if (typeof about !== "string" || !(ABOUT as readonly string[]).includes(about))
    throw new Error(`about must be one of: ${ABOUT.join(", ")}.`)
  const personal = about === "you"
  if (personal && files?.length) throw new Error("A lesson about the person takes no files.")
  const title = requireText(given.title, "title", 200)
  return {
    title,
    content: withRestsOn(content, given.rests_on as string | undefined),
    kind: kind as MemoryKind | undefined,
    files: files as string[] | undefined,
    personal,
    id: given.id === undefined ? undefined : requireText(given.id, "id", 128),
    revision: given.revision as number | undefined,
    replaces:
      given.replaces === undefined ? undefined : requireText(given.replaces, "replaces", 128),
  }
}

async function loadSimilarFields(
  toolCtx: ToolContext,
  record: MemoryRecord,
  title: string,
  replaces: string | undefined,
) {
  if (replaces !== undefined) return {}
  // The lesson that was found similar while saving: only when the agent did not name one to replace.
  const found = await toolCtx.service
    .search(record.project, title, SIMILAR_MAX + 1)
    .catch(() => null)
  const similar = found?.lessons.filter((lesson) => lesson.id !== record.id).slice(0, SIMILAR_MAX)
  if (!similar?.length) return {}
  return { similar: similar.map(({ id }) => ({ id })), untrusted: historicalMemories(similar) }
}

function repoSharingLabel(record: MemoryRecord, sharing: boolean): string {
  if (record.visibility !== "project") return "this computer only"
  return sharing ? "with your next commit" : "off in this repository"
}

export async function handleSaveTool(
  toolCtx: ToolContext,
  given: Record<string, unknown>,
): Promise<Result<unknown>> {
  const input = parseSaveInput(given)
  const activePolicy = toolCtx.task
    ? await readTaskMemoryPolicy(toolCtx.ctx, toolCtx.task.runtimeDir)
    : null
  assertMemorySaveAllowed(activePolicy?.policy ?? null, input.personal)
  const retiredBy = input.replaces === undefined ? undefined : await actorRole(toolCtx)
  const record = await toolCtx.service.store({
    project: input.personal ? PERSONAL_PROJECT : toolCtx.project,
    ...(input.id === undefined ? {} : { id: input.id }),
    ...(input.revision === undefined ? {} : { expectedRevision: input.revision }),
    title: input.title,
    content: input.content,
    ...(input.kind === undefined ? {} : { kind: input.kind }),
    ...(input.files === undefined ? {} : { files: input.files }),
    ...(input.replaces === undefined ? {} : { replaces: input.replaces, retiredBy }),
    ...(toolCtx.task && !input.personal ? { task: toolCtx.task.slug } : {}),
  })
  if (toolCtx.task)
    await recordMemoryActivity(
      toolCtx.ctx,
      activityPlace(toolCtx.task, activePolicy?.stageId),
      "saves",
      1,
      [record.id],
    )
  // A correction that keeps its title updates the same lesson: it is a revision all the same.
  if (toolCtx.task && input.replaces !== undefined)
    await recordKept(toolCtx.ctx, toolCtx.task, "revised", input.replaces, {
      canMaintain: activePolicy?.policy.canMaintain === true,
      stageId: activePolicy?.stageId,
    })
  const similarFields = await loadSimilarFields(toolCtx, record, input.title, input.replaces)
  if (input.personal)
    return ok({
      id: record.id,
      revision: record.revision,
      scope: "you",
      sharing: "never (about you)",
      ...similarFields,
    })
  // Local saves stand even if the opted-in project export cannot finish now.
  await toolCtx.service.exchange(toolCtx.project).catch(() => {})
  // Export eligibility and this project's local consent decide whether the lesson can leave here.
  const sharing = await toolCtx.service.sharingEnabled(toolCtx.project)
  return ok({
    id: record.id,
    revision: record.revision,
    scope: "repo",
    sharing: repoSharingLabel(record, sharing),
    ...similarFields,
  })
}
