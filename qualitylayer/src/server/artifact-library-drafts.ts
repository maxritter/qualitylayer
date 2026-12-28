import type { Artifact, Changing, TaskMark } from "../core/artifact/format.ts"
import { listArtifacts } from "../core/artifact/store.ts"
import type { Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import { listAllTasks, type Project } from "./api.ts"
import {
  changedPages,
  draftEntry as makeDraftEntry,
  openTasksOf,
  stateOf,
  taskId,
  tasksOf,
} from "./artifact-library-tasks.ts"
import { taskHome, thumbOf } from "./artifacts.ts"
import type { Thumbs } from "./thumbs.ts"

/** A draft of an open task, with the project and task it belongs to. */
export type FoundDraft = { project: Project; task: Task; artifact: Artifact }

export const draftEntry = (found: FoundDraft, mark: TaskMark) =>
  makeDraftEntry(found.artifact, mark)

export async function draftsOf(
  ctx: Ctx,
  project: Project,
  thumbs?: Thumbs,
  tasks?: Task[],
): Promise<FoundDraft[]> {
  const found: FoundDraft[] = []
  for (const task of await openTasksOf(ctx, tasks ?? (await tasksOf(ctx, project)))) {
    const thumb = thumbOf(thumbs, task.repoId)
    for (const artifact of await listArtifacts(ctx, taskHome(task), {
      comments: [],
      ...(thumb !== undefined ? { thumb } : {}),
    }))
      if (artifact.showMe !== true) found.push({ project, task, artifact })
  }
  return found
}

/** The open tasks' drafts of every project, the marks of the tasks that have one, and each project's tasks. */
export async function collectDrafts(ctx: Ctx, projects: Project[], thumbs?: Thumbs) {
  const now = ctx.clock.now()
  const drafts = new Map<string, FoundDraft[]>()
  const marks = new Map<string, TaskMark>()
  const everyTask = new Map<string, Task[]>()
  for (const project of projects) {
    const projectTasks = await tasksOf(ctx, project)
    everyTask.set(project.id, projectTasks)
    const found = await draftsOf(ctx, project, thumbs, projectTasks)
    drafts.set(project.id, found)
    if (found.length === 0) continue
    const summaries = new Map((await listAllTasks(ctx, project.id)).map((s) => [s.id, s]))
    for (const { task } of found) {
      const id = taskId(task)
      if (!marks.has(id)) {
        marks.set(id, {
          id,
          title: task.title,
          step: task.stage,
          state: stateOf(summaries.get(id), now),
        })
      }
    }
  }
  return { drafts, marks, everyTask }
}

/** Open tasks that change a lasting artifact, wherever the task is (a project may list another's). */
export async function changingOf(
  artifactName: string,
  projectId: string,
  everything: FoundDraft[],
  marks: Map<string, TaskMark>,
): Promise<Changing[]> {
  const changing: Changing[] = []
  for (const found of everything) {
    const on = found.artifact.draftOn
    if (on === undefined || on.artifact !== artifactName) continue
    if ((on.project ?? found.project.id) !== projectId) continue
    const mark = marks.get(taskId(found.task))
    if (mark === undefined) continue
    changing.push({
      task: mark,
      draft: found.artifact.name,
      file: found.artifact.file,
      pages: await changedPages(found.task, found.artifact),
    })
  }
  return changing
}
