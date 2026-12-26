// The finished change as a pull request on GitHub for its final review (Max, 11 Nov 2026: GitHub only, the
// person creates it in GitHub's own UI). `gate open final --via github` pushes the task's own branch and
// answers with GitHub's compare page, prefilled with a title and a short description ending in
// QualityLayer's marker line: the person creates the pull request there. QualityLayer then finds it by
// its branch and reads it: an approving review on the pushed commit, by someone other than the sender who
// can write to the repository, settles the gate as that named approver once no writer's request for
// changes is open. Comments stay on the pull request, whose page hands them to the agent when the person
// says so. Everything runs with the person's own git and gh login; nothing goes through a QualityLayer
// service.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { currentBranch, headSha } from "../git/repo.ts"
import { refused } from "../next/refusal.ts"
import { holdsWork, openFiles } from "../ship/approved-change.ts"
import { ensureDraftDescription } from "../ship/closing-record.ts"
import { commitsSince } from "../ship/landing-commits.ts"
import { isAncestor } from "../ship/landing-git.ts"
import { describeChange } from "../ship/pr-body.ts"
import type { PrFix } from "../ship/pr-words.ts"
import { commitsOf } from "../ship/publish-facts.ts"
import { nothingToPush } from "../ship/pull-request-open.ts"
import { goesNow, pushShown, pushTarget } from "../ship/push-target.ts"
import type { Task } from "../task/store.ts"
import {
  compareUrl,
  finalBase,
  finalBranchProblem,
  fitBody,
  preflight,
  standing,
} from "./approval-git.ts"
import { failed, GH, git, MAX_LINK, readSent, type Sent, writeSent } from "./approval-store.ts"

export { originUrl, requestFor } from "./approval-git.ts"
export { recordOutsideApproval } from "./approval-poll.ts"
export {
  linkOf,
  readSent,
  type Sent,
  viaOf,
} from "./approval-store.ts"

/** The change's description: the Verify page while it fits in a link, then how an approval counts. */
async function finalBody(ctx: Ctx, task: Task, head: string, room: number): Promise<string> {
  await ensureDraftDescription(ctx, task)
  const page = (await describeChange(ctx, task)).trim()
  return fitBody(
    page,
    `---\n\nQualityLayer: an approving review here approves this commit.\n\nQualityLayer-Commit: ${head}`,
    room,
  )
}

/** Why the change cannot go to GitHub for its review as it stands, or null: read only. */
export async function sendProblem(ctx: Ctx, task: Task): Promise<string | null> {
  const problem = await finalBranchProblem(ctx, task)
  if (problem !== null) return `${problem}.`
  const head = await headSha(ctx, task.repoRoot)
  const base = await finalBase(ctx, task)
  return head === null || base === null ? null : nothingToSend(ctx, task, head, base)
}

/** Why a push now would leave the change, or a part of it, out: a review sees commits only. */
async function nothingToSend(
  ctx: Ctx,
  task: Task,
  head: string,
  base: string,
): Promise<string | null> {
  const files = await openFiles(ctx, task, await holdsWork(ctx, task, head))
  if (files.length === 1) return `${files[0]} is not committed yet, so a push would leave it out.`
  if (files.length > 1)
    return `${files.length} changed files are not committed yet, so a push would leave them out.`
  if (await nothingToPush(ctx, task, head, base))
    return `The branch holds no commit that ${base} lacks: there is nothing to review.`
  return null
}

/** What a click sends for the final review, and where: the App shows it, and the click is bound to it. */
export async function finalSend(ctx: Ctx, task: Task): Promise<PrFix | null> {
  const head = await headSha(ctx, task.repoRoot)
  const base = await finalBase(ctx, task)
  if (head === null || base === null) return null
  const { to: places, id: to } = await pushTarget(ctx, task.repoRoot)
  // What went out before is there already; the same commit again is named as it was the first time.
  const sent = await readSent(ctx, task)
  const later =
    sent !== null && sent.closed !== true && (await isAncestor(ctx, task.repoRoot, sent.head, head))
      ? await commitsSince(ctx, task.repoRoot, sent.head, head)
      : []
  const commits = later.length > 0 ? later : await commitsOf(ctx, task, { head, base })
  return { head, commits: commits.map(({ sha, subject }) => ({ sha, subject })), places, to }
}

const IN_APP = {
  what: "the person's approval in the App",
  move: "qualitylayer next",
}

type ReadyToSend = { sender: string; repo: string; base: string; branch: string; head: string }

/** What a final review would be sent from here, or why this checkout cannot send one now. */
async function readyToSend(
  ctx: Ctx,
  task: Task,
  shown: { head: unknown } | undefined,
): Promise<Result<ReadyToSend>> {
  const root = task.repoRoot
  const ready = await preflight(ctx, root)
  if (!ready.ok) return ready
  const { sender, repo } = ready.data
  const base = (await finalBase(ctx, task)) ?? ready.data.base
  const problem = await finalBranchProblem(ctx, task)
  const branch = await currentBranch(ctx, root)
  if (problem !== null || branch === null)
    return refused(
      `${problem ?? "The checkout is on no branch"}: the person approves it in the App.`,
      [
        ...(task.branch !== undefined && task.branch !== branch
          ? [{ what: "the task's branch", move: `git switch ${task.branch}` }]
          : []),
        IN_APP,
      ],
    )
  const head = (await git(ctx, root, ["rev-parse", "HEAD"])).stdout.trim()
  if (shown !== undefined && shown.head !== head)
    return refused(
      `${branch} moved since this was shown. Nothing was pushed: look at the commits again.`,
      [],
    )
  return ok({ sender, repo, base, branch, head })
}

/** Push the commit under review to the place that was shown, or say why nothing went out. */
async function pushForReview(
  ctx: Ctx,
  task: Task,
  { base, branch, head }: ReadyToSend,
  to: unknown,
): Promise<Result<null>> {
  const empty = await nothingToSend(ctx, task, head, base)
  if (empty !== null)
    return refused(empty, [
      { what: "the change committed", move: "commit the task's files when the person asks for it" },
      IN_APP,
    ])
  const sending = await pushShown(ctx, task.repoRoot, { commit: head, branch, to })
  if (sending.moved !== null)
    return refused(
      `The place this goes to changed since this was shown. Nothing was pushed. ${goesNow(sending.moved)}`,
      [],
    )
  const { code, said } = sending.pushed
  if (code !== 0)
    return failed(`${branch} could not be pushed to origin`, { code, stdout: "", stderr: said }, [
      { what: "push access to origin", move: `${GH.login}, or check the remote` },
      IN_APP,
    ])
  return ok(null)
}

/**
 * Send the change for its final review: push the commit the task's own branch is at and answer with
 * GitHub's compare page for it, the Verify page as its description. A change on the base branch has
 * none. `shown` is what the App's click was given for: anything else is not sent.
 */
export async function sendFinal(
  ctx: Ctx,
  task: Task,
  shown?: { head: unknown; to: unknown },
): Promise<Result<Sent>> {
  const ready = await readyToSend(ctx, task, shown)
  if (!ready.ok) return ready
  const { sender, repo, base, branch, head } = ready.data
  const to = shown === undefined ? (await pushTarget(ctx, task.repoRoot)).id : shown.to
  const previous = await readSent(ctx, task)
  const live = await standing(ctx, task)
  if (live !== null && live.head === head) return ok(live)
  const pushed = await pushForReview(ctx, task, ready.data, to)
  if (!pushed.ok) return pushed
  const link = compareUrl(repo, base, branch, task.title, "")
  const body = await finalBody(ctx, task, head, MAX_LINK - link.length)
  const sent: Sent = {
    version: 1,
    via: "github",
    compare: compareUrl(repo, base, branch, task.title, body),
    ...(live?.url !== undefined && live.number !== undefined
      ? { url: live.url, number: live.number }
      : {}),
    branch,
    base,
    head,
    sender,
    at: ctx.clock.now(),
    seen: previous?.seen ?? [],
  }
  await writeSent(ctx, task, sent)
  return ok(sent)
}
