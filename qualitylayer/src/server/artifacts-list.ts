import { join } from "node:path"
import type { Artifact } from "../core/artifact/format.ts"
import { reviewHolder } from "../core/artifact/review-holder.ts"
import {
  type ArtifactFile,
  type ArtifactHome,
  commentsHolder,
  listArtifacts,
} from "../core/artifact/store.ts"
import { folderDoc } from "../core/docs/names.ts"
import { type Comment, isArtifactDoc, readComments } from "../core/gate/comments.ts"
import { taskDir } from "../core/paths.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { listProjects, locate, type Project } from "./api.ts"
import { packFolderPage } from "./artifact-pack.ts"
import type { Thumbs } from "./thumbs.ts"

export const taskHome = (task: Task): ArtifactHome => ({
  scope: "task",
  root: task.repoRoot,
  dir: task.dir,
  runtimeDir: task.runtimeDir,
  provenance: { task: { id: `${task.repoId}~${task.slug}`, title: task.title } },
})

/** A task is shared by its checkouts; its agent may draw in a different one than the App selected. */
export async function taskHomes(ctx: Ctx, project: Project, task: Task): Promise<ArtifactHome[]> {
  const homes = [taskHome(task)]
  for (const root of project.paths) {
    const dir = taskDir(root, task.slug)
    if (dir !== task.dir && (await ctx.fs.exists(dir)))
      homes.push({ scope: "task", dir, runtimeDir: task.runtimeDir })
  }
  return homes
}

/** A project's checkouts that are on disk, each a home of the project's artifacts. */
export async function projectHomes(ctx: Ctx, project: Project): Promise<ArtifactHome[]> {
  const homes: ArtifactHome[] = []
  for (const root of project.paths)
    if (await ctx.fs.exists(root)) homes.push({ scope: "project", root, repoId: project.id })
  return homes
}

export async function findProject(ctx: Ctx, id: string): Promise<Result<Project>> {
  const project = (await listProjects(ctx)).find((p) => p.id === id)
  return project !== undefined
    ? ok(project)
    : err({ code: "no_task", message: `unknown project "${id}"` })
}

/**
 * An artifact's picture lookup. A folder artifact is drawn per page, from the page as packed, and its key
 * follows the folder's newest change and total size: the page depends on every file of it.
 */
export const thumbOf = (thumbs: Thumbs | undefined, repoId: string) =>
  thumbs === undefined
    ? undefined
    : (entry: ArtifactFile, updated: number, size: number, page?: string) => {
        const folder = entry.folder
        if (folder === undefined || page === undefined)
          return thumbs.lookup(repoId, entry.path, updated, size)
        return thumbs.lookup(repoId, join(folder.dir, page), updated, size, async () => {
          const packed = await packFolderPage(folder.dir, page)
          return packed.ok ? packed.data.html : null
        })
      }

function mergeNewest(seen: Map<string, Artifact>, list: Artifact[]): void {
  for (const artifact of list) {
    const before = seen.get(artifact.file)
    if (before === undefined || before.updated < artifact.updated) seen.set(artifact.file, artifact)
  }
}

/** A project's artifacts across its checkouts, newest first; one name shows once, its newest. */
export async function projectList(
  ctx: Ctx,
  project: Project,
  thumbs?: Thumbs,
): Promise<{ artifacts: Artifact[]; comments: Comment[] }> {
  const homes = await projectHomes(ctx, project)
  const [first] = homes
  const comments = first ? await readComments(ctx, commentsHolder(ctx, first)) : []
  const reviews = first ? await readComments(ctx, await reviewHolder(ctx, first)) : []
  const open = reviews.filter((row) => row.artifactReviewTrash === undefined)
  const seen = new Map<string, Artifact>()
  const thumb = thumbOf(thumbs, project.id)
  for (const home of homes) {
    const list = await listArtifacts(ctx, home, {
      comments: [...comments, ...open],
      ...(thumb !== undefined ? { thumb } : {}),
    })
    mergeNewest(seen, list)
  }
  return {
    artifacts: [...seen.values()].sort((a, b) => b.updated - a.updated),
    comments: comments.filter((c) => isArtifactDoc(c.doc)),
  }
}

export type TaskArtifacts = {
  task: Artifact[]
  /** The project's id and name, for Home's picker and the project's artifacts' own addresses. */
  projectId: string
  projectName: string
}

/** The Files rail of a task lists only artifacts belonging to that task. */
export async function taskArtifacts(
  ctx: Ctx,
  id: string,
  thumbs?: Thumbs,
): Promise<Result<TaskArtifacts>> {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { project, task } = found.data
  const planFile = join(task.dir, folderDoc("plan"))
  const plan = (await ctx.fs.exists(planFile)) ? await ctx.fs.readFile(planFile) : ""
  const thumb = thumbOf(thumbs, task.repoId)
  const comments = await readComments(ctx, task)
  const own = new Map<string, Artifact>()
  for (const home of await taskHomes(ctx, project, task)) {
    const list = await listArtifacts(ctx, home, {
      comments,
      plan,
      ...(thumb !== undefined ? { thumb } : {}),
    })
    mergeNewest(own, list)
  }
  return ok({
    task: [...own.values()].sort((a, b) => b.updated - a.updated),
    projectId: project.id,
    projectName: project.name,
  })
}

/** Home's Artifacts tab: the project's artifacts and the comments on them. */
export async function projectArtifacts(
  ctx: Ctx,
  id: string,
  thumbs?: Thumbs,
): Promise<Result<{ artifacts: Artifact[]; comments: Comment[] }>> {
  const project = await findProject(ctx, id)
  if (!project.ok) return project
  return ok(await projectList(ctx, project.data, thumbs))
}
