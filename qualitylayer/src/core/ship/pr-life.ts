// The pull request after the approval, until it is merged. Reading it keeps its last known state with
// the task (`pr-record.ts`); this module closes the task once when the merge is seen, lets the person
// leave what waits for now (`pr-life-view.ts` says what does), and pushes the fix on their click. QualityLayer never pushes or merges by itself.

import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { currentBranch, headSha } from "../git/repo.ts"
import { appendEvent, readEvents, type Task } from "../task/store.ts"
import { askingGit, forgetGit } from "./person-git.ts"
import { askingOf } from "./pr-asking.ts"
import { isBeside } from "./pr-beside.ts"
import { askedPath, branchTip, keptTime, leftPath, unpushedCommits } from "./pr-life-state.ts"
import { type PullRequestRecord, readPullRequestRecord } from "./pr-record.ts"
import { ghInstalled, pullRequestOf, readHere, storedUrl, wrongBranch } from "./pull-request.ts"
import { goesNow, pushShown } from "./push-target.ts"

export { commitsAhead, lacksApproved } from "./pr-life-state.ts"
export type { PullRequestRecord }
export { readPullRequestRecord }

const bad = (message: string) => ({ code: "bad_args" as const, message })

/** Leave what waits now: the pull request asks again only when a new thread, a new failing check or a new request comes. */
export async function leavePullRequest(ctx: Ctx, task: Task): Promise<Result<null>> {
  const record = await readPullRequestRecord(ctx, task)
  const signature = record === null ? "" : (await askingOf(ctx, task, record)).signature
  if (record?.state !== "open" && signature === "")
    return err(bad("This task has no open pull request."))
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.atomicWrite(
    leftPath(task),
    `${JSON.stringify({ signature, at: ctx.clock.now() })}\n`,
  )
  return ok(null)
}

/**
 * When what waits began to wait: the first read that saw it, kept until something else asks, with
 * the commit the task's branch was at then, so a fix is told from what was committed before.
 */
async function noteAsking(ctx: Ctx, task: Task, record: PullRequestRecord): Promise<void> {
  if (record.state === "closed") return
  const { signature } = await askingOf(ctx, task, record)
  if (signature === "" || (await keptTime(ctx, askedPath(task), signature)) !== null) return
  const tip = await branchTip(ctx, task)
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.atomicWrite(
    askedPath(task),
    `${JSON.stringify({ signature, at: ctx.clock.now(), ...(tip !== "" ? { tip } : {}) })}\n`,
  )
}

/** The merge is on the task's record once: the first read that sees it appends `task_merged`. */
async function recordMerged(ctx: Ctx, task: Task, record: PullRequestRecord): Promise<void> {
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.withLock(join(task.runtimeDir, "task-merged.lock"), async () => {
    if ((await readEvents(ctx, task)).some((e) => e.event === "task_merged")) return
    await appendEvent(ctx, task, {
      event: "task_merged",
      url: record.url,
      number: record.number,
      base: record.base,
    })
  })
}

/**
 * Read the pull request now (the cache is skipped) and keep it with the task; a merge is recorded. Null when nothing here reads that host: it is not followed, and the
 * task is as the approval left it.
 */
export async function followPullRequest(ctx: Ctx, task: Task): Promise<PullRequestRecord | null> {
  const url = await storedUrl(ctx, task)
  if (url === null ? !ghInstalled(ctx) : !readHere(ctx, url)) return null
  await pullRequestOf(ctx, task, true)
  return recordSeen(ctx, task)
}

/**
 * What every read of the pull request does once it kept the record, whoever made the read (the poll,
 * the task's page, the agent's `next`, a triage): a merge goes on the task's record once, and when
 * something began to wait is kept. Both are safe to repeat.
 */
export async function recordSeen(ctx: Ctx, task: Task): Promise<PullRequestRecord | null> {
  const record = await readPullRequestRecord(ctx, task)
  if (record?.state === "merged" && !isBeside(task)) await recordMerged(ctx, task, record)
  if (record !== null) await noteAsking(ctx, task, record)
  return record
}

/** Why the checkout's branch is not the one the pull request comes from, or null when it is. */
function otherBranch(task: Task, record: PullRequestRecord, branch: string | null): string | null {
  const wrong = wrongBranch(task, branch)
  if (wrong !== null) return `${wrong}. Check ${task.branch} out first.`
  if (task.branch === undefined && record.branch !== "" && branch !== record.branch)
    return `The pull request comes from ${record.branch}. Nothing was pushed: check it out first.`
  return null
}

async function checkPushTarget(
  ctx: Ctx,
  task: Task,
): Promise<Result<{ record: PullRequestRecord; branch: string }>> {
  const record = await readPullRequestRecord(ctx, task)
  if (record === null) return err(bad("This task has no pull request to push a fix to."))
  if (record.state !== "open")
    return err(bad(`The pull request is ${record.state}; nothing to push to.`))
  const branch = await currentBranch(ctx, task.repoRoot)
  const other = otherBranch(task, record, branch)
  if (other !== null || branch === null)
    return err(bad(other ?? "The checkout is on no branch; check one out first."))
  return ok({ record, branch })
}

/** The commit a push of the fix sends: the one the card showed, or why there is nothing to send. */
async function fixHead(
  ctx: Ctx,
  task: Task,
  { record, branch }: { record: PullRequestRecord; branch: string },
  shown: unknown,
): Promise<Result<string>> {
  const unpushed = await unpushedCommits(ctx, task, record.head)
  if (unpushed !== null && unpushed.length === 0)
    return err(bad(`Nothing to push: ${branch} has no commit that its remote branch lacks.`))
  const head = await headSha(ctx, task.repoRoot)
  if (head === null || head !== shown)
    return err(
      bad(
        `${branch} moved since this card was read. Nothing was pushed: look at the commits again.`,
      ),
    )
  return ok(head)
}

/**
 * Push the task's branch to its remote on the person's click, after a fix: exactly the commits the card
 * named, to the place it named (`shown`). The checkout must be on the task's branch, and the pull
 * request must still be open. It is read again afterwards, so its checks start showing.
 */
export async function pushFix(
  served: Ctx,
  task: Task,
  shown: { head?: unknown; to?: unknown },
): Promise<Result<{ branch: string; pr: PullRequestRecord | null }>> {
  const ctx = askingGit(served)
  const target = await checkPushTarget(ctx, task)
  if (!target.ok) return target
  const { record, branch } = target.data
  const fix = await fixHead(ctx, task, target.data, shown.head)
  if (!fix.ok) return fix
  const sent = await pushShown(ctx, task.repoRoot, { commit: fix.data, branch, to: shown.to })
  forgetGit(served)
  if (sent.moved !== null)
    return err(
      bad(
        `The place this goes to changed since this card was read. Nothing was pushed. ${goesNow(sent.moved)}`,
      ),
    )
  if (sent.pushed.code !== 0) return err(bad(`git push failed: ${sent.pushed.said}`))
  await appendEvent(ctx, task, { event: "fix_pushed", branch, url: record.url })
  return ok({ branch, pr: await followPullRequest(ctx, task) })
}
