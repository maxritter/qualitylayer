import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { currentBranch } from "../git/repo.ts"
import type { Task } from "../task/store.ts"
import { isAncestor } from "./landing-git.ts"
import { readRecord } from "./landing-record.ts"
import { wrongBranch } from "./pull-request.ts"

export const leftPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "pull-request-left.json")

export const askedPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "pull-request-asked.json")

/**
 * When something first waited on the person and the commit the task's branch was at then (the note
 * `noteAsking` keeps; `tip` is "" in a note from before it was kept); null when nothing ever did.
 */
async function firstWaited(ctx: Ctx, task: Task): Promise<{ at: number; tip: string } | null> {
  try {
    const kept = JSON.parse(await ctx.fs.readFile(askedPath(task))) as {
      at?: unknown
      tip?: unknown
    }
    if (typeof kept.at !== "number") return null
    return { at: kept.at, tip: typeof kept.tip === "string" ? kept.tip : "" }
  } catch {
    return null
  }
}

/** The commit the task's branch is at now; "" when git cannot say. */
export async function branchTip(ctx: Ctx, task: Task): Promise<string> {
  const ref = task.branch ? `refs/heads/${task.branch}` : "HEAD"
  const tip = await ctx.git.run(task.repoRoot, [
    "rev-parse",
    "--verify",
    "--quiet",
    `${ref}^{commit}`,
  ])
  const sha = tip.stdout.trim()
  return tip.code === 0 && /^[0-9a-f]{40,64}$/.test(sha) ? sha : ""
}

/** A commit the remote branch lacks; `at` in seconds. */
export type Unpushed = { sha: string; at: number; subject: string }

/**
 * What the pull request's branch holds on its remote, as far as git here knows it: the commit GitHub
 * last named, and the remote branch as last pushed or fetched. An upstream that is another branch
 * (the base, a local one) says nothing about it and would hide commits the push sends.
 */
async function onTheRemote(ctx: Ctx, task: Task, head: string): Promise<string[]> {
  const cwd = task.repoRoot
  const named = async (args: string[]) => {
    const run = await ctx.git.run(cwd, args)
    return run.code === 0 ? run.stdout.trim() : ""
  }
  const branch = await currentBranch(ctx, cwd)
  const upstream = await named(["rev-parse", "--symbolic-full-name", "@{upstream}"])
  const tracked = upstream.startsWith("refs/remotes/") && upstream.endsWith(`/${branch}`)
  const refs = [head, tracked ? upstream : branch === null ? "" : `refs/remotes/origin/${branch}`]
  const known = refs.map((ref) =>
    ref === "" ? "" : named(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]),
  )
  return [...new Set(await Promise.all(known))].filter(Boolean)
}

/**
 * The commits the task's branch has and its remote branch lacks, newest first; null when git cannot
 * say. Without a remote branch to compare with, the pull request's own head stands in for it. With
 * `after`, only the commits that commit does not hold are listed.
 */
export async function unpushedCommits(
  ctx: Ctx,
  task: Task,
  head: string,
  after = "",
): Promise<Unpushed[] | null> {
  const not = after !== "" ? [`^${after}`] : []
  const format = "--format=%ct%x1f%H%x1f%s"
  const there = await onTheRemote(ctx, task, head)
  if (there.length === 0) return null
  const range = ["HEAD", ...there.map((ref) => `^${ref}`), ...not]
  const listed = await ctx.git.run(task.repoRoot, ["log", format, ...range])
  if (listed.code !== 0) return null
  return listed.stdout.split("\n").flatMap((line) => {
    const [at = "", sha = "", subject = ""] = line.split("\x1f")
    return Number(at) > 0 ? [{ sha, at: Number(at), subject }] : []
  })
}

async function unpushedCountSinceWaited(
  ctx: Ctx,
  task: Task,
  head: string,
  waited: { at: number; tip: string },
): Promise<number> {
  if (waited.tip !== "") {
    const since = await unpushedCommits(ctx, task, head, waited.tip)
    if (since !== null) return since.length
  }
  // A note from before the tip was kept, or a tip git no longer knows: the times decide.
  const made = await unpushedCommits(ctx, task, head)
  if (made === null || made.length === 0) return 0
  return Math.max(...made.map(({ at }) => at)) >= Math.floor(waited.at / 1000) ? made.length : 0
}

/**
 * The fix that waits for the push: commits on the task's branch that its remote branch lacks and
 * that were made after something first waited on the person. What the agent pushed itself when it
 * shipped is on the remote, and what was made before anything waited is no answer to it: the
 * closing commit of a pull request opened before the click made that commit first is one. Which
 * commits came after is told by the branch's commit kept with the note, as a commit's time has
 * only seconds and the closing commit can be made in the same second as the first read that saw
 * something wait. A task whose approval recorded its commit (the landing record) needs none of
 * that: its fix is every commit after the approved one that the remote lacks.
 */
export async function commitsAhead(ctx: Ctx, task: Task, head: string): Promise<number> {
  if (wrongBranch(task, await currentBranch(ctx, task.repoRoot)) !== null) return 0
  // The approval names its commit: the pull request is opened with that commit alone, so what the
  // branch holds beyond it and the remote lacks was made after the approval and waits for the
  // person's push, whether or not anything of the pull request ever waited on them.
  const approved = (await readRecord(ctx, task).catch(() => null))?.approvedHead
  if (approved !== undefined) {
    const since = await unpushedCommits(ctx, task, head, approved)
    if (since !== null) return since.length
  }
  const waited = await firstWaited(ctx, task)
  return waited === null ? 0 : unpushedCountSinceWaited(ctx, task, head, waited)
}

/** Whether the open request is known to lack the commit the person approved, as nothing pushed it yet. */
export async function lacksApproved(ctx: Ctx, task: Task, head: string): Promise<boolean> {
  if (wrongBranch(task, await currentBranch(ctx, task.repoRoot)) !== null) return false
  const approved = (await readRecord(ctx, task).catch(() => null))?.approvedHead
  if (!approved) return false
  const missing = await unpushedCommits(ctx, task, head)
  if (!missing?.some(({ sha }) => sha === approved)) return false
  // A branch squashed or rebased there holds the change under another commit.
  const there = await onTheRemote(ctx, task, head)
  const behind = there.map((commit) => isAncestor(ctx, task.repoRoot, commit, approved))
  return (await Promise.all(behind)).every(Boolean)
}

/** The signature a small file of the task's runtime folder holds, and its time; null when it holds another or none. */
export async function keptTime(ctx: Ctx, path: string, signature: string): Promise<number | null> {
  try {
    const kept = JSON.parse(await ctx.fs.readFile(path)) as { signature?: unknown; at?: unknown }
    return kept.signature === signature && typeof kept.at === "number" ? kept.at : null
  } catch {
    return null
  }
}
