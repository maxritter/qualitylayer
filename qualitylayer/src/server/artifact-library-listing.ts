import { deletedDrafts } from "../core/artifact/deleted-drafts.ts"
import {
  type AlsoArtifact,
  ARTIFACT_NAME,
  type ArtifactsOverview,
  type BrokenArtifact,
  type DeletedDraft,
  type LastingArtifact,
  type LastingLookup,
  type ProjectArtifacts,
  type TaskMark,
} from "../core/artifact/format.ts"
import { readLooks } from "../core/project-look-store.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { listProjects } from "./api.ts"
import { changingOf, collectDrafts, draftEntry } from "./artifact-library-drafts.ts"
import { lastingOf } from "./artifact-library-lasting.ts"
import { badLibraryArg, openTasksOf, ownersOf, taskId, tasksOf } from "./artifact-library-tasks.ts"
import { findProject, projectList } from "./artifacts.ts"
import { projectHomes, taskHomes } from "./artifacts-list.ts"
import type { Thumbs } from "./thumbs.ts"

export { lastingArtifactHistory } from "./artifact-library-lasting.ts"

async function resolveAlsoInProjects(
  ctx: Ctx,
  lasting: Map<string, (LastingArtifact | BrokenArtifact)[]>,
): Promise<Map<string, AlsoArtifact[]>> {
  const looks = await readLooks(ctx)
  const also = new Map<string, AlsoArtifact[]>()
  for (const [id, entry] of Object.entries(looks.projects)) {
    for (const ref of entry.artifacts ?? []) {
      const at = ref.indexOf(":")
      const owner = ref.slice(0, at)
      const artifact = lasting.get(owner)?.find((d) => d.name === ref.slice(at + 1))
      if (artifact === undefined || "broken" in artifact) continue
      artifact.alsoIn.push(id)
      also.set(id, [...(also.get(id) ?? []), { project: owner, artifact }])
    }
  }
  return also
}

type Project = Awaited<ReturnType<typeof listProjects>>[number]
type Collected = Awaited<ReturnType<typeof collectDrafts>>
type LastingByProject = Map<string, (LastingArtifact | BrokenArtifact)[]>

/** Each project's lasting artifacts, with the open tasks that change them. */
async function lastingByProject(
  ctx: Ctx,
  projects: Project[],
  { drafts, marks, everyTask }: Collected,
  thumbs?: Thumbs,
): Promise<LastingByProject> {
  const lasting: LastingByProject = new Map()
  for (const project of projects) {
    const owners = ownersOf(ctx, everyTask.get(project.id) ?? [])
    lasting.set(project.id, await lastingOf({ ctx, project, thumbs, owners }))
  }
  const everything = [...drafts.values()].flat()
  for (const [projectId, list] of lasting)
    for (const artifact of list)
      if (!("broken" in artifact))
        artifact.changing = await changingOf(artifact.name, projectId, everything, marks)
  return lasting
}

/** What is in Recently deleted, of the project itself and of its open tasks. */
async function deletedIn(
  ctx: Ctx,
  project: Project,
  tasks: Parameters<typeof openTasksOf>[1],
): Promise<DeletedDraft[]> {
  const removed: DeletedDraft[] = []
  for (const home of await projectHomes(ctx, project))
    removed.push(...(await deletedDrafts(ctx, home)))
  for (const task of await openTasksOf(ctx, tasks))
    for (const home of await taskHomes(ctx, project, task))
      for (const row of await deletedDrafts(ctx, home)) removed.push({ ...row, task: taskId(task) })
  return removed
}

/**
 * Every registered project's lasting artifacts, personal artifacts and open tasks' drafts. An artifact is
 * "being changed" by the open tasks whose drafts name it; drafts of shipped and archived tasks are
 * left out; an artifact whose `artifact.json` does not read is listed as broken with its reason.
 */
export async function artifactsOverview(
  ctx: Ctx,
  thumbs?: Thumbs,
): Promise<Result<ArtifactsOverview>> {
  const projects = await listProjects(ctx)
  const collected = await collectDrafts(ctx, projects, thumbs)
  const { drafts, marks, everyTask } = collected
  const lasting = await lastingByProject(ctx, projects, collected, thumbs)
  const also = await resolveAlsoInProjects(ctx, lasting)
  const out: ProjectArtifacts[] = []
  for (const project of projects) {
    const removed = await deletedIn(ctx, project, everyTask.get(project.id) ?? [])
    out.push({
      ...(removed.length ? { deletedDrafts: removed } : {}),
      id: project.id,
      name: project.name,
      lasting: lasting.get(project.id) ?? [],
      also: also.get(project.id) ?? [],
      personal: (await projectList(ctx, project, thumbs)).artifacts,
      drafts: (drafts.get(project.id) ?? []).map((found) =>
        draftEntry(found, marks.get(taskId(found.task)) as TaskMark),
      ),
    })
  }
  return ok({ projects: out })
}

/**
 * One lasting artifact as the overview lists it, read on its own: its folder and history, the open tasks
 * that change it and the projects that list it, without describing every other artifact of every project.
 * `GET /api/projects/<id>/artifacts/<name>`; opening one artifact does not wait for the whole overview.
 */
export async function lastingArtifactOf(
  ctx: Ctx,
  projectId: string,
  name: string,
  thumbs?: Thumbs,
): Promise<Result<LastingLookup>> {
  const project = await findProject(ctx, projectId)
  if (!project.ok) return project
  if (!ARTIFACT_NAME.test(name)) return badLibraryArg(`"${name}" is not an artifact name`)
  const tasks = await tasksOf(ctx, project.data)
  const [artifact] = await lastingOf({
    ctx,
    project: project.data,
    thumbs,
    owners: ownersOf(ctx, tasks),
    only: name,
  })
  if (artifact === undefined)
    return err({ code: "no_task", message: `${name} is not a lasting artifact of this project` })
  if (!("broken" in artifact)) {
    const { drafts, marks } = await collectDrafts(ctx, await listProjects(ctx), thumbs)
    artifact.changing = await changingOf(
      artifact.name,
      project.data.id,
      [...drafts.values()].flat(),
      marks,
    )
    const looks = await readLooks(ctx)
    for (const [id, entry] of Object.entries(looks.projects))
      if ((entry.artifacts ?? []).includes(`${project.data.id}:${name}`)) artifact.alsoIn.push(id)
  }
  return ok({ project: { id: project.data.id, name: project.data.name }, artifact })
}
