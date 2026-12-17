import type { Ctx } from "../../ctx.ts"
import { shellQuote } from "../shell.ts"
import { readmeFrontmatter, type Task } from "../task/store.ts"
import { buildBase, effectiveBase } from "./base.ts"
import { commitId } from "./review-worktrees.ts"

export type VerifyRange = { base: string; head: string; commits: string[] }
export type WorkingTreeDiffSummary = {
  base: string | null
  head: string | null
  committed: string[]
  working: string[]
  untracked: string[]
  allFiles: string[]
}
export const verifyPaths = [".", ":(exclude)docs/plans/**"]

export async function defaultVerifyBase(
  ctx: Ctx,
  repoRoot: string,
  task: Task | null,
): Promise<string | null> {
  if (task !== null) {
    const taskBase = await buildBase(ctx, task).catch(() => null)
    if (taskBase) return taskBase
  }
  for (const ref of ["origin/main", "main", "origin/master", "master"]) {
    const merged = await ctx.git.run(repoRoot, ["merge-base", "HEAD", ref], { fresh: true })
    if (merged.code === 0 && merged.stdout.trim() !== "") return merged.stdout.trim()
  }
  return null
}

async function resolveVerifyBase(ctx: Ctx, task: Task, head: string): Promise<string | null> {
  const fm = await readmeFrontmatter(ctx, task)
  if (typeof fm.base !== "string" || !/^[a-f0-9]{7,64}$/.test(fm.base)) return null
  const base = await effectiveBase(ctx, task.repoRoot, fm, head)
  if (!base || !commitId.test(base)) return null
  const ancestor = await ctx.git.run(task.repoRoot, ["merge-base", "--is-ancestor", base, head])
  return ancestor.code === 0 ? base : null
}

async function listVerifyCommits(
  ctx: Ctx,
  repoRoot: string,
  base: string,
  head: string,
): Promise<string[] | null> {
  const list = await ctx.git.run(repoRoot, ["rev-list", "--reverse", `${base}..${head}`], {
    maxOutputBytes: 256 * 1024,
  })
  if (list.code !== 0) return null
  const commits = list.stdout.split("\n").filter(Boolean)
  return commits.every((sha) => commitId.test(sha)) ? commits : null
}

/**
 * The committed range for Verify and Review, without foreign-commit policing. Working-tree edits
 * and untracked files are always inspected alongside `base...HEAD`.
 */
export async function verifyRange(
  ctx: Ctx,
  task: Task,
  head: string | undefined,
  _explicitlySelected = false,
): Promise<VerifyRange | null> {
  if (!head || !commitId.test(head)) return null
  const base = await resolveVerifyBase(ctx, task, head)
  if (!base) return null
  const commits = await listVerifyCommits(ctx, task.repoRoot, base, head)
  if (!commits) return null
  return { base, head, commits }
}

export function verifyDiffArgs(range: Pick<VerifyRange, "base" | "head">, files?: string[]) {
  const revSpec = range.base === range.head ? range.base : `${range.base}...${range.head}`
  return verifyPatchArgs(revSpec, files)
}

export function verifyPatchArgs(revSpec: string, files?: string[]) {
  const paths = files?.map((file) => `:(literal)${file}`) ?? verifyPaths
  return [
    "diff",
    "--no-color",
    "--no-ext-diff",
    "--textconv",
    "--no-renames",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    revSpec,
    "--",
    ...paths,
  ]
}

export const verifyDiffCommand = (range: VerifyRange) =>
  `git ${verifyDiffArgs(range).map(shellQuote).join(" ")}`

/** Keep a failed inventory distinct from an empty one when writing the review patch. */
export async function verifyTrackedPaths(
  ctx: Ctx,
  repo: string,
  revision: string,
  paths = verifyPaths,
) {
  const result = await ctx.git.run(
    repo,
    ["diff", "--no-renames", "--name-only", "-z", revision, "--", ...paths],
    { maxOutputBytes: 1024 * 1024, fresh: true },
  )
  return result.code === 0 ? result.stdout.split("\0").filter(Boolean) : null
}

export async function verifyUntrackedPaths(ctx: Ctx, repo: string, paths = verifyPaths) {
  const result = await ctx.git.run(
    repo,
    ["ls-files", "--others", "--exclude-standard", "-z", "--", ...paths],
    { fresh: true },
  )
  return result.code === 0
    ? result.stdout
        .split("\0")
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b))
    : null
}

/** Complete changed file inventory across git diff <base>...HEAD, staged/unstaged working tree, and untracked files. */
export async function workingTreeDiffSummary(
  ctx: Ctx,
  repoRoot: string,
  base?: string | null,
): Promise<WorkingTreeDiffSummary> {
  const headRun = await ctx.git.run(repoRoot, ["rev-parse", "HEAD"], { fresh: true })
  const head = headRun.code === 0 ? headRun.stdout.trim() || null : null
  const committed =
    base && head ? ((await verifyTrackedPaths(ctx, repoRoot, `${base}...${head}`)) ?? []) : []
  const working = head ? ((await verifyTrackedPaths(ctx, repoRoot, "HEAD")) ?? []) : []
  const untracked = (await verifyUntrackedPaths(ctx, repoRoot)) ?? []
  const allFiles = [...new Set([...committed, ...working, ...untracked])].sort((a, b) =>
    a.localeCompare(b),
  )
  return { base: base ?? null, head, committed, working, untracked, allFiles }
}

/** Changed paths for Verify and Review: committed <base>...HEAD plus working-tree edits and untracked files. */
export async function verifyChangedPaths(ctx: Ctx, task: Task, range: VerifyRange) {
  const summary = await workingTreeDiffSummary(ctx, task.repoRoot, range.base)
  return summary.allFiles
}
