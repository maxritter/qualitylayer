import { realpath } from "node:fs/promises"
import { isAbsolute, join, resolve } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { folderDoc } from "../docs/names.ts"
import { type RepoRef, repoIdFrom } from "../paths.ts"
import { shellQuote } from "../shell.ts"
import { reconcile } from "../task/reconcile.ts"
import type { Task } from "../task/store.ts"
import { recordOwnBranch } from "./branch.ts"
import {
  approvedRepositoriesFromPlan,
  placeRepository,
  readPlaces,
  taskBuiltIn,
} from "./repository-places.ts"

const refused = (message: string) => err({ code: "bad_args" as const, message })

async function resolveExtraCheckout(ctx: Ctx, task: Task, root: string): Promise<Result<RepoRef>> {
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

/** The named repository `root` belongs to: the folder itself, or one it is a worktree of. */
async function admittedCheckout(
  ctx: Ctx,
  task: Task,
  root: string,
): Promise<Result<{ named: string; repo: RepoRef }>> {
  const names = approvedRepositoriesFromPlan(
    await ctx.fs.readFile(join(task.dir, folderDoc("plan"))),
  )
  const unnamed = refused(
    `${root} is neither named as a Repository under In scope in the approved Plan’s Scope nor a worktree of one that is.`,
  )
  const found = await resolveExtraCheckout(ctx, task, root)
  if (!found.ok) return names.includes(root) ? found : unnamed
  const repo = found.data
  if (names.includes(root)) return ok({ named: root, repo })
  if (repo.id === task.repoId)
    return refused(
      `${root} is a worktree of the task’s own repository. When the code is built there, take the task there: cd ${shellQuote(root)} && qualitylayer build start --task ${task.slug}`,
    )
  for (const named of names) {
    if ((await ctx.git.commonDir(named)) !== repo.commonDir) continue
    const other = await taskBuiltIn(ctx, repo, task.slug)
    return other === null
      ? ok({ named, repo })
      : refused(`${root} is where another task, ${other}, is built.`)
  }
  return unnamed
}

/** An additional checkout; `base` is where its branch began, when it is a worktree of the named one. */
export type ExtraCheckout = RepoRef & { base?: string }

const APPROVED_KEEP_MS = 30_000
const approvedKnown = new Map<string, { at: number; checkouts: ExtraCheckout[] }>()

/**
 * Every additional repository the Plan's Scope names, at the checkout its work stands in, in any
 * stage: what the hooks record edits in and what Files and Review read. Resolution is kept briefly
 * so a polling page starts no Git process for it on every read.
 */
export async function approvedCheckouts(ctx: Ctx, task: Task): Promise<ExtraCheckout[]> {
  const plan = await ctx.fs.readFile(join(task.dir, folderDoc("plan"))).catch(() => "")
  const names = approvedRepositoriesFromPlan(plan)
  if (names.length === 0) return []
  const places = await readPlaces(ctx, task)
  const roots = [...new Set(names.map((name) => places[name] ?? name))].slice(0, 8)
  const key = JSON.stringify([task.repoRoot, roots])
  const known = approvedKnown.get(key)
  if (known && ctx.clock.now() - known.at < APPROVED_KEEP_MS) return known.checkouts
  const checkouts: ExtraCheckout[] = []
  for (const root of roots) {
    const resolved = await resolveExtraCheckout(ctx, task, root)
    if (!resolved.ok) continue
    const { base } = names.includes(root) ? {} : await recordOwnBranch(ctx, root)
    checkouts.push({ ...resolved.data, ...(base ? { base } : {}) })
  }
  if (approvedKnown.size >= 64) approvedKnown.clear()
  approvedKnown.set(key, { at: ctx.clock.now(), checkouts })
  return checkouts
}

/** The worktrees that hold the change of a second repository, each measured from its own base. */
export const secondChanges = async (ctx: Ctx, task: Task) =>
  (await approvedCheckouts(ctx, task)).flatMap(({ base, ...repo }) =>
    base ? [{ ...repo, base }] : [],
  )

/** What a reviewer reads beside the task's own checkout; null when the change is all there. */
export async function secondChangesSection(ctx: Ctx, task: Task): Promise<string | null> {
  const changes = await secondChanges(ctx, task).catch(() => [])
  if (changes.length === 0) return null
  const lines = changes.map(({ root, base }) => {
    const git = `git -C ${shellQuote(root)}`
    return `- \`${root}\`: \`${git} diff ${base}\`, and its new files, \`${git} ls-files --others --exclude-standard\``
  })
  return `## The change in the Plan's other repositories\n\nThe same change continues here. Review it with the rest:\n\n${lines.join("\n")}`
}

/**
 * An edit outside the checkouts known so far: in a worktree of a repository the Plan names it says
 * where that repository's work stands, until a check names another one.
 */
export async function placeByEdit(ctx: Ctx, task: Task, folder: string): Promise<void> {
  const root = await ctx.git.topLevel(folder)
  if (root === null || root === task.repoRoot) return
  const admitted = await admittedCheckout(ctx, task, root)
  if (!admitted.ok || admitted.data.named === root) return
  if ((await readPlaces(ctx, task))[admitted.data.named] === undefined)
    await placeRepository(ctx, task, admitted.data.named, admitted.data.repo)
}

/** The additional checkout the person's approved Scope authorizes; its work stands there from now on. */
export async function implementRepository(
  ctx: Ctx,
  task: Task,
  path: string,
): Promise<Result<RepoRef>> {
  if (task.stage !== "implement" && task.stage !== "verify")
    return refused("A second repository can be used while the task is in Implement or Verify.")
  if (!isAbsolute(path))
    return refused("--repo needs the absolute path of the additional checkout root.")
  const reconciled = await reconcile(ctx, task)
  if (!reconciled.ok) return reconciled
  const admitted = await admittedCheckout(ctx, task, resolve(path))
  if (!admitted.ok) return admitted
  const { named, repo } = admitted.data
  if (((await readPlaces(ctx, task))[named] ?? named) !== repo.root)
    await placeRepository(ctx, task, named, repo)
  return ok(repo)
}

// Until version 18: a card's commit in a second repository, as version 15 recorded it.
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

async function externalSlice(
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
