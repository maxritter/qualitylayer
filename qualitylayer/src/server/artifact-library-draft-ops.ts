import { join } from "node:path"
import {
  type DraftOn,
  type FoldPreview,
  type FoldResult,
  LASTING_ARTIFACTS,
} from "../core/artifact/format.ts"
import { adoptDraft } from "../core/artifact/lasting-adopt.ts"
import { foldArtifact, foldPreview } from "../core/artifact/lasting-fold.ts"
import { draftOnArtifact, type WriteTask } from "../core/artifact/lasting-write.ts"
import { carryReceived } from "../core/share/received.ts"
import { isArchived } from "../core/task/archive.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, ok, type Result } from "../ctx.ts"
import { locate } from "./api.ts"
import { othersDrafting } from "./artifact-library-drafts.ts"
import { badLibraryArg, rootsOf } from "./artifact-library-tasks.ts"
import { findProject } from "./artifacts.ts"

const writeTask = (task: Task): WriteTask => ({
  slug: task.slug,
  title: task.title,
  dir: task.dir,
  repoRoot: task.repoRoot,
  repoId: task.repoId,
  runtimeDir: task.runtimeDir,
})

/** `GET /api/tasks/<id>/artifacts/fold?draft=<name>`: what folding the draft in would write and what is in the way. */
export async function foldPreviewOfTask(
  ctx: Ctx,
  id: string,
  draft: string,
): Promise<Result<{ preview: FoldPreview }>> {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const preview = await foldPreview(
    writeTask(found.data.task),
    draft,
    othersDrafting(ctx, found.data.project, found.data.task.slug),
  )
  return preview.ok ? ok({ preview: preview.data }) : preview
}

function parseFoldBody(
  body: Record<string, unknown>,
): Result<{ draft: string; pages: string[]; force?: true }> {
  if (typeof body.draft !== "string") return badLibraryArg("name the draft to fold in")
  if (!Array.isArray(body.pages) || body.pages.some((p) => typeof p !== "string"))
    return badLibraryArg("pages is the list of pages to fold in")
  if (body.force !== undefined && typeof body.force !== "boolean")
    return badLibraryArg("force is true or false")
  return ok({
    draft: body.draft,
    pages: body.pages as string[],
    ...(body.force === true ? { force: true } : {}),
  })
}

/** `POST /api/tasks/<id>/artifacts/fold`: `{ draft, pages, force? }`. */
export async function foldTaskDraft(
  ctx: Ctx,
  id: string,
  body: Record<string, unknown>,
): Promise<Result<FoldResult>> {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { project, task } = found.data
  if ((await isArchived(ctx, task)) || ["shipped", "abandoned"].includes(task.stage))
    return badLibraryArg("This task is closed; its artifacts are read-only")
  const parsed = parseFoldBody(body)
  if (!parsed.ok) return parsed
  return foldArtifact(ctx, writeTask(task), parsed.data, othersDrafting(ctx, project, task.slug))
}

type DraftOnFields = {
  artifact: string
  page?: string
  as?: string
  project?: string
  draft?: string
}

const OPTIONAL_DRAFT_FIELDS: Array<[keyof Omit<DraftOnFields, "artifact">, string]> = [
  ["page", "page is a page's name"],
  ["as", "as is the draft's name"],
  ["project", "project is the artifact owner's id"],
  ["draft", "draft is the name of the task's draft"],
]

function parseDraftOnFields(body: Record<string, unknown>): Result<DraftOnFields> {
  if (typeof body.artifact !== "string")
    return badLibraryArg("name the lasting artifact to draft on")
  const fields: DraftOnFields = { artifact: body.artifact }
  for (const [key, message] of OPTIONAL_DRAFT_FIELDS) {
    const value = body[key]
    if (value !== undefined && typeof value !== "string") return badLibraryArg(message)
    if (value !== undefined) fields[key] = value
  }
  return ok(fields)
}

async function resolveDraftSource(
  ctx: Ctx,
  task: Task,
  project: string | undefined,
): Promise<Result<{ root: string; project: string } | undefined>> {
  if (project === undefined || project === task.repoId) return ok(undefined)
  const owner = await findProject(ctx, project)
  if (!owner.ok) return owner
  const root = (await rootsOf(ctx, owner.data))[0]
  if (root === undefined) return badLibraryArg("The artifact owner's checkout is not on disk")
  return ok({ root, project: owner.data.id })
}

async function runDraftOnTask(
  task: Task,
  fields: DraftOnFields,
  source: { root: string; project: string } | undefined,
): Promise<Result<{ draft: string; file: string; draftOn: DraftOn; copied: string[] }>> {
  const { artifact, page, as, draft } = fields
  if (draft !== undefined) {
    if (as !== undefined) return badLibraryArg("a draft that exists keeps its name: leave out as")
    if (source !== undefined) {
      return badLibraryArg(
        "To update an artifact from another project, copy it into this project first. Saving a separate copy leaves the draft's existing base unchanged.",
      )
    }
    return adoptDraft(writeTask(task), { draft, artifact, ...(page !== undefined ? { page } : {}) })
  }
  return draftOnArtifact(
    writeTask(task),
    { artifact, ...(page !== undefined ? { page } : {}), ...(as !== undefined ? { as } : {}) },
    source,
  )
}

/**
 * `POST /api/tasks/<id>/artifacts/draft-on`: `{ artifact, page?, as? }`. A copy of one of the task's
 * project's lasting artifacts (or of one page and what it uses) in the task's `artifacts/` folder, which
 * remembers what it was copied from. With `draft` instead of `as`: nothing is copied; the task's
 * draft of that name is recorded as a draft on the artifact (Add as a page, and a draft just kept).
 */
export async function draftOnOfTask(
  ctx: Ctx,
  id: string,
  body: Record<string, unknown>,
): Promise<Result<{ draft: string; file: string; draftOn: DraftOn; copied: string[] }>> {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { task } = found.data
  if ((await isArchived(ctx, task)) || ["shipped", "abandoned"].includes(task.stage))
    return badLibraryArg("This task is closed; its artifacts are read-only")
  const parsed = parseDraftOnFields(body)
  if (!parsed.ok) return parsed
  const source = await resolveDraftSource(ctx, task, parsed.data.project)
  if (!source.ok) return source
  const made = await runDraftOnTask(task, parsed.data, source.data)
  if (made.ok) {
    const root = source.data?.root ?? task.repoRoot
    const from = join(root, LASTING_ARTIFACTS, parsed.data.artifact)
    await carryReceived(ctx, from, join(task.dir, made.data.file))
  }
  return made
}
