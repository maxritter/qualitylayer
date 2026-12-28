// Whether the page a record names is still on this computer.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { projectRuntimeDir, taskRuntimeDir } from "../paths.ts"

/** The folders a project is registered with. */
export async function checkoutsOf(ctx: Ctx, repoId: string): Promise<string[]> {
  const known = await ctx.fs
    .readFile(join(projectRuntimeDir(ctx, repoId), "project.json"))
    .then((text) => (JSON.parse(text) as { paths?: unknown }).paths)
    .catch(() => null)
  return Array.isArray(known) ? known.filter((path) => typeof path === "string") : []
}

/** The same, or null when one is missing: then nobody can say what it holds. */
async function checkouts(ctx: Ctx, repoId: string): Promise<string[] | null> {
  const paths = await checkoutsOf(ctx, repoId)
  const there = await Promise.all(paths.map((path) => ctx.fs.exists(path)))
  return paths.length > 0 && there.every(Boolean) ? paths : null
}

function placesOf(page: string): string[] {
  const [, scope, rest = ""] = /^(task|project|library):(.+)$/.exec(page) ?? []
  if (scope === "task") return [`docs/plans/${rest.split("/")[0]}`]
  const folder = scope === "library" ? ".qualitylayer/artifacts" : "docs/artifacts"
  return [`${folder}/${rest}`, `${folder}/${rest}.html`]
}

/** True also when it cannot be told: only a page that is surely gone may be forgotten. */
export async function standsHere(ctx: Ctx, repoId: string, page: string): Promise<boolean> {
  const roots = await checkouts(ctx, repoId)
  if (roots === null) return true
  const [, slug] = /^task:([^/]+)/.exec(page) ?? []
  const places = roots.flatMap((root) => placesOf(page).map((place) => join(root, place)))
  if (slug !== undefined) places.push(taskRuntimeDir(ctx, repoId, slug))
  return (await Promise.all(places.map((place) => ctx.fs.exists(place)))).some(Boolean)
}
