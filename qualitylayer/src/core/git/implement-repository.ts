import { realpath } from "node:fs/promises"
import { isAbsolute, join, resolve } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { sectionText } from "../docs/build-log.ts"
import { folderDoc } from "../docs/names.ts"
import { proseLines } from "../docs/rules/types.ts"
import { type RepoRef, repoIdFrom } from "../paths.ts"
import { reconcile } from "../task/reconcile.ts"
import type { Task } from "../task/store.ts"
import { existingSliceCommit } from "./slice-commit.ts"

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

/** Extract approved additional repository roots from a Plan's Scope (`### In scope`, excluding Out of scope). */
export function approvedRepositoriesFromPlan(plan: string): string[] {
  const scope = proseLines(sectionText(plan, "Scope").replace(/<!--[\s\S]*?(?:-->|$)/g, ""))
    .map(({ text }) => text)
    .join("\n")
  const inScopeMatch = scope.split(/^### In scope[ \t]*$/m)[1]
  const section =
    inScopeMatch !== undefined
      ? (inScopeMatch.split(/^### /m)[0] ?? "")
      : (scope.split(/^### Out of scope[ \t]*$/m)[0] ?? "")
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
    return refused(`${root} is not named as a Repository in the approved Plan’s Scope.`)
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

/** Record a manual commit without changing either checkout or the primary release ledger. */
export async function registerExternalSlice(
  ctx: Ctx,
  task: Task,
  input: { slice: number; files: string[]; path: string; hash: string },
): Promise<Result<ExternalSlice>> {
  const { slice, files, path, hash } = input
  await ctx.fs.mkdir(join(task.runtimeDir, "external-slices"))
  await ctx.fs.assertSafeDirectory?.(join(task.runtimeDir, "external-slices"))
  return ctx.fs.withLock(join(task.runtimeDir, "external-slices.lock"), async () => {
    const repo = await implementRepository(ctx, task, path)
    if (!repo.ok) return repo
    const found = await existingSliceCommit(repo.data.root, hash, files, true)
    if (!found.ok) return found
    const previous = await externalSlice(ctx, task, slice)
    if (previous && (previous.repository !== repo.data.root || previous.repoId !== repo.data.id))
      return err({
        code: "bad_args",
        message: `Slice ${slice} already has a receipt in ${previous.repository}.`,
      })
    if (previous?.commit === found.data.commit) return ok(previous)
    if (previous) {
      const ancestry = await ctx.git.run(repo.data.root, [
        "merge-base",
        "--is-ancestor",
        previous.commit,
        "HEAD",
      ])
      if (ancestry.code !== 1)
        return err({
          code: "bad_args",
          message: `Slice ${slice} already records ${previous.commit.slice(0, 9)} on this checkout’s history.`,
        })
    }
    const receipt = { slice, repository: repo.data.root, repoId: repo.data.id, ...found.data }
    await ctx.fs.atomicWrite(receiptPath(task, slice), `${JSON.stringify(receipt)}\n`, {
      followSymlink: false,
    })
    return ok(receipt)
  })
}
