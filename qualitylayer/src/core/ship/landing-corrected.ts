// A landing record an earlier version wrote, put right as it is read: what its approval covers, and a
// landing it never had. "The base holds the approved head" said nothing while that head was only the
// commit the build started from.

import type { Ctx } from "../../ctx.ts"
import { readGate } from "../gate/gate-types.ts"
import { editedByTask } from "../git/task-change.ts"
import type { Task } from "../task/store.ts"
import { approvedChange } from "./approved-change.ts"
import { UNKNOWN } from "./file-contents.ts"
import { COMMITTED, keep } from "./landing-change.ts"
import { baseTips, commitOf } from "./landing-git.ts"
import type { LandingRecord } from "./landing-record.ts"
import { waitsForCommit } from "./landing-uncommitted.ts"

/**
 * Whether a record without work in its head can still be right: a base changed the task's own files
 * since the build began, or its branch is gone and nothing of it is left in the checkout.
 */
async function wentElsewhere(ctx: Ctx, task: Task, record: LandingRecord, open: string[]) {
  const files = [...new Set([...(await editedByTask(ctx, task)), ...open])]
  if (await baseChanged(ctx, task, record, files)) return true
  if (record.landed === null || record.branch === null || open.length > 0) return false
  return (await commitOf(ctx, task.repoRoot, `refs/heads/${record.branch}`)) === null
}

async function baseChanged(ctx: Ctx, task: Task, record: LandingRecord, files: string[]) {
  if (files.length === 0) return false
  for (const target of await baseTips(ctx, task.repoRoot, record)) {
    const same = await ctx.git.run(task.repoRoot, [
      "diff",
      "--quiet",
      record.approvedHead,
      target,
      "--",
      ...files.map((path) => `:(literal)${path}`),
    ])
    if (same.code === 1) return true
  }
  return false
}

/**
 * An approval given on GitHub covers the commit reviewed there and no open file. An earlier version
 * took the checkout's own along: that is taken back, unless the person approved a change here since.
 */
async function asReviewed(ctx: Ctx, task: Task, record: LandingRecord): Promise<LandingRecord> {
  const gate = record.landed === null ? await readGate(ctx, task) : null
  const head = gate?.decision === "approved" ? gate.outside?.revision : undefined
  if (gate === null || head === undefined) return record
  if (record.approvals.some(({ at }) => at >= (gate.decided ?? gate.opened))) return record
  if (record.approvedHead === head && !waitsForCommit(record)) return record
  return keep(ctx, task, record, ({ checked: _checked, ...fresh }) => ({
    ...fresh,
    approvedHead: head,
    change: COMMITTED,
  }))
}

// Until version 17: landing records of 15.x, which do not say what the approval covers.
/**
 * A record of an earlier version with what its approval covers, put right once. It could say "landed"
 * about a head without work: that is taken back unless the work can have gone in another way. What
 * the open files held at the approval was not kept, so the person approves them as they are now.
 */
export async function corrected(ctx: Ctx, task: Task, read: LandingRecord): Promise<LandingRecord> {
  const record = await asReviewed(ctx, task, read)
  const landedOtherwise = record.landed !== null && record.landed.how !== "contains"
  if (record.change !== undefined || landedOtherwise) return record
  const change = await approvedChange(ctx, task, record.approvedHead).catch(() => null)
  if (change === null) return record
  // A head with work is judged as before: what is changed in the checkout now may be another task's.
  if (change.committed || (await wentElsewhere(ctx, task, record, Object.keys(change.open))))
    return keep(ctx, task, record, (fresh) => ({ ...fresh, change: COMMITTED }))
  const open = Object.fromEntries(Object.keys(change.open).map((path) => [path, UNKNOWN]))
  return keep(ctx, task, record, ({ checked: _checked, ...fresh }) => ({
    ...fresh,
    change: { committed: false, open },
    landed: null,
  }))
}
