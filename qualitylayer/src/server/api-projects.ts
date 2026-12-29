import { createHash } from "node:crypto"
import { basename } from "node:path"
import { type Config, readConfig, refuseSettingsPatch, writeConfig } from "../core/config.ts"
import { loadFactoryForCheckout } from "../core/factory/discovery.ts"
import { checkoutIdOf } from "../core/factory-runtime/paths.ts"
import { scan } from "../core/find/scan.ts"
import { isArchived } from "../core/task/archive.ts"
import { type Task, TaskUnreadable } from "../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { crashLineOnce } from "./crash.ts"
import { listProjects, registeredProjects } from "./project-registry.ts"
import { recheckAfterChannelChange } from "./update.ts"
import { markUsageDirty } from "./usage.ts"

export {
  locate,
  projectTasks,
  shippedTasks,
  shippedWithOpenPullRequest,
} from "./api-locate.ts"
export { listProjects, registeredProjects } from "./project-registry.ts"

/**
 * One line in crash.log per broken task folder, however many processes compute the Board. An
 * unreadable one is told again when its file has changed and is still broken.
 */
export function taskBroken(ctx: Ctx, folder: string, error: unknown): void {
  const slug = basename(folder)
  const kind = (error as NodeJS.ErrnoException | undefined)?.code ?? (error as Error)?.name
  const detail = String((error as Error | undefined)?.message ?? "")
    .split("\n")[0]
    ?.slice(0, 160)
  const repair =
    error instanceof TaskUnreadable
      ? `, repair ${error.file} [${createHash("sha256").update(`${folder}\n${error.text}`).digest("hex").slice(0, 8)}]`
      : ""
  crashLineOnce(
    ctx.home,
    "task",
    new Error(`task folder ${slug} unreadable${repair} (${kind}${detail ? `: ${detail}` : ""})`),
  )
}

export async function refuseArchived(ctx: Ctx, task: Task, what: string): Promise<Result<null>> {
  return (await isArchived(ctx, task))
    ? err({ code: "bad_args", message: `This task is archived; restore it before ${what}.` })
    : ok(null)
}

export async function findAll(ctx: Ctx, query: string) {
  const results = []
  for (const project of await listProjects(ctx)) {
    const root = project.paths[0]
    if (root === undefined || !(await ctx.fs.exists(root))) continue
    for (const entry of await scan(ctx, { root, id: project.id, commonDir: "" }, { query })) {
      results.push({
        ...entry,
        project: project.id,
        projectName: project.name,
        id: `${project.id}~${entry.task}`,
      })
    }
  }
  return results
}

export function getConfig(ctx: Ctx): Promise<Config> {
  return readConfig(ctx)
}

export async function putConfig(ctx: Ctx, patch: unknown): Promise<Result<Config>> {
  const before = await readConfig(ctx)
  const refused = refuseSettingsPatch(patch, before.addedModels)
  if (refused !== null) return err({ code: "bad_args", message: refused })
  const invalid = await invalidFactoryDefault(
    ctx,
    (patch as { defaultFactory?: Config["defaultFactory"] })?.defaultFactory,
  )
  if (invalid) return err({ code: "bad_args", message: invalid })
  const saved = await writeConfig(ctx, patch)
  if (JSON.stringify(before.agents) !== JSON.stringify(saved.agents)) markUsageDirty()
  await recheckAfterChannelChange(ctx, before, saved)
  return ok(saved)
}

async function invalidFactoryDefault(ctx: Ctx, defaults?: Config["defaultFactory"]) {
  if (!defaults) return null
  const projects = await registeredProjects(ctx)
  for (const [projectId, factoryId] of [
    ["", defaults.default] as const,
    ...Object.entries(defaults.projects ?? {}),
  ]) {
    if (!factoryId) continue
    const paths = projects.find((p) => p.id === projectId)?.paths ?? []
    const problem = await taskFactoryProblem(ctx, projectId, factoryId.trim(), paths)
    if (problem !== null) return problem
  }
  return null
}

/** Why one factory cannot start tasks: the global default ("") lies in no repository, a project's loads there. */
export async function taskFactoryProblem(
  ctx: Ctx,
  projectId: string,
  factoryId: string,
  paths: readonly string[],
): Promise<string | null> {
  const root = projectId ? await firstLiveCheckout(ctx, paths) : ctx.home
  if (!root) return "Select a registered checkout for this factory."
  try {
    const { spec } = await loadFactoryForCheckout(ctx, root, {
      factoryId,
      projectId,
      checkoutId: checkoutIdOf(root),
    })
    return spec.kind !== "task" || spec.background || !spec.valid
      ? "Choose a valid supervised task factory. Automations, reviews and background factories do not start new tasks."
      : null
  } catch {
    return projectId
      ? "The selected factory is unavailable in this project."
      : "Select a repository for a project factory. A global default is built in or yours, in ~/.qualitylayer/factories/."
  }
}

async function firstLiveCheckout(ctx: Ctx, paths: readonly string[]) {
  for (const path of paths) if (await ctx.fs.exists(path)) return path
  return null
}
