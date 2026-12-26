import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import type { Project } from "./api-types.ts"

/** Every project this home knows, whether or not one of its checkouts still exists. */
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

/** The projects with a checkout that can be read now, each with only those paths. */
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
