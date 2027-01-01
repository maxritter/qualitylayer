// The push behind an approval's pull request (pull-request.ts): exactly the approved commit, to the
// place the approval named, and the request opened for it.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { branchState } from "../git/branch.ts"
import type { Task } from "../task/store.ts"
import { readRecord } from "./landing-record.ts"
import { waitsForCommit } from "./landing-uncommitted.ts"
import { textToSend } from "./pr-pictures.ts"
import { requestTitle } from "./publish-text.ts"
import { branchHolds } from "./pull-request-commands.ts"
import { nothingToPush, openRequest } from "./pull-request-open.ts"
import { goesNow, type PushTarget, pushShown, pushTarget } from "./push-target.ts"

const bad = (message: string) => err({ code: "bad_args" as const, message })

/** The way on when an approval could not open the request itself. */
const IN_THE_APP = "Create pull request… in the App shows what goes where before it sends it."

/** What the person's approval covered: the commit, and the destination and branch its choice named. */
export type ApprovedPush = {
  head: string | undefined
  to: string | undefined
  branch?: string | null | undefined
}

async function verifyApprovedCommit(
  ctx: Ctx,
  task: Task,
  branch: string,
  approved: string,
): Promise<Result<true>> {
  const held = await branchHolds(ctx, task, branch, approved)
  const short = approved.slice(0, 7)
  if (held === false)
    return bad(
      `${branch} no longer holds the commit you approved (${short}): it was amended or rebased after your approval. Nothing was pushed.`,
    )
  if (held === null)
    return bad(
      `git could not tell whether ${branch} still holds the commit you approved (${short}). Nothing was pushed.`,
    )
  return ok(true)
}

const notNamed = (target: PushTarget) =>
  `The place this goes to is not the one your approval named. ${goesNow(target)} Nothing was pushed. ${IN_THE_APP}`

/** Why the branch would go out without the change: nothing of it is committed, or its base holds it. */
async function emptyPush(
  ctx: Ctx,
  task: Task,
  branch: string,
  approved: string,
): Promise<string | null> {
  const record = await readRecord(ctx, task)
  if (record !== null && waitsForCommit(record))
    return "The change is not committed yet, so nothing was pushed. Create pull request… in the App commits, pushes and opens it."
  const base = (await branchState(ctx, task)).base
  if (base === null) return null
  return (await nothingToPush(ctx, task, approved, base))
    ? `${branch} holds no commit ${base} lacks, so nothing was pushed.`
    : null
}

/**
 * Push the approved commit by its id, never whatever HEAD is at the push: commits made after the
 * approval stay local, where the task lists them as changes since the approval. Nothing goes out when
 * the branch no longer holds that commit, git cannot say, or the push would go somewhere else than the
 * choice named: the person decides. Nothing local is rewritten.
 */
async function pushApproved(
  ctx: Ctx,
  task: Task,
  branch: string,
  approved: string,
  { to, body }: { to: string | undefined; body: string },
): Promise<Result<{ target: PushTarget; body: string }>> {
  const verified = await verifyApprovedCommit(ctx, task, branch, approved)
  if (!verified.ok) return verified
  const target = await pushTarget(ctx, task.repoRoot)
  if (target.id !== to) return bad(notNamed(target))
  const empty = await emptyPush(ctx, task, branch, approved)
  if (empty !== null) return bad(empty)
  const change = { commit: approved, branch }
  const text = await textToSend(ctx, task, body, change, target)
  const sent = await pushShown(ctx, task.repoRoot, { ...change, to, beside: text.pictures })
  if (sent.moved !== null) return bad(notNamed(sent.moved))
  return sent.pushed.code === 0
    ? ok({ target, body: text.body })
    : bad(`git push failed: ${sent.pushed.said}`)
}

/**
 * Push what the person approved and open its pull request with this body: the address `gh` gives, or
 * null when it opened one without saying where. Nothing goes out when the approved commit is not on
 * record or the checkout is on another branch than the approval named.
 */
export async function pushAndOpen(
  ctx: Ctx,
  task: Task,
  body: string,
  branch: string,
  { head: approved, to, branch: named }: ApprovedPush,
): Promise<Result<string | null>> {
  if (!approved)
    return bad(`The commit you approved is not on record. Nothing was pushed. ${IN_THE_APP}`)
  if (named !== undefined && named !== branch)
    return bad(
      `The checkout is on ${branch}; your approval named ${named ?? "no branch"}. Nothing was pushed. ${IN_THE_APP}`,
    )
  const pushed = await pushApproved(ctx, task, branch, approved, { to, body })
  if (!pushed.ok) return pushed
  const { target, body: text } = pushed.data
  // A commit is no branch to track: the branch follows its remote as `-u` sets it, so the local
  // commits after the approved one read as ahead of it. Never fails the opening.
  await ctx.git
    .run(task.repoRoot, ["branch", `--set-upstream-to=origin/${branch}`, branch])
    .catch(() => undefined)
  const { host, project } = target.request
  const made = await openRequest(ctx, task, {
    title: await requestTitle(ctx, task),
    body: text,
    branch: target.headOf(branch),
    ...(host === "" ? {} : { repository: `${host}/${project}` }),
  })
  return made.ok
    ? ok(made.data.url)
    : bad(`gh could not open the pull request: ${made.error.message}`)
}
