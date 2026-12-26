// Computing build scopes and writing change diffs for build and verification review briefs.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { REVIEWS_DIR } from "../docs/names.ts"
import { taskChange } from "../git/task-change.ts"
import { type TaskCommitDiff, taskCommitDiff, taskDiffArgs } from "../git/task-diff.ts"
import {
  type VerifyRange,
  verifyPatchArgs,
  verifyTrackedPaths,
  verifyUntrackedPaths,
} from "../git/verify-range.ts"
import { shellQuote } from "../shell.ts"
import type { Task } from "../task/store.ts"
import { codeDiff } from "../verification.ts"

/** Paths handed to one git call, so a huge change stays under the command line's limit. */
const PATHS_PER_CALL = 200

/** The finished slices a build review reads, and the files their cards name. */
export type BuildScope = { slices: number[]; files: string[] }

const buildScopePath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "review-build-scope.json")

/** Keep the scope the build review was started for, so its brief reads those slices and no others. */
export async function recordBuildScope(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  scope: BuildScope,
): Promise<void> {
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.atomicWrite(buildScopePath(task), `${JSON.stringify(scope)}\n`)
}

export async function readBuildScope(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<BuildScope | null> {
  try {
    const parsed = JSON.parse(await ctx.fs.readFile(buildScopePath(task))) as Partial<BuildScope>
    if (!Array.isArray(parsed.files) || !Array.isArray(parsed.slices)) return null
    return {
      slices: parsed.slices.filter((n): n is number => typeof n === "number"),
      files: parsed.files.filter((f): f is string => typeof f === "string"),
    }
  } catch {
    return null
  }
}

type Patch = { paths: string[]; text: string }

/** Read exactly the inventoried paths, using Git's text filters for tracked files. */
async function diffOf(
  ctx: Ctx,
  repo: string,
  range: string,
  files: { tracked: string[]; untracked?: Iterable<string>; owned?: TaskCommitDiff | null },
): Promise<Patch | null> {
  const { tracked, untracked = [], owned } = files
  const paths = [...tracked]
  let text = ""
  for (let i = 0; i < tracked.length; i += PATHS_PER_CALL) {
    const batch = tracked.slice(i, i + PATHS_PER_CALL)
    const args = owned ? taskDiffArgs(owned.commits, batch) : verifyPatchArgs(range, batch)
    const result = await ctx.git.run(repo, args, { fresh: true })
    if (result.code !== 0) return null
    text += result.stdout
  }
  for (const path of untracked) {
    const result = await ctx.git.run(
      repo,
      ["diff", "--no-index", "--no-color", "--no-ext-diff", "--", "/dev/null", path],
      { fresh: true },
    )
    if (result.code !== 0 && result.code !== 1) return null
    paths.push(path)
    text += result.stdout
  }
  return { paths, text }
}

async function buildPatch(
  ctx: Ctx,
  repo: string,
  range: string,
  files: string[],
): Promise<Patch | null> {
  const changed = new Set<string>()
  const untracked = new Set<string>()
  for (let i = 0; i < files.length; i += PATHS_PER_CALL) {
    const slice = files.slice(i, i + PATHS_PER_CALL)
    const tracked = await verifyTrackedPaths(ctx, repo, range, slice)
    const fresh = await verifyUntrackedPaths(ctx, repo, slice)
    if (!tracked || !fresh) return null
    for (const path of tracked) changed.add(path)
    for (const path of fresh) untracked.add(path)
  }
  return diffOf(ctx, repo, range, { tracked: [...changed], untracked })
}

/** A path may have both a committed patch and a local delta. Count it once, but keep both. */
async function verifyPatch(
  ctx: Ctx,
  task: Task,
  range: string,
  options: { recoveryHead?: string; owned: TaskCommitDiff | null },
): Promise<Patch | null> {
  const repo = task.repoRoot
  const { recoveryHead, owned } = options
  const paths = owned?.files ?? (await verifyTrackedPaths(ctx, repo, range))
  if (!paths) return null
  const committed = await diffOf(ctx, repo, range, { tracked: paths, owned })
  if (!committed || recoveryHead) return committed

  const working = await verifyTrackedPaths(ctx, repo, "HEAD")
  const untracked = await verifyUntrackedPaths(ctx, repo)
  if (!working || !untracked) return null
  const others = new Set((await taskChange(ctx, task, range.split("...")[0] ?? null)).others)
  const local = await diffOf(ctx, repo, "HEAD", {
    tracked: working.filter((path) => !others.has(path)),
    untracked: untracked.filter((path) => !others.has(path)),
  })
  if (!local) return null
  return {
    paths: [...new Set([...committed.paths, ...local.paths])],
    text: committed.text + local.text,
  }
}

export async function changeSection(
  ctx: Ctx,
  task: Task,
  range: string,
  options: { scope?: BuildScope; recoveryHead?: string; candidate?: VerifyRange | null } = {},
): Promise<string> {
  const { scope, recoveryHead, candidate } = options
  const name = scope !== undefined ? "build" : "verify"
  const owned =
    scope === undefined && !recoveryHead && !candidate ? await taskCommitDiff(ctx, task) : null
  const revision = candidate ? `${candidate.base}...${candidate.head}` : range
  const patch = scope
    ? await buildPatch(ctx, task.repoRoot, range, scope.files)
    : await verifyPatch(ctx, task, revision, { recoveryHead, owned })
  if (!patch) {
    const command = scope
      ? `git diff ${range} -- ${scope.files.map(shellQuote).join(" ")}`
      : (owned?.command ?? codeDiff(revision))
    const local =
      scope || recoveryHead
        ? ""
        : ` Also check \`${codeDiff("HEAD")}\` and untracked files with \`git ls-files --others --exclude-standard -- . ':(exclude)docs/plans/**'\`.`
    return `## The change\n\nRun \`${command}\` in \`${task.repoRoot}\` to see it.${local}`
  }
  const { paths, text } = patch
  if (scope !== undefined && paths.length === 0)
    return "## The change\n\nThe files of the finished slices show no change against the build's base."
  const folder = join(task.dir, REVIEWS_DIR)
  await ctx.fs.mkdir(folder)
  const file = join(
    folder,
    recoveryHead ? `candidate-${recoveryHead}-change.diff` : `${name}-change.diff`,
  )
  await ctx.fs.writeFile(file, text)
  return `## The change\n\nThe change is written to \`${file}\` (${paths.length} file${paths.length === 1 ? "" : "s"}).`
}
