import { taskParameters } from "../core/factory/task-settings.ts"
import { type RepoRef, taskDir } from "../core/paths.ts"
import { followedRequests } from "../core/ship/pr-open.ts"
import { handbackTask, listHandbacks } from "../core/task/handback.ts"
import { STAGE_ORDER, type Stage } from "../core/task/machine.ts"
import { listTasks, loadTask, readSession, type Task, TaskUnreadable } from "../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { listProjects, taskBroken } from "./api-projects.ts"
import type { Project } from "./api-types.ts"

export const stageRank = (stage: Stage) => STAGE_ORDER.indexOf(stage)

export async function projectTasks(ctx: Ctx, project: Project): Promise<Task[]> {
  const bySlug = new Map<string, Task[]>()
  for (const root of project.paths) {
    if (!(await ctx.fs.exists(root))) continue
    const repo: RepoRef = { root, id: project.id, commonDir: "" }
    for (const task of await listTasks(ctx, repo, (folder, error) =>
      taskBroken(ctx, folder, error),
    )) {
      bySlug.set(task.slug, [...(bySlug.get(task.slug) ?? []), task])
    }
  }
  const tasks: Task[] = []
  for (const copies of bySlug.values()) {
    const session = await readSession(ctx, copies[0] as Task)
    const home = copies.find((t) => t.repoRoot === session?.checkout)
    tasks.push(
      home ?? ([...copies].sort((a, b) => stageRank(b.stage) - stageRank(a.stage))[0] as Task),
    )
  }
  for (const record of await listHandbacks(ctx, project.id)) {
    if (!tasks.some((t) => t.slug === record.slug)) tasks.push(handbackTask(ctx, record))
  }
  return tasks
}

async function loadSlugCopies(
  ctx: Ctx,
  project: Project,
  slug: string,
): Promise<{ copies: Task[]; unreadable: { folder: string; error: TaskUnreadable } | null }> {
  const broken: { folder: string; error: TaskUnreadable }[] = []
  const loaded = await Promise.all(
    project.paths.map(async (root) => {
      if (!(await ctx.fs.exists(root))) return null
      try {
        return await loadTask(ctx, { root, id: project.id, commonDir: "" }, slug, true)
      } catch (error) {
        if (!(error instanceof TaskUnreadable)) throw error
        broken.push({ folder: taskDir(root, slug), error })
        return null
      }
    }),
  )
  return { copies: loaded.filter((t): t is Task => t !== null), unreadable: broken[0] ?? null }
}

function isValidSlug(slug: string | undefined): slug is string {
  if (!slug || slug === "." || slug === "..") return false
  return !/[\\/\0]/.test(slug)
}

export async function locate(
  ctx: Ctx,
  id: string,
): Promise<Result<{ project: Project; task: Task }>> {
  const [projectId, slug] = id.split("~")
  const project = (await listProjects(ctx)).find((p) => p.id === projectId)
  if (project === undefined || !isValidSlug(slug))
    return err({ code: "no_task", message: `unknown task "${id}"` })
  const { copies, unreadable } = await loadSlugCopies(ctx, project, slug)
  const session = copies[0] !== undefined ? await readSession(ctx, copies[0]) : null
  let task =
    copies.find((t) => t.repoRoot === session?.checkout) ??
    copies.sort((a, b) => stageRank(b.stage) - stageRank(a.stage))[0]
  if (task === undefined && unreadable !== null) {
    // Named by its whole folder, as the task list names it: the same line is logged once.
    taskBroken(ctx, unreadable.folder, unreadable.error)
    return err({ code: "task_unreadable", message: "This task cannot be read." })
  }
  task ??= (await projectTasks(ctx, project)).find((t) => t.slug === slug)
  return task === undefined
    ? err({ code: "no_task", message: `unknown task "${id}"` })
    : ok({ project, task })
}

/**
 * Every pull request of a shipped task that is still followed, as the task it is read for: the task
 * itself, or one of its requests beside its own. One nothing here can read is never asked about.
 */
export async function shippedWithOpenPullRequest(ctx: Ctx): Promise<{ id: string; task: Task }[]> {
  const found: { id: string; task: Task }[] = []
  for (const project of await listProjects(ctx)) {
    for (const task of await projectTasks(ctx, project)) {
      if (task.stage !== "shipped") continue
      const requests = await followedRequests(ctx, task)
      // A repository whose Standard does not watch pull requests keeps its tasks out.
      if (requests.length > 0 && (await taskParameters(ctx, task)).pullRequestWatch !== false)
        found.push(...requests.map((each) => ({ id: `${project.id}~${task.slug}`, task: each })))
    }
  }
  return found
}

export async function shippedTasks(ctx: Ctx): Promise<{ id: string; task: Task }[]> {
  const found: { id: string; task: Task }[] = []
  for (const project of await listProjects(ctx))
    for (const task of await projectTasks(ctx, project))
      if (task.stage === "shipped") found.push({ id: `${project.id}~${task.slug}`, task })
  return found
}
