import type { Ctx } from "../../ctx.ts"

export type TaskCommitOptions = { since?: string; until?: string; history?: "report" | "browse" }

export class TaskReviewHistoryError extends Error {
  constructor(commits: readonly string[]) {
    const names = commits
      .slice(0, 8)
      .map((sha) => sha.slice(0, 12))
      .join(", ")
    super(
      `Task review ${commits.length === 1 ? "commit" : "commits"} ${names} ${commits.length === 1 ? "is" : "are"} not on the candidate's history. ` +
        "Inspect the rewritten commits. Run `qualitylayer done` for a fresh full-working-tree review without committed-source ownership. Earlier verification remains historical.",
    )
  }
}

export async function resolveCommit(ctx: Ctx, root: string, ref: string, fresh: boolean) {
  const result = await ctx.git.run(
    root,
    ["rev-parse", "--verify", `${ref}^{commit}`],
    fresh ? { fresh: true } : undefined,
  )
  const commit = result.stdout.trim()
  return result.code === 0 && /^[a-f0-9]{40,64}$/.test(commit) ? commit : null
}

type CommitDisposition =
  | { kind: "include"; commit: string }
  | { kind: "skip"; current: boolean }
  | { kind: "stale"; commit: string }
  | { kind: "unavailable"; sha: string }

async function isAtOrBefore(ctx: Ctx, root: string, commit: string, since: string) {
  const earlier = await ctx.git.run(root, ["merge-base", "--is-ancestor", commit, since])
  if (earlier.code === 0) return true
  if (earlier.code !== 1) throw new Error("Task review's earlier boundary is unavailable")
  return false
}

async function classifyCommit(
  ctx: Ctx,
  root: string,
  sha: string,
  head: string,
  options: TaskCommitOptions,
): Promise<CommitDisposition> {
  const browse = options.history === "browse"
  const commit = await resolveCommit(ctx, root, sha, browse)
  if (commit === null) {
    if (!browse) throw new Error(`Task review commit ${sha} is unavailable`)
    return { kind: "unavailable", sha }
  }
  const ancestor = await ctx.git.run(root, ["merge-base", "--is-ancestor", commit, head])
  if (ancestor.code !== 0) {
    if (options.until && ancestor.code === 1) return { kind: "skip", current: false }
    if (ancestor.code !== 1) throw new Error(`Task review cannot inspect commit ${sha}`)
    if (options.history === undefined) throw new TaskReviewHistoryError([commit])
    return { kind: "stale", commit }
  }
  if (options.since && (await isAtOrBefore(ctx, root, commit, options.since)))
    return { kind: "skip", current: true }
  return { kind: "include", commit }
}

export async function classifyCommits(
  ctx: Ctx,
  root: string,
  recorded: string[],
  head: string,
  options: TaskCommitOptions,
) {
  const commits: string[] = []
  const stale = new Set<string>()
  const unavailable = new Set<string>()
  let hasCurrent = false
  for (const sha of recorded) {
    const entry = await classifyCommit(ctx, root, sha, head, options)
    if (entry.kind === "unavailable") unavailable.add(entry.sha)
    else if (entry.kind === "stale") stale.add(entry.commit)
    else if (entry.kind === "skip") hasCurrent = hasCurrent || entry.current
    else {
      hasCurrent = true
      commits.push(entry.commit)
    }
  }
  return { commits, stale, unavailable, hasCurrent }
}

export async function inventoryCommits(ctx: Ctx, root: string, commits: string[], browse: boolean) {
  const readable: string[] = []
  const files = new Set<string>()
  const unavailable: string[] = []
  for (const sha of commits) {
    const listed = await ctx.git.run(root, [
      "diff-tree",
      "--root",
      "--no-commit-id",
      "--name-only",
      "--first-parent",
      "-r",
      "-z",
      sha,
    ])
    if (listed.code !== 0) {
      if (!browse) throw new Error(`Task review cannot inventory commit ${sha}`)
      unavailable.push(sha)
      continue
    }
    readable.push(sha)
    for (const file of listed.stdout.split("\0"))
      if (file && !file.startsWith("docs/plans/")) files.add(file)
    if (files.size > 4096) throw new Error("Task review exceeds its file inventory cap")
  }
  return { readable, files, unavailable }
}
