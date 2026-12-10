import type { Ctx } from "../../ctx.ts"
import { shellQuote } from "../shell.ts"
import { readmeFrontmatter, type Task } from "../task/store.ts"
import { effectiveBase } from "./base.ts"
import { untrackedFiles } from "./repo.ts"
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
  const paths = files?.map((file) => `:(literal)${file}`) ?? verifyPaths
  const revSpec = range.base === range.head ? range.base : `${range.base}...${range.head}`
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

/** Complete changed file inventory across git diff <base>...HEAD, staged/unstaged working tree, and untracked files. */
export async function workingTreeDiffSummary(
  ctx: Ctx,
  repoRoot: string,
  base?: string | null,
): Promise<WorkingTreeDiffSummary> {
  const headRun = await ctx.git.run(repoRoot, ["rev-parse", "HEAD"], { fresh: true })
  const head = headRun.code === 0 ? headRun.stdout.trim() || null : null
  const committedRun =
    base && head
      ? await ctx.git.run(
          repoRoot,
          ["diff", "--no-renames", "--name-only", "-z", `${base}...${head}`, "--", ...verifyPaths],
          { maxOutputBytes: 1024 * 1024, fresh: true },
        )
      : { code: 0, stdout: "" }
  const workingRun = head
    ? await ctx.git.run(
        repoRoot,
        ["diff", "--no-renames", "--name-only", "-z", "HEAD", "--", ...verifyPaths],
        { maxOutputBytes: 1024 * 1024, fresh: true },
      )
    : { code: 0, stdout: "" }
  const rawUntracked = (await untrackedFiles(ctx, repoRoot)) ?? []
  const committed = committedRun.code === 0 ? committedRun.stdout.split("\0").filter(Boolean) : []
  const working = workingRun.code === 0 ? workingRun.stdout.split("\0").filter(Boolean) : []
  const untracked = rawUntracked.filter((path) => !path.startsWith("docs/plans/"))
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
