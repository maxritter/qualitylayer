// The repositories a task's Plan names, and where the work of each stands: in the named folder, or in a worktree
// of it. The Plan says which repositories; this says where, and only the build changes it.

import { join, resolve } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { sectionText } from "../docs/build-log.ts"
import { proseLines } from "../docs/rules/types.ts"
import { scopeText } from "../docs/scope.ts"
import { projectRuntimeDir, type RepoRef } from "../paths.ts"
import { keyOf, sessionKey } from "../task/binding.ts"
import { loadTask, readSession, type Task } from "../task/store.ts"
import { recordEdits } from "./session-edits.ts"
import { workingTreeDiffSummary } from "./verify-range.ts"

const REPO_MARKER = "**repository:**"
const REPO_MARKER_ALT = "**repository**:"

function parseRepositoryBulletLine(line: string): string | null {
  const trimmed = line.trimStart()
  if (trimmed.length < 4 || (trimmed[0] !== "-" && trimmed[0] !== "*")) return null
  const afterBullet = trimmed.slice(1).trimStart()
  const lower = afterBullet.toLowerCase()
  let rest = ""
  if (lower.startsWith(REPO_MARKER)) rest = afterBullet.slice(REPO_MARKER.length).trim()
  else if (lower.startsWith(REPO_MARKER_ALT))
    rest = afterBullet.slice(REPO_MARKER_ALT.length).trim()
  else return null
  if (rest.startsWith("`") && rest.endsWith("`") && rest.length >= 2)
    rest = rest.slice(1, -1).trim()
  if (rest === "" || rest.includes("`") || rest.includes("\n")) return null
  return resolve(rest)
}

/**
 * The additional repository roots a Plan's Scope approves: the ones under `### In scope` (or `### In`).
 * Under any other heading a repository is only named; a Scope without headings is one approved list.
 */
export function approvedRepositoriesFromPlan(plan: string): string[] {
  const scope = proseLines(sectionText(plan, "Scope").replace(/<!--[\s\S]*?(?:-->|$)/g, ""))
    .map(({ text }) => text)
    .join("\n")
  const parts = scopeText(scope)
  const section = parts.headed ? parts.in : scope
  const repos: string[] = []
  for (const line of section.split("\n")) {
    const parsed = parseRepositoryBulletLine(line)
    if (parsed !== null) repos.push(parsed)
  }
  return repos
}

/** The named folder, to the worktree its work stands in. */
type Places = Record<string, string>
const placesPath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "checkouts.json")

export async function readPlaces(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<Places> {
  return ctx.fs
    .readFile(placesPath(task))
    .then((text) => JSON.parse(text) as Places)
    .catch(() => ({}))
}

/**
 * The work of the repository named as `named` stands in `into`: its uncommitted files there are the
 * task's from now on, but for `others`. The approved Plan stays as it is; it names the repository, not
 * the folder.
 */
export async function placeRepository(
  ctx: Ctx,
  task: Task,
  named: string,
  into: Pick<RepoRef, "root" | "id">,
  others: readonly string[] = [],
): Promise<void> {
  const places = await readPlaces(ctx, task)
  for (const [from, at] of Object.entries(places)) if (at === named) places[from] = into.root
  places[named] = into.root
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.atomicWrite(placesPath(task), `${JSON.stringify(places)}\n`)
  if (into.root === named) return
  const { allFiles } = await workingTreeDiffSummary(ctx, into.root)
  await recordEdits(ctx, {
    repo: { id: into.id, root: into.root },
    key: sessionKey(ctx.env) ?? keyOf(task.slug),
    task: task.slug,
    cwd: into.root,
    paths: allFiles.filter((path) => !others.includes(path)),
  })
}

/** Another task that is being built or verified in this checkout: the checkout is that task's. */
export async function taskBuiltIn(
  ctx: Ctx,
  repo: Pick<RepoRef, "root" | "id">,
  mine: string,
): Promise<string | null> {
  const tasks = join(projectRuntimeDir(ctx, repo.id), "tasks")
  if (!(await ctx.fs.exists(tasks))) return null
  for (const slug of await ctx.fs.readdir(tasks)) {
    const runtimeDir = join(tasks, slug)
    if (slug === mine || (await readSession(ctx, { runtimeDir }))?.checkout !== repo.root) continue
    if (await ctx.fs.exists(join(runtimeDir, "archived.json"))) continue
    const stage = (await loadTask(ctx, repo, slug))?.stage
    if (stage === "implement" || stage === "verify") return slug
  }
  return null
}
