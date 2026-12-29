// The person approves what came after the approval (landing.ts): a later commit of the branch, or the
// approved files as they are now while no commit holds them. It never reopens the workflow.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { changeAt, withUnsure } from "./approved-change.ts"
import { contentsNow } from "./file-contents.ts"
import { headUnder } from "./landing-change.ts"
import { commitOf } from "./landing-git.ts"
import {
  approvalOf,
  type LandingRecord,
  landingScope,
  onBase,
  readRecord,
  updateRecord,
} from "./landing-record.ts"
import { branchTip, detect, type LandingState, stateOf } from "./landing-state.ts"
import { filesValue, waitsForCommit } from "./landing-uncommitted.ts"

const refuse = (message: string) => err({ code: "bad_args" as const, message })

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
    change: withUnsure({ committed: fresh.change?.committed === true, open }, fresh.change?.unsure),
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

/** The commit an approval names, with the record it is given on; why it cannot be approved otherwise. */
async function commitToApprove(
  ctx: Ctx,
  task: Task,
  sha: string,
  observed: string | undefined,
): Promise<Result<{ record: LandingRecord; full: string; expected: string }>> {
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
  return ok({ record, full, expected })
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
  const named = await commitToApprove(ctx, task, sha, observed)
  if (!named.ok) return named
  const { record, full, expected } = named.data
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
