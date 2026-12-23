import { createHash } from "node:crypto"
import { basename, join } from "node:path"
import { type Config, readConfig, refuseSettingsPatch, writeConfig } from "../core/config.ts"
import { loadFactoryForCheckout } from "../core/factory/discovery.ts"
import { checkoutIdOf } from "../core/factory-runtime/paths.ts"
import { scan } from "../core/find/scan.ts"
import { isArchived } from "../core/task/archive.ts"
import { type Task, TaskUnreadable } from "../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import type { Project } from "./api-types.ts"
import { crashLineOnce } from "./crash.ts"
import { recheckAfterChannelChange } from "./update.ts"
import { markUsageDirty } from "./usage.ts"

export {
  locate,
  projectTasks,
  shippedTasks,
  shippedWithOpenPullRequest,
} from "./api-locate.ts"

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

export async function registeredProjects(ctx: Ctx): Promise<Project[]> {
  const dir = join(ctx.home, "projects")
  if (!(await ctx.fs.exists(dir))) return []
  const projects: Project[] = []
  for (const id of (await ctx.fs.readdir(dir)).sort((a, b) => a.localeCompare(b))) {
    const path = join(dir, id, "project.json")
    if (!(await ctx.fs.exists(path))) continue
    try {
      const raw = JSON.parse(await ctx.fs.readFile(path)) as Partial<Project>
      projects.push({
        id,
        name: raw.name ?? id,
        paths: raw.paths ?? [],
        lastSeen: raw.lastSeen ?? 0,
        ...(typeof raw.commonDir === "string" ? { commonDir: raw.commonDir } : {}),
      })
    } catch {
      // an unreadable project file hides that project, nothing else
    }
  }
  return projects
}

export async function listProjects(ctx: Ctx): Promise<Project[]> {
  const projects: Project[] = []
  for (const project of await registeredProjects(ctx)) {
    const paths: string[] = []
    for (const path of Array.isArray(project.paths) ? project.paths : []) {
      if (typeof path !== "string") continue
      try {
        await ctx.fs.readdir(path)
        paths.push(path)
      } catch {
        // A missing or unreadable checkout stays registered, but is not a live launch target.
      }
    }
    if (paths.length > 0) projects.push({ ...project, paths })
  }
  return projects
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

/** Why one factory cannot start tasks: the global default ("") is built in, a project's loads there. */
export async function taskFactoryProblem(
  ctx: Ctx,
  projectId: string,
  factoryId: string,
  paths: readonly string[],
): Promise<string | null> {
  if (!projectId && !factoryId.startsWith("ql/"))
    return "Select a repository for a project factory, or choose a built-in global default."
  const root = projectId ? await firstLiveCheckout(ctx, paths) : ctx.home
  if (!root) return "Select a registered checkout for this factory."
  try {
    const { spec } = await loadFactoryForCheckout(ctx, root, {
      factoryId,
      projectId,
      checkoutId: checkoutIdOf(root),
    })
    return spec.kind !== "task" || !spec.valid
      ? "Choose a valid task factory. Automations and reviews cannot start new tasks."
      : null
  } catch {
    return "The selected factory is unavailable in this project."
  }
}

async function firstLiveCheckout(ctx: Ctx, paths: readonly string[]) {
  for (const path of paths) if (await ctx.fs.exists(path)) return path
  return null
}
