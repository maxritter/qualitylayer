import type { Ctx } from "../../ctx.ts"
import { baseWhenOn, suggestedBranch } from "../git/branch.ts"
import { currentBranch } from "../git/repo.ts"
import { reviewDestination } from "../integrations/review-destination.ts"
import { shellQuote } from "../shell.ts"
import type { Task } from "../task/store.ts"
import { readRecord } from "./landing-record.ts"
import { pullRequestBodyFile } from "./pr-body.ts"
import { publicTitle } from "./publish-text.ts"
import { ghInstalled } from "./pull-request-run.ts"

/** The branch's head is on a remote: a teammate can read it there. */
export async function branchPushed(ctx: Ctx, task: Pick<Task, "repoRoot">): Promise<boolean> {
  const remote = await ctx.git.run(task.repoRoot, ["branch", "-r", "--contains", "HEAD"])
  return remote.code === 0 && remote.stdout.trim() !== ""
}

/** The address that opens a pull request for `branch` on the origin's host, when the host is GitHub. */
export async function compareUrl(
  ctx: Ctx,
  task: Pick<Task, "repoRoot">,
  branch: string,
): Promise<string | null> {
  const remote = await ctx.git.run(task.repoRoot, ["remote", "get-url", "origin"])
  if (remote.code !== 0) return null
  const found = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(remote.stdout.trim())
  if (found === null) return null
  const ref = branch.split("/").map(encodeURIComponent).join("/")
  return `https://github.com/${found[1]}/${found[2]}/compare/${ref}?expand=1`
}

/**
 * What the author runs by hand: push the branch, then open the pull request with the description's
 * file. Without `gh` the second line is the host's address to open it at, and where the file is.
 */
export function manualCommands(
  task: Pick<Task, "title">,
  branch: string,
  how: {
    gh: boolean
    descriptionFile: string
    compare: string | null
    /** The approved commit the branch still holds: it is pushed by its id, not the branch's tip. */
    approved?: string
  },
): string[] {
  const push =
    how.approved !== undefined
      ? `git push origin ${shellQuote(`${how.approved}:refs/heads/${branch}`)}`
      : `git push -u origin -- ${shellQuote(branch)}`
  if (how.gh) {
    return [
      push,
      `gh pr create --title ${shellQuote(task.title)} --body-file ${shellQuote(how.descriptionFile)}${how.approved !== undefined ? ` --head ${shellQuote(branch)}` : ""}`,
    ]
  }
  return [
    push,
    how.compare !== null
      ? `# Open ${how.compare} and paste the description from ${how.descriptionFile}`
      : `# Open a pull request for ${branch} on your host and paste the description from ${how.descriptionFile}`,
  ]
}

/**
 * Whether the branch still holds the commit the person approved: true, false (it was amended or
 * rebased since), or null when git cannot say.
 */
export async function branchHolds(
  ctx: Ctx,
  task: Pick<Task, "repoRoot">,
  branch: string,
  approved: string,
): Promise<boolean | null> {
  if (!/^[0-9a-f]{7,64}$/.test(approved)) return null
  try {
    const held = await ctx.git.run(
      task.repoRoot,
      ["merge-base", "--is-ancestor", approved, `refs/heads/${branch}`],
      { fresh: true },
    )
    return held.code === 0 ? true : held.code === 1 ? false : null
  } catch {
    return null
  }
}

/** `gh` opens the request: it is installed, and the push goes to no other forge. */
async function usesGh(ctx: Ctx, { repoRoot }: Task): Promise<boolean> {
  if (!ghInstalled(ctx)) return false
  const remote = await ctx.git.run(repoRoot, ["remote", "get-url", "--push", "origin"])
  return !["bitbucket", "gitlab"].includes(reviewDestination(remote.stdout.trim()).provider)
}

/** The same by hand while the approved files wait for a commit: only they go in, never on the base. */
async function commitAndPush(
  ctx: Ctx,
  task: Task,
  branch: string,
  files: string[],
  onBase: boolean,
): Promise<string[]> {
  const own = onBase ? suggestedBranch(task) : branch
  const paths = files.map(shellQuote).join(" ")
  const gh = await usesGh(ctx, task)
  const title = await publicTitle(ctx, task)
  return [
    ...(onBase ? [`git switch -c ${shellQuote(own)}`] : []),
    `git add -- ${paths}`,
    `git commit -m ${shellQuote(title)} -- ${paths}`,
    ...manualCommands({ title }, own, {
      gh,
      descriptionFile: await pullRequestBodyFile(ctx, task),
      compare: gh ? null : await compareUrl(ctx, task, own),
    }),
  ]
}

/** The commands for this task, read from the checkout: `gh`, the description's file, the origin's address. */
export async function commandsFor(ctx: Ctx, task: Task, branch: string): Promise<string[]> {
  const gh = await usesGh(ctx, task)
  // The approved commit as the closing bound it. While the branch holds it, the push names it; on
  // a branch rewritten since, the commands push the branch as it is, for the person to decide.
  const record = await readRecord(ctx, task).catch(() => null)
  const approved = record?.approvedHead
  const open = Object.keys(record?.change?.open ?? {})
  if (open.length > 0) return commitAndPush(ctx, task, branch, open, record?.base === branch)
  const held = approved !== undefined && (await branchHolds(ctx, task, branch, approved)) === true
  return manualCommands({ title: await publicTitle(ctx, task) }, branch, {
    gh,
    descriptionFile: await pullRequestBodyFile(ctx, task),
    compare: gh ? null : await compareUrl(ctx, task, branch),
    ...(held ? { approved } : {}),
  })
}

/**
 * Why this checkout cannot open the task's pull request, or null: the push sends the checkout's
 * HEAD, so HEAD must be the branch the task was started on.
 */
export function wrongBranch(task: Pick<Task, "branch">, branch: string | null): string | null {
  if (task.branch === undefined || branch === task.branch) return null
  return `This task was started on ${task.branch}; the checkout is ${branch === null ? "on no branch" : `on ${branch}`}`
}

/**
 * Whether the approval can open the pull request here, as the Review card's Approve menu decides
 * it: `gh` is installed and the checkout is on the task's own branch, which is not the base.
 */
export async function pullRequestPossible(ctx: Ctx, task: Task): Promise<boolean> {
  if (!ghInstalled(ctx)) return false
  const branch = await currentBranch(ctx, task.repoRoot)
  if (branch === null || wrongBranch(task, branch) !== null) return false
  return (await baseWhenOn(ctx, task)) === null
}
