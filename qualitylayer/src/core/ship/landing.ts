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
import {
  type ApprovedChange,
  approvedChange,
  holdsWork,
  reviewedChange,
} from "./approved-change.ts"
import type { LandingCommit } from "./landing-commits.ts"
import {
  type LandingRecord,
  landingPath,
  landingScope,
  markUnknown,
  readRecord,
  recordUnreadable,
  unknownPath,
  updateRecord,
} from "./landing-record.ts"
import {
  branchTip,
  currentRecord,
  type LandingState,
  legacyState,
  settle,
  stateOf,
  withoutRecord,
} from "./landing-state.ts"

export { approveChange } from "./landing-approve.ts"
export type { LandingCommit, LandingState }
export { landingPath }

/** What a final approval covers, as its gate keeps it; `change` is null where that was not kept. */
export type Approved = { head: string | undefined; change: ApprovedChange | null }

/**
 * The closing record calls this after saving the final decision. The approval covers `approved`: its
 * commit, and the task's files no commit held as they were then. Without what those files held, only
 * its commit counts. An approval given at this moment covers what the last review showed.
 * Workflow documents stay on disk. A task reopened and shipped again keeps its earlier approvals and
 * starts landing again.
 */
export async function recordApproval(
  ctx: Ctx,
  task: Task,
  branch: string | null,
  approved?: Approved,
): Promise<void> {
  const cycle = randomUUID()
  try {
    const given = approved ?? (await reviewedChange(ctx, task)) ?? undefined
    const head = given ? given.head : await headSha(ctx, task.repoRoot)
    if (!head) throw new Error("The approved head could not be read")
    const base = (await branchState(ctx, task)).base
    const change = given
      ? (given.change ?? { committed: await holdsWork(ctx, task, head), open: {} })
      : await approvedChange(ctx, task, head)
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
