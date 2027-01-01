// Factory operations the App's routes and the CLI share: scoped listing, the
// default factory, and runs across every registered repository.
import { readConfig } from "../core/config.ts"
import { canonicalFactoryId, discoverFactoriesForCheckout } from "../core/factory/discovery.ts"
import { asRunRow, readAutomationRuns } from "../core/factory-runtime/automation-runs.ts"
import { checkoutIdOf } from "../core/factory-runtime/paths.ts"
import { listFactoryRuns } from "../core/factory-runtime/pin-store.ts"
import { taskRuntimeDir } from "../core/paths.ts"
import { isArchived } from "../core/task/archive.ts"
import { loadTask, readSession, type Task } from "../core/task/store.ts"
import { type Ctx, err, type Result } from "../ctx.ts"
import { type FactoryDiscoveryEntry, STANDARD_FACTORY_ID } from "../factory-contracts.ts"
import { putConfig, registeredProjects } from "./api-projects.ts"
import { stageUsageReader } from "./factory-stage-usage.ts"

export type ScopedFactoryEntry = FactoryDiscoveryEntry & {
  projectId?: string
  projectName?: string
  checkoutId?: string
}

/** What no repository holds, the built-in and the person's own: discovery from the state home sees none. */
export async function factoriesEverywhere(ctx: Ctx) {
  const found = await discoverFactoriesForCheckout(ctx, ctx.home, "")
  return found.entries
}

/** Repository factories of every registered checkout, each with its project and checkout. */
export async function projectFactories(ctx: Ctx) {
  const entries: ScopedFactoryEntry[] = []
  for (const project of await registeredProjects(ctx)) {
    for (const root of project.paths) {
      if (!(await ctx.fs.exists(root))) continue
      const found = await discoverFactoriesForCheckout(ctx, root, project.id, true)
      const location = {
        projectId: project.id,
        projectName: project.name,
        checkoutId: checkoutIdOf(root),
      }
      entries.push(
        ...found.entries
          .filter((e) => !e.builtIn && !e.personal)
          .map((e) => ({ ...e, ...location })),
      )
    }
  }
  return entries
}

/** The factory New task starts with: the project's choice, else the global one, else Standard. */
export async function defaultFactoryFor(ctx: Ctx, projectId?: string): Promise<string> {
  const cfg = (await readConfig(ctx)).defaultFactory
  return (projectId ? cfg?.projects[projectId] : undefined) ?? cfg?.default ?? STANDARD_FACTORY_ID
}

/**
 * Make a factory the default for new tasks, globally (built in or the person's own) or for one project. Settings
 * refuse automations, reviews and invalid factories: only a valid task factory can start a task.
 * `default` takes the choice back: the project follows the global default, and that is Standard.
 */
export async function setDefaultFactory(
  ctx: Ctx,
  scope: "global" | "project",
  ref: string,
  projectId?: string,
): Promise<
  Result<{ scope: "global" | "project"; projectId?: string; factoryId: string; cleared?: true }>
> {
  const cleared = ref.trim() === "default"
  const none = scope === "global" ? STANDARD_FACTORY_ID : ""
  const factoryId = cleared ? none : canonicalFactoryId(ref.trim())
  if (!factoryId && !cleared)
    return err({ code: "bad_args", message: "Name the factory to make default." })
  if (scope === "project" && !projectId)
    return err({ code: "bad_args", message: "Run this inside the project, or pass --project." })
  const saved = await putConfig(ctx, {
    defaultFactory:
      scope === "global" ? { default: factoryId } : { projects: { [projectId ?? ""]: factoryId } },
  })
  if (!saved.ok) return saved
  return {
    ok: true,
    data: {
      scope,
      ...(scope === "project" ? { projectId } : {}),
      factoryId: cleared ? await defaultFactoryFor(ctx, projectId) : factoryId,
      ...(cleared ? { cleared } : {}),
    },
  }
}

/** Pinned runs of one factory (or every factory) across registered repositories, newest first. */
export async function factoryRunsAcrossRepos(
  ctx: Ctx,
  options: { factoryId?: string; projectId?: string; usage?: boolean } = {},
) {
  const runs: import("../factory-contracts.ts").FactoryRunRow[] = []
  const projects = (await registeredProjects(ctx)).filter(
    (p) => !options.projectId || p.id === options.projectId,
  )
  const ids = options.factoryId
    ? [canonicalFactoryId(options.factoryId)]
    : await factoryIdsWithRuns(ctx, projects)
  const usageOf = options.usage === false ? null : await stageUsageReader(ctx)
  for (const project of projects) {
    for (const run of await readAutomationRuns(ctx, project.id)) {
      if (!options.factoryId || ids.includes(canonicalFactoryId(run.factoryId)))
        runs.push(asRunRow(run, project.name))
    }
    for (const factoryId of ids) {
      const ref = { projectId: project.id, checkoutId: "", factoryId }
      for (const run of await listFactoryRuns(ctx, ref)) {
        const task = await taskOfRun(ctx, project, run)
        const row = await taskRunRow(ctx, project, run, task)
        runs.push({ ...row, ...(await usageOf?.(project.id, run, task)) })
      }
    }
  }
  return { runs: runs.sort((a, b) => b.updatedAt - a.updatedAt) }
}

type RunProject = Awaited<ReturnType<typeof registeredProjects>>[number]
type PinnedRun = Awaited<ReturnType<typeof listFactoryRuns>>[number]

/** The run's task, from the checkout it started in or any other that still has it. */
async function taskOfRun(ctx: Ctx, project: RunProject, run: PinnedRun): Promise<Task | null> {
  const slug = run.taskSlug
  if (!slug) return null
  const own = project.paths.find((path) => checkoutIdOf(path) === run.checkoutId)
  const session = await readSession(ctx, {
    runtimeDir: taskRuntimeDir(ctx, project.id, slug),
  }).catch(() => null)
  for (const root of [own, session?.checkout, ...project.paths]) {
    if (!root) continue
    const task = await loadTask(ctx, { root, id: project.id }, slug).catch(() => null)
    if (task) return task
  }
  return null
}

const OVER = new Set<PinnedRun["status"]>(["completed", "failed", "cancelled"])

async function taskRunRow(
  ctx: Ctx,
  project: RunProject,
  run: PinnedRun,
  task: Task | null,
): Promise<import("../factory-contracts.ts").FactoryRunRow> {
  // An archived run waits for nobody any more, and neither does one whose task or checkout is gone.
  // The mark stands beside the task's state, so it is read also when the task's document is not.
  const archived = run.taskSlug
    ? (task === null && !OVER.has(run.status)) ||
      (await isArchived(ctx, { runtimeDir: taskRuntimeDir(ctx, project.id, run.taskSlug) }))
    : false
  return {
    ...run,
    ...(archived ? { archived: true as const } : {}),
    projectName: project.name,
    taskId: run.taskSlug ? `${project.id}~${run.taskSlug}` : null,
    title: task?.title ?? run.taskSlug ?? run.factoryName,
    stage: run.executingStageId ?? (run.status === "completed" ? "end" : run.status),
    waitingOnHuman: run.status === "waiting-human" && !archived,
  }
}

async function factoryIdsWithRuns(
  ctx: Ctx,
  projects: Awaited<ReturnType<typeof registeredProjects>>,
) {
  const ids = new Set((await factoriesEverywhere(ctx)).map((e) => e.id))
  for (const entry of await projectFactories(ctx))
    if (projects.some((p) => p.id === entry.projectId)) ids.add(entry.id)
  return [...ids]
}
