// `plan amend`: the build changes the approved Plan, within bounds. No gate reopens. The agent may
// amend what no decision of the person covers; a change to what the person decided needs their words
// from the chat or the App, given with --by user (amend-asked.ts). Either way the Plan's approval is
// rebound, and one note records who and why.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { folderDoc } from "../docs/names.ts"
import { readPullRequestRecord } from "../ship/pr-record.ts"
import { advance, type Stage } from "../task/machine.ts"
import { doctor } from "../task/reconcile.ts"
import { appendEvent, loadTask, type Task } from "../task/store.ts"
import {
  rebindAmendedDocs,
  recordAgreedAdditions,
  staleApprovals,
  unagreedBuildAdditions,
} from "./amend-helpers.ts"
import { approvedStamp } from "./approved-page.ts"
import {
  checksMoved,
  DECIDED_BY_YOU,
  readBaseline,
  rebaseCommands,
  writeBaseline,
} from "./baseline.ts"
import { lockPath } from "./gate.ts"
import { FINAL, readGate, writeGate } from "./gate-types.ts"
import { movedByUser, movedSinceApproval } from "./plan-moved.ts"
import { approvalCurrent } from "./revision.ts"

/** Once the Plan is approved, a changed Plan is amended in place instead of going back to planning. */
export const AMEND_STAGES: Stage[] = ["implement", "verify"]

/** What an amend says when the task is not at a stage the approved Plan reaches. */
export function notApprovedMessage(command: string, stage: Stage): string {
  return stage === "plan"
    ? `${command} works once the Plan is approved: the Plan is not approved yet; this task is at stage "${stage}"`
    : `${command} works on a task in progress after its Plan was approved; this task is at stage "${stage}"`
}

/**
 * Remember what the person decided, once the Plan is approved, so a later amendment can tell
 * whether it touches it. The Plan's approval records it; this fills it in on a build that has
 * none yet.
 */
export async function ensurePlanBaseline(ctx: Ctx, task: Task): Promise<void> {
  if (!AMEND_STAGES.includes(task.stage)) return
  if ((await readBaseline(ctx, task)) !== null) return
  if (!(await approvalCurrent(ctx, task, folderDoc("plan")))) return
  await writeBaseline(ctx, task)
}

export type AmendOptions = {
  by: "agent" | "user"
  note: string
  /** Their words, when the message that approved the Plan asked for this too: the App shows them with it. */
  asked?: string | undefined
}

export type AmendResult = {
  /** An addition outside the Plan is applied at once: nothing waits for the person. */
  held: false
  by: "agent" | "user"
  /** The documents whose text changed since their approval. */
  changed: string[]
  /** Every approval rebound. */
  rebound: string[]
  message: string
}

export async function amendPlan(
  ctx: Ctx,
  task: Task,
  options: AmendOptions,
): Promise<Result<AmendResult>> {
  return ctx.fs.withLock(lockPath(task), async () => {
    const current = await loadTask(ctx, { root: task.repoRoot, id: task.repoId }, task.slug)
    if (current === null)
      return err({ code: "bad_args", message: "The task has no valid current state" })
    return current.stage === "shipped"
      ? reopenShipped(ctx, current, options)
      : amendWithin(ctx, current, options)
  })
}

/**
 * A problem found after the approval, on an open pull request or on the person's own route (a
 * staging merge, a deploy, end-to-end tests), reopens the build: the fix is amended, built and
 * verified again, and needs a new approval. Only an amendment that holds and changes the Plan
 * reopens it; a refused or empty one leaves the task shipped.
 */
async function reopenShipped(
  ctx: Ctx,
  task: Task,
  options: AmendOptions,
): Promise<Result<AmendResult>> {
  if ((await readPullRequestRecord(ctx, task))?.state === "merged")
    return err({
      code: "bad_args",
      message:
        "This task's pull request is merged, so its change is in its base: a follow-up is a new task.",
    })
  const outcome: { amended?: Result<AmendResult> } = {}
  const reopened = await advance(ctx, task, "follow_up", {
    effect: async (updated) => {
      outcome.amended = await amendWithin(ctx, updated, options)
      // An empty amendment fails the effect too, so the task is put back as shipped.
      const empty = outcome.amended.ok && outcome.amended.data.changed.length === 0
      if (empty) return err({ code: "bad_args", message: "nothing was amended" })
      const approval = await readGate(ctx, updated)
      if (outcome.amended.ok && approval?.target === FINAL && approval.settled)
        await writeGate(ctx, updated, { ...approval, reopened: true })
      return outcome.amended
    },
  })
  // The effect runs whenever the task could reopen: its answer stands, kept or put back.
  return outcome.amended ?? (reopened.ok ? amendWithin(ctx, task, options) : reopened)
}

function noteOf(task: Task, options: AmendOptions): Result<string> {
  if (!AMEND_STAGES.includes(task.stage))
    return err({ code: "bad_args", message: notApprovedMessage("plan amend", task.stage) })
  const note = options.note.replace(/\s+/g, " ").trim()
  return note === ""
    ? err({
        code: "bad_args",
        message:
          'usage: qualitylayer plan amend --by agent|user --note "<what changed and why>" [--asked "<the person\'s exact words>"]',
      })
    : ok(note)
}

const emptyAmendResult = (plan: string, by: AmendOptions["by"]): Result<AmendResult> =>
  ok({
    held: false,
    by,
    changed: [],
    rebound: [],
    message: `Nothing in the approved Plan changed, so nothing was amended. Change ${plan} first, then run plan amend.`,
  })

async function userDecisionGuardError(
  ctx: Ctx,
  task: Task,
  plan: string,
): Promise<Result<AmendResult>> {
  const why = await movedSinceApproval(ctx, task)
  return err({
    code: "bad_args",
    message:
      `${why === "" ? "" : `${why}\n`}This changes what the person approved: Done means, Out or a repository in ${plan}, ` +
      `its ${DECIDED_BY_YOU} or the drawn page. Only they change that. Ask them, then amend with \`--by user --asked "<their exact words>"\`; or put it back as approved.`,
  })
}

/** `amendPlan` for a caller that holds the gate lock already. */
export async function amendWithin(
  ctx: Ctx,
  task: Task,
  options: AmendOptions,
): Promise<Result<AmendResult>> {
  const checked = noteOf(task, options)
  if (!checked.ok) return checked
  const note = checked.data
  const plan = folderDoc("plan")
  const { by, asked } = options
  const stale = await staleApprovals(ctx, task)
  const baseline = await readBaseline(ctx, task)
  const moved = await movedByUser(ctx, task, baseline)
  const decided = by === "user" ? await unagreedBuildAdditions(ctx, task) : []
  if (stale.length === 0 && decided.length === 0 && !(await checksMoved(ctx, task, baseline)))
    return emptyAmendResult(plan, by)
  // Without a baseline nobody can tell what the person decided, so it counts as theirs.
  const theirs = baseline === null || [moved.agreed, moved.decided, moved.page].some(Boolean)
  if (by === "agent" && theirs) return userDecisionGuardError(ctx, task, plan)

  const rebound = await rebindAmendedDocs(ctx, task, stale, by)
  if (by === "user") await writeBaseline(ctx, task, baseline)
  else await rebaseCommands(ctx, task)
  if (decided.length > 0) await recordAgreedAdditions(ctx, task, decided)
  const changed = [...new Set([...rebound, ...decided.map((each) => each.doc), plan])]
  await appendEvent(ctx, task, {
    event: "plan_amended",
    by,
    changed,
    note,
    ...(asked === undefined ? {} : { asked }),
  })
  const repaired = await doctor(ctx, task, true)
  const page = by === "user" && !moved.page ? await approvedStamp(ctx, task) : null
  const behind =
    page === null
      ? ""
      : ` The drawn page (${page.file}) still says what they approved before: where that is wrong now, change it and amend again.`
  return ok({
    held: false,
    by,
    changed,
    rebound: stale,
    message: `Recorded: ${note} The Plan's approval stands.${behind}${task.stage === "implement" ? " A slice or task that says otherwise now changes with it." : ""}${repaired.repaired ? ` ${repaired.message}` : ""}`,
  })
}
