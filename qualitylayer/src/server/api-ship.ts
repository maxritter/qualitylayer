import { approveChange, landingView, markMerged } from "../core/ship/landing.ts"
import { headUnder } from "../core/ship/landing-change.ts"
import { diffBetween, diffFromApproved } from "../core/ship/landing-diff.ts"
import { readRecord } from "../core/ship/landing-record.ts"
import { ownerOf, requestTask } from "../core/ship/pr-beside.ts"
import { handThread } from "../core/ship/pr-hand.ts"
import { holdRequest, liftHold } from "../core/ship/pr-hold.ts"
import { leavePullRequest, pushFix } from "../core/ship/pr-life.ts"
import { pullRequestLife } from "../core/ship/pr-life-view.ts"
import { readPullRequestRecord } from "../core/ship/pr-record.ts"
import { handSkipped } from "../core/ship/pr-wake.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { locate, refuseArchived } from "./api-projects.ts"
import { wakeTaskSession } from "./task-wake.ts"

export { openChosenPullRequest } from "./api-ship-open.ts"

const LANDING_DIFF_BYTES = 400 * 1024
const SCOPE_SHA256 = /^[a-f0-9]{64}$/

export async function postPush(ctx: Ctx, id: string, shown: { head?: unknown; to?: unknown } = {}) {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { task } = found.data
  if (task.stage !== "shipped")
    return err({ code: "bad_args", message: "Only a shipped task's pull request takes a fix." })
  const pushed = await pushFix(ctx, task, shown)
  if (!pushed.ok) return pushed
  return ok({
    pushed: true,
    branch: pushed.data.branch,
    pullRequest: await pullRequestLife(ctx, task),
  })
}

/** The task's own request, or the one beside it that `url` names. */
async function namedRequest(ctx: Ctx, id: string, url: unknown): Promise<Result<Task>> {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  return requestTask(ctx, found.data.task, typeof url === "string" ? url : undefined)
}

export async function postLeavePullRequest(ctx: Ctx, id: string, body: { url?: unknown } = {}) {
  const request = await namedRequest(ctx, id, body.url)
  if (!request.ok) return request
  const left = await leavePullRequest(ctx, request.data)
  return left.ok
    ? ok({ left: true, pullRequest: await pullRequestLife(ctx, ownerOf(request.data)) })
    : left
}

/** *Put on hold* with its reason, and *Lift the hold* with none: the person's own click. */
export async function postHoldPullRequest(
  ctx: Ctx,
  id: string,
  { url, reason }: { url?: unknown; reason?: unknown } = {},
) {
  const request = await namedRequest(ctx, id, url)
  if (!request.ok) return request
  const done =
    reason === undefined
      ? await liftHold(ctx, request.data, "person")
      : await holdRequest(ctx, request.data, { reason, by: "person" })
  return done.ok ? ok({ pullRequest: await pullRequestLife(ctx, ownerOf(request.data)) }) : done
}

/** What the agent was not woken about, such as a conflict: its session is told now, or once its turn ends. */
async function handRequest(ctx: Ctx, task: Task): Promise<Result<unknown>> {
  const record = await readPullRequestRecord(ctx, task)
  const tell = async (message: string) => {
    const wake = await wakeTaskSession(ctx, ownerOf(task), { kind: "pull-request", message })
    return wake.status === "delivered" || wake.status === "queued-for-turn-end"
  }
  const handed = record && (await handSkipped(ctx, task, record, tell))
  if (handed) return ok(null)
  const message =
    handed === null
      ? "Your agent has this already."
      : "Its session could not be continued here. Your agent reads this once you continue the task in it."
  return err({ code: "bad_args", message })
}

/**
 * *Hand to agent*: a held review thread (a comment in it by someone who cannot write to the repository), or
 * without one what the agent was not woken about.
 */
export async function postHandThread(
  ctx: Ctx,
  id: string,
  body: { thread?: unknown; url?: unknown } = {},
) {
  const { thread, url } = body
  if (thread !== undefined && (typeof thread !== "string" || thread === ""))
    return err({ code: "bad_args", message: "expected { thread: <the thread's id> }" })
  const request = await namedRequest(ctx, id, url)
  if (!request.ok) return request
  const handed = await (thread === undefined
    ? handRequest(ctx, request.data)
    : handThread(ctx, request.data, thread))
  return handed.ok
    ? ok({ handed: true, pullRequest: await pullRequestLife(ctx, ownerOf(request.data)) })
    : handed
}

export async function postMarkMerged(ctx: Ctx, id: string, body: { scope?: unknown } = {}) {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const open = await refuseArchived(ctx, found.data.task, "marking it as merged")
  if (!open.ok) return open
  if (typeof body?.scope !== "string" || !SCOPE_SHA256.test(body.scope)) {
    return err({
      code: "bad_args",
      message: "Refresh Review: the observed approval scope is required.",
    })
  }
  const marked = await markMerged(ctx, found.data.task, body.scope)
  return marked.ok ? ok({ landing: marked.data }) : marked
}

export async function postApproveChange(
  ctx: Ctx,
  id: string,
  body: { sha?: unknown; scope?: unknown },
) {
  if (typeof body?.sha !== "string" || body.sha === "")
    return err({ code: "bad_args", message: "expected { sha: <the commit to approve> }" })
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const open = await refuseArchived(ctx, found.data.task, "approving a change")
  if (!open.ok) return open
  if (typeof body.scope !== "string" || !SCOPE_SHA256.test(body.scope)) {
    return err({
      code: "bad_args",
      message: "Refresh Review: the observed approval scope is required.",
    })
  }
  const approved = await approveChange(ctx, found.data.task, body.sha, body.scope)
  return approved.ok ? ok({ landing: approved.data }) : approved
}

export async function getLandingDiff(ctx: Ctx, id: string) {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { task } = found.data
  const landing = await landingView(ctx, task)
  if (landing === null) return err({ code: "no_task", message: `"${id}" is not a shipped task` })
  const changed = landing.uncommitted?.changed
  return changed === undefined
    ? committedDiff(ctx, task, landing)
    : uncommittedDiff(ctx, task, landing, changed)
}

type Landing = NonNullable<Awaited<ReturnType<typeof landingView>>>

/** What changed in the approved files that wait for a commit, against what was approved. */
async function uncommittedDiff(ctx: Ctx, task: Task, landing: Landing, changed: string[]) {
  const from = landing.approvedHead ?? ""
  const approved = (await readRecord(ctx, task))?.change?.open ?? {}
  const files = Object.fromEntries(changed.map((path) => [path, approved[path] ?? null]))
  const diff = await diffFromApproved(ctx, task.repoRoot, files, LANDING_DIFF_BYTES)
  return ok({ from, to: landing.uncommitted?.now ?? from, ...diff })
}

/** What was committed after the approved commit. */
async function committedDiff(ctx: Ctx, task: Task, landing: Landing) {
  const from = landing.approvedHead ?? ""
  const pending = landing.rewritten === true ? landing.tip : landing.since[0]?.sha
  // While approved files wait for a commit, everything below it counts, whoever made it.
  const record = await readRecord(ctx, task)
  const under = record === null ? null : await headUnder(ctx, task, record)
  const head = landing.state === "landing" ? (under ?? pending ?? null) : null
  if (landing.approvedHead === null || head === null || head === landing.approvedHead)
    return ok({ from, to: from, files: [], patch: "", truncated: false })
  const diff = await diffBetween(ctx, task.repoRoot, from, head, { capBytes: LANDING_DIFF_BYTES })
  if (diff === null) {
    return err({
      code: "bad_args",
      message: `Git cannot read ${from.slice(0, 8)}..${head.slice(0, 8)}.`,
    })
  }
  return ok({ from, to: head, ...diff })
}
