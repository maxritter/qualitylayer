// After the person approves, the task is "landing" until its change reached the base branch, and
// "landed" after. `landing.json` in the task's runtime folder keeps what the approval covered (the
// head it approved, the branch and base), the person's later approvals of changes made after it, and
// how the task landed, recorded once. Landing is read from git alone (no `gh`, no network): the
// base holds the approved head, or a merge of the branch changes nothing (squash, rebase and
// cherry-pick merges), or the pull request record says merged, or the person says so.

import { randomUUID } from "node:crypto"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { branchState } from "../git/branch.ts"
import { headSha } from "../git/repo.ts"
import type { Task } from "../task/store.ts"
import { approvedChange, changeAt, contentsNow } from "./approved-change.ts"
import { filesValue, headUnder, waitsForCommit } from "./landing-change.ts"
import { commitOf, type LandingCommit } from "./landing-git.ts"
import {
  approvalOf,
  type LandingRecord,
  landingPath,
  landingScope,
  markUnknown,
  noteOwnCommit,
  onBase,
  readRecord,
  recordUnreadable,
  unknownPath,
  updateRecord,
} from "./landing-record.ts"
import {
  branchTip,
  currentRecord,
  detect,
  type LandingState,
  legacyState,
  settle,
  stateOf,
  withoutRecord,
} from "./landing-state.ts"

export type { LandingCommit, LandingState }
export { landingPath, noteOwnCommit }

/**
 * The closing record calls this after saving the final decision. The approval covers `given`, the
 * head the person approved on (else HEAD), and the task's files no commit holds yet as they are now.
 * Workflow documents stay on disk. A task reopened and shipped again keeps its earlier approvals and
 * starts landing again.
 */
export async function recordApproval(
  ctx: Ctx,
  task: Task,
  branch: string | null,
  given: { head?: string | undefined; duringWork?: boolean | undefined } = {},
): Promise<void> {
  const cycle = randomUUID()
  try {
    const now = await headSha(ctx, task.repoRoot)
    if (now === null) throw new Error("The approved head could not be read")
    const head = given.head || now
    const base = (await branchState(ctx, task)).base
    const covered = await approvedChange(ctx, task, head)
    // What the agents were changing while the person approved was not in what they saw.
    const change = given.duringWork && covered.committed ? { ...covered, open: {} } : covered
    await updateRecord(ctx, task, async (previous) => {
      await ctx.fs.remove(unknownPath(task)).catch(() => undefined)
      return {
        cycle,
        approvedHead: head,
        base,
        branch,
        approvals: previous?.approvals ?? [],
        change,
        landed: null,
      }
    })
  } catch (cause) {
    await markUnknown(ctx, task, cycle).catch(() => undefined)
    throw cause
  }
}

/**
 * What the App shows of a shipped task: its record as it stands, no detection. A landed or older task
 * costs one small file read; a landing one adds the branch tip and the commits since the approval,
 * and, while approved files wait for a commit, whether one holds them now.
 */
export async function landingView(ctx: Ctx, task: Task): Promise<LandingState | null> {
  if (task.stage !== "shipped") return null
  const read = await readRecord(ctx, task)
  if (read === null) return withoutRecord(ctx, task)
  const record = await currentRecord(ctx, task, read)
  if (record.landed !== null) return stateOf(ctx, task, record, null)
  return stateOf(ctx, task, record, await branchTip(ctx, task, record))
}

/**
 * The landing poll's read: like `landingView`, after asking whether the work has landed. The first
 * rule that holds is written down and stays. Null for a task that is not shipped.
 */
export async function landingState(ctx: Ctx, task: Task): Promise<LandingState | null> {
  if (task.stage !== "shipped") return null
  const read = await readRecord(ctx, task)
  if (read === null) return withoutRecord(ctx, task)
  const record = await currentRecord(ctx, task, read)
  const tip = await branchTip(ctx, task, record)
  const current = record.landed === null ? await settle(ctx, task, record, tip) : record
  return stateOf(ctx, task, current, tip)
}

/**
 * The record with the person's word in it. A record that could not be read (`head` is the head now)
 * is replaced by one holding just that word; a landed one stays as it is (null: nothing to write).
 */
function personSaid(
  fresh: LandingRecord | null,
  head: string | null,
  branch: string | null,
  at: number,
): LandingRecord | null {
  const landed = { how: "person" as const, at }
  if (fresh === null && head !== null)
    return { approvedHead: head, base: null, branch, approvals: [], landed }
  return fresh !== null && fresh.landed === null ? { ...fresh, landed } : null
}

const refuse = (message: string) => err({ code: "bad_args" as const, message })

async function nextMergedRecord(
  ctx: Ctx,
  task: Task,
  fresh: LandingRecord | null,
  expected: string,
  head: string | null,
): Promise<{ next: LandingRecord | null; stale: boolean }> {
  const scope = await landingScope(ctx, task, fresh)
  if (scope !== expected) {
    const repeated =
      fresh?.landed?.how === "person" &&
      fresh.markedFrom?.from === expected &&
      fresh.markedFrom.to === scope
    return { next: null, stale: !repeated }
  }
  const next = personSaid(fresh, head, task.branch ?? null, ctx.clock.now())
  if (next) {
    await ctx.fs.remove(unknownPath(task)).catch(() => undefined)
    next.markedFrom = { from: expected, to: await landingScope(ctx, task, next) }
  }
  return { next, stale: false }
}

/** The person says it landed (Mark as merged): for a merge git cannot see. Landed stays landed. */
export async function markMerged(
  ctx: Ctx,
  task: Task,
  observed?: string,
): Promise<Result<LandingState>> {
  if (task.stage !== "shipped") return refuse("Only a shipped task can be marked as merged.")
  const before = await readRecord(ctx, task)
  const expected = observed ?? (await landingScope(ctx, task, before))
  const unreadable = before === null
  if (unreadable && !(await recordUnreadable(ctx, task))) return ok(legacyState(task))
  // A record that could not be read is replaced by the person's word, kept with the head now.
  const head = unreadable ? ((await headSha(ctx, task.repoRoot)) ?? "unknown") : null
  let stale = false
  const record = await updateRecord(ctx, task, async (fresh) => {
    const step = await nextMergedRecord(ctx, task, fresh, expected, head)
    stale = step.stale
    return step.next
  })
  if (stale) return refuse("The approval changed. Refresh Review before marking it as merged.")
  const state =
    record === null
      ? legacyState(task)
      : await stateOf(ctx, task, record, await branchTip(ctx, task, record))
  return ok(state)
}

function isRepeatedApproval(
  record: LandingRecord | null,
  full: string,
  expected: string,
  scope: string,
): boolean {
  return (
    record?.approvedHead === full &&
    record.approvals.some(
      (entry) => entry.sha === full && entry.scope?.from === expected && entry.scope.to === scope,
    )
  )
}

async function nextApprovedRecord(
  ctx: Ctx,
  task: Task,
  fresh: LandingRecord | null,
  full: string,
  expected: string,
): Promise<{ next: LandingRecord | null; tip: string | null; why: string | null }> {
  const scope = await landingScope(ctx, task, fresh)
  if (scope !== expected) {
    const why = isRepeatedApproval(fresh, full, expected, scope)
      ? null
      : "The approval changed. Refresh Review before approving this change."
    return { next: null, tip: null, why }
  }
  // What the approved files would be committed on counts as well, though others made it.
  const under = fresh === null ? null : await headUnder(ctx, task, fresh)
  const tip = under === full ? full : fresh === null ? null : await branchTip(ctx, task, fresh)
  if (fresh !== null && fresh.landed === null && (await detect(ctx, task, fresh, tip)).how !== null)
    return {
      next: null,
      tip,
      why: "This change has landed. Further changes go in a follow-up task.",
    }
  const to =
    fresh === null ? scope : await landingScope(ctx, task, { ...fresh, approvedHead: full })
  const step = approvalOf(fresh, full, tip, ctx.clock.now(), { from: expected, to })
  if (step.next === null) return { next: null, tip, why: step.why }
  const now = await changeAt(ctx, task, full, fresh?.change)
  // Other people's commits on the base are no work of this task.
  const others = under === full && onBase(step.next)
  const change = others ? { ...now, committed: fresh?.change?.committed === true } : now
  return { next: { ...step.next, change }, tip, why: null }
}

/** The approved files as they are in the checkout now, when that is what the person looked at. */
async function filesApproved(
  ctx: Ctx,
  task: Task,
  fresh: LandingRecord | null,
  seen: string,
  expected: string,
): Promise<LandingRecord | string> {
  if (fresh === null || fresh.landed !== null || !waitsForCommit(fresh))
    return "There is no uncommitted change to approve."
  const same = (await landingScope(ctx, task, fresh)) === expected
  // One reading, compared and kept: a file saved in between is not what the person looked at.
  const open = await contentsNow(ctx, task.repoRoot, Object.keys(fresh.change?.open ?? {}), true)
  if (!same || filesValue(open) !== seen)
    return "The files changed again. Look at the change before approving it."
  return {
    ...fresh,
    approvals: [...fresh.approvals, { sha: seen, at: ctx.clock.now() }],
    change: { committed: fresh.change?.committed === true, open },
  }
}

/** Approve change for approved files that hold something else now and are still not committed. */
async function approveFiles(
  ctx: Ctx,
  task: Task,
  seen: string,
  observed: string | undefined,
): Promise<Result<LandingState>> {
  const record = task.stage === "shipped" ? await readRecord(ctx, task) : null
  if (record === null)
    return refuse("Only a shipped task has changes after its approval to approve.")
  const expected = observed ?? (await landingScope(ctx, task, record))
  let why: string | null = null
  const kept = await updateRecord(ctx, task, async (fresh) => {
    const next = await filesApproved(ctx, task, fresh, seen, expected)
    if (typeof next !== "string") return next
    why = next
    return null
  })
  if (why !== null || kept === null) return refuse(why ?? "The approval could not be read.")
  return ok(await stateOf(ctx, task, kept, await branchTip(ctx, task, kept)))
}

/**
 * The person approves a change made after the approval: `sha` must be the branch's current head and
 * build on the approved head. It never reopens the workflow. Approving what is approved already does
 * nothing; once the task has landed, further changes belong to a follow-up task.
 */
export async function approveChange(
  ctx: Ctx,
  task: Task,
  sha: string,
  observed?: string,
): Promise<Result<LandingState>> {
  if (/^files:[0-9a-f]{64}$/.test(sha)) return approveFiles(ctx, task, sha, observed)
  const record = task.stage === "shipped" ? await readRecord(ctx, task) : null
  if (record === null)
    return refuse(
      task.stage === "shipped"
        ? "This change has landed. Further changes go in a follow-up task."
        : "Only a shipped task has changes after its approval to approve.",
    )
  const full = /^[0-9a-f]{4,64}$/i.test(sha) ? await commitOf(ctx, task.repoRoot, sha) : null
  if (full === null) return refuse(`${sha.slice(0, 40)} is not a commit in this repository.`)
  const viewed = await landingScope(ctx, task, record)
  const expected = observed ?? viewed
  if (viewed !== expected && !isRepeatedApproval(record, full, expected, viewed))
    return refuse("The approval changed. Refresh Review before approving this change.")
  let tip: string | null = null
  let why: string | null = null
  const kept = await updateRecord(ctx, task, async (fresh) => {
    const step = await nextApprovedRecord(ctx, task, fresh, full, expected)
    tip = step.tip
    why = step.why
    return step.next
  })
  return why !== null ? refuse(why) : ok(await stateOf(ctx, task, kept ?? record, tip))
}
