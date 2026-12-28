import { lstat } from "node:fs/promises"
import { join } from "node:path"
import {
  ARTIFACT_NAME,
  type KeepResult,
  PROJECT_ARTIFACTS,
  TASK_ARTIFACTS,
} from "../core/artifact/format.ts"
import { keepArtifact } from "../core/artifact/lasting-write.ts"
import { keepFromTask } from "../core/stop/keep-page.ts"
import { isArchived } from "../core/task/archive.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, ok, type Result } from "../ctx.ts"
import { locate, type Project } from "./api.ts"
import { badLibraryArg, rootsOf } from "./artifact-library-tasks.ts"
import { findProject, projectHomes } from "./artifacts.ts"

export { draftOnOfTask, foldPreviewOfTask, foldTaskDraft } from "./artifact-library-draft-ops.ts"
export { manageLasting } from "./artifact-library-manage.ts"

type KeepBody = Record<string, unknown>

type ParsedKeepInput = {
  name: string
  title: string
  purpose: string
  where: "repository" | "mac"
  pages?: string[]
  claudeDesign?: string
  source: Record<string, unknown>
}

const KEEP_CHECKS: Array<[check: (body: KeepBody) => boolean, message: string]> = [
  [(b) => typeof b.name !== "string" || typeof b.title !== "string", "name and title are needed"],
  [(b) => b.where !== "repository" && b.where !== "mac", 'where is "repository" or "mac"'],
  [
    (b) => b.claudeDesign !== undefined && typeof b.claudeDesign !== "string",
    "claudeDesign must be a link",
  ],
  [
    (b) =>
      b.pages !== undefined &&
      (!Array.isArray(b.pages) || b.pages.some((p) => typeof p !== "string")),
    "pages must be a list of page names",
  ],
  [
    (b) => typeof b.from !== "object" || b.from === null || Array.isArray(b.from),
    "from names the draft or personal artifact to keep",
  ],
]

function parseKeepInput(body: KeepBody): Result<ParsedKeepInput> {
  const failed = KEEP_CHECKS.find(([check]) => check(body))
  if (failed !== undefined) return badLibraryArg(failed[1])
  return ok({
    name: body.name as string,
    title: body.title as string,
    purpose: typeof body.purpose === "string" ? body.purpose : "",
    where: body.where as "repository" | "mac",
    ...(body.pages !== undefined ? { pages: body.pages as string[] } : {}),
    ...(typeof body.claudeDesign === "string" && body.claudeDesign !== ""
      ? { claudeDesign: body.claudeDesign }
      : {}),
    source: body.from as Record<string, unknown>,
  })
}

/** Where the artifact lies; a task's own is named by its file too, because it can be a stop's page. */
type KeepSource = { root: string; path: string } & (
  | { task: Task; file: string }
  | { task?: undefined }
)

async function resolveKeepTaskSource(
  ctx: Ctx,
  project: Project,
  taskId: string,
  draft: string,
): Promise<Result<KeepSource>> {
  const found = await locate(ctx, taskId)
  if (!found.ok) return found
  if (await isArchived(ctx, found.data.task))
    return badLibraryArg("Restore this task before keeping its artifacts")
  if (!ARTIFACT_NAME.test(draft)) return badLibraryArg(`"${draft}" is not an artifact name`)
  const destination = (await rootsOf(ctx, project))[0]
  if (destination === undefined)
    return badLibraryArg("The destination project's checkout is not on disk")
  const root = project.id === found.data.project.id ? found.data.task.repoRoot : destination
  const folder = join(found.data.task.dir, TASK_ARTIFACTS, draft)
  const path = (await lstat(folder).catch(() => null)) !== null ? folder : `${folder}.html`
  return ok({ root, path, task: found.data.task, file: `${TASK_ARTIFACTS}/${draft}.html` })
}

async function resolveKeepSource(
  ctx: Ctx,
  project: Project,
  source: Record<string, unknown>,
): Promise<Result<KeepSource>> {
  if (typeof source.task === "string" && typeof source.draft === "string")
    return resolveKeepTaskSource(ctx, project, source.task, source.draft)
  if (typeof source.personal === "string") {
    if (!ARTIFACT_NAME.test(source.personal))
      return badLibraryArg(`"${source.personal}" is not an artifact name`)
    const home = (await projectHomes(ctx, project))[0] as { root: string } | undefined
    if (home === undefined) return badLibraryArg("The project's checkout is not on disk")
    const folder = join(home.root, PROJECT_ARTIFACTS, source.personal)
    const path = (await lstat(folder).catch(() => null)) !== null ? folder : `${folder}.html`
    return ok({ root: home.root, path })
  }
  return badLibraryArg("from needs a task and draft, or a personal artifact")
}

/** Keep a task's draft or a personal artifact as a lasting artifact (`POST /api/projects/<id>/artifacts/keep`). */
export async function keepLasting(
  ctx: Ctx,
  projectId: string,
  body: KeepBody,
): Promise<Result<KeepResult>> {
  const project = await findProject(ctx, projectId)
  if (!project.ok) return project
  const parsed = parseKeepInput(body)
  if (!parsed.ok) return parsed
  const resolved = await resolveKeepSource(ctx, project.data, parsed.data.source)
  if (!resolved.ok) return resolved
  const { name, title, purpose, where, pages, claudeDesign } = parsed.data
  const input = {
    name,
    title,
    purpose,
    where,
    ...(pages !== undefined ? { pages } : {}),
    ...(claudeDesign !== undefined ? { claudeDesign } : {}),
  }
  const from = resolved.data
  return from.task === undefined
    ? keepArtifact(ctx, from.root, from.path, input)
    : keepFromTask(ctx, from.task, from.root, { file: from.file, from: from.path }, input)
}
