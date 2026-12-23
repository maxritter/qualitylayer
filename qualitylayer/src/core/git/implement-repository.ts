import { realpath } from "node:fs/promises"
import { isAbsolute, join, resolve } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { sectionText } from "../docs/build-log.ts"
import { folderDoc } from "../docs/names.ts"
import { proseLines } from "../docs/rules/types.ts"
import { scopeText } from "../docs/scope.ts"
import { type RepoRef, repoIdFrom } from "../paths.ts"
import { reconcile } from "../task/reconcile.ts"
import type { Task } from "../task/store.ts"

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

async function approvedRepositories(ctx: Ctx, task: Task): Promise<string[]> {
  const plan = await ctx.fs.readFile(join(task.dir, folderDoc("plan")))
  return approvedRepositoriesFromPlan(plan)
}

async function resolveExtraCheckout(ctx: Ctx, task: Task, root: string): Promise<Result<RepoRef>> {
  const refused = (message: string) => err({ code: "bad_args" as const, message })
  const canonical = await realpath(root).catch(() => null)
  if (canonical === null || canonical !== root)
    return refused(`${root} is not the exact local path of a checkout root.`)
  const primaryCanonical = await realpath(task.repoRoot).catch(() => resolve(task.repoRoot))
  if (canonical === primaryCanonical)
    return refused("Use the task’s primary checkout without --repo.")
  const [top, commonDir] = await Promise.all([ctx.git.topLevel(root), ctx.git.commonDir(root)])
  if (top !== root || commonDir === null) return refused(`${root} is not a Git working tree root.`)
  const id = repoIdFrom(commonDir)
  return ok({ root, commonDir, id })
}

const APPROVED_KEEP_MS = 30_000
const approvedKnown = new Map<string, { at: number; checkouts: RepoRef[] }>()

/**
 * Every additional checkout the Plan's Scope names that resolves to an exact Git working tree root,
 * in any stage: what the hooks record edits in and what Files and Review read. Resolution is kept
 * briefly so a polling page starts no Git process for it on every read.
 */
export async function approvedCheckouts(ctx: Ctx, task: Task): Promise<RepoRef[]> {
  const plan = await ctx.fs.readFile(join(task.dir, folderDoc("plan"))).catch(() => "")
  const roots = [...new Set(approvedRepositoriesFromPlan(plan))].slice(0, 8)
  if (roots.length === 0) return []
  const key = JSON.stringify([task.repoRoot, roots])
  const known = approvedKnown.get(key)
  if (known && ctx.clock.now() - known.at < APPROVED_KEEP_MS) return known.checkouts
  const checkouts: RepoRef[] = []
  for (const root of roots) {
    const resolved = await resolveExtraCheckout(ctx, task, root)
    if (resolved.ok) checkouts.push(resolved.data)
  }
  if (approvedKnown.size >= 64) approvedKnown.clear()
  approvedKnown.set(key, { at: ctx.clock.now(), checkouts })
  return checkouts
}

/** The exact additional local checkout the person's approved Scope authorizes. */
export async function implementRepository(
  ctx: Ctx,
  task: Task,
  path: string,
): Promise<Result<RepoRef>> {
  const refused = (message: string) => err({ code: "bad_args", message })
  if (task.stage !== "implement")
    return refused("A second repository can be used while the task is in Implement.")
  if (!isAbsolute(path))
    return refused("--repo needs the absolute path of the additional checkout root.")
  const admitted = await reconcile(ctx, task)
  if (!admitted.ok) return admitted
  const root = resolve(path)
  if (!(await approvedRepositories(ctx, task)).includes(root))
    return refused(
      `${root} is not named as a Repository under In scope in the approved Plan’s Scope.`,
    )
  return resolveExtraCheckout(ctx, task, root)
}

export type ExternalSlice = {
  slice: number
  repository: string
  repoId: string
  commit: string
  subject: string
  files: string[]
}

const receiptPath = (task: Pick<Task, "runtimeDir">, slice: number) =>
  join(task.runtimeDir, "external-slices", `${slice}.json`)

export async function externalSlice(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  slice: number,
): Promise<ExternalSlice | null> {
  const path = receiptPath(task, slice)
  if (!(await ctx.fs.exists(path))) return null
  return JSON.parse(await ctx.fs.readFile(path)) as ExternalSlice
}

export async function externalSlices(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<ExternalSlice[]> {
  const dir = join(task.runtimeDir, "external-slices")
  if (!(await ctx.fs.exists(dir))) return []
  const numbers = (await ctx.fs.readdir(dir))
    .filter((name) => /^\d+\.json$/.test(name))
    .map((name) => Number(name.slice(0, -5)))
    .sort((a, b) => a - b)
  return (
    await Promise.all(numbers.map((slice) => externalSlice(ctx, task, slice).catch(() => null)))
  ).filter((receipt) => receipt !== null)
}
