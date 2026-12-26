// Opening the pull request the final approval chose: the closing record first, then `gh`, then the
// ship record that the App reads.

import { join } from "node:path"
import { readComments } from "../core/gate/comments.ts"
import { FINAL, readGate, settle } from "../core/gate/gate.ts"
import { approvedCommit, type GateFile } from "../core/gate/gate-types.ts"
import { baseBranchRefusal, baseWhenOn } from "../core/git/branch.ts"
import { currentBranch } from "../core/git/repo.ts"
import { shipBlockers } from "../core/review/summary.ts"
import { readReview } from "../core/review/threads.ts"
import { readShipRecord, writeShipRecord } from "../core/ship/choice.ts"
import { postPullRequestNotes } from "../core/ship/pr-notes.ts"
import { createPullRequest, ghInstalled, wrongBranch } from "../core/ship/pull-request.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"

async function closeBeforePush(ctx: Ctx, task: Task): Promise<Result<null>> {
  const gate = await readGate(ctx, task)
  if (gate?.target !== FINAL || gate.decision !== "approved")
    return err({ code: "bad_args", message: "The final approval is no longer recorded." })
  try {
    const settled = await settle(ctx, task, gate, { app: true })
    if (settled.ok) return ok(null)
    return err({
      code: "bad_args",
      message: `Nothing was pushed: the closing record could not be made. ${settled.error.message}`,
    })
  } catch (cause) {
    return err({
      code: "bad_args",
      message: `Nothing was pushed: the closing record could not be made. ${cause instanceof Error ? cause.message : String(cause)}`,
    })
  }
}

/** Whether the checkout or the push stood elsewhere on the page the person approved from. */
function movedSince(gate: GateFile) {
  const { approvedOn, shownHead, pushTo, earlierPlaces } = gate
  const place = approvedOn === undefined ? pushTo?.id : earlierPlaces?.[approvedOn]
  return (
    (shownHead !== undefined && shownHead !== approvedCommit(gate)) ||
    (place !== undefined && place !== pushTo?.id)
  )
}

async function openPullRequest(ctx: Ctx, task: Task) {
  const gate = await readGate(ctx, task)
  const approved = gate?.target === FINAL && gate.decision === "approved" ? gate : null
  if (approved !== null && movedSince(approved))
    return err({
      code: "bad_args",
      message:
        "The branch or the place it goes to changed after this question was asked. Nothing was pushed. Create pull request… in the App shows what goes where before it sends it.",
    })
  const made = await createPullRequest(ctx, task, {
    head: approved ? approvedCommit(approved) : undefined,
    to: approved?.pushTo?.id,
    branch: approved?.pushTo?.branch,
  })
  if (!made.ok) return made
  const tried = await postPullRequestNotes(ctx, task, made.data.url)
  const posted = (await readComments(ctx, task)).filter((c) => c.prNote === made.data.url).length
  return ok({
    pr: made.data,
    notes: { posted, ...(tried.error !== undefined ? { error: tried.error } : {}) },
  })
}

async function pullRequestRefusal(ctx: Ctx, task: Task) {
  const holding = shipBlockers(await readReview(ctx, task))
  if (holding.length > 0) {
    return err({
      code: "review_pending",
      message: `Opening a pull request waits for: ${holding.join(" · ")}`,
    })
  }
  if (!ghInstalled(ctx)) {
    return err({
      code: "bad_args",
      message: "gh is not installed here. Approve only, or copy the git commands.",
    })
  }
  const onBase = await baseWhenOn(ctx, task)
  if (onBase !== null)
    return err({ code: "bad_args", message: baseBranchRefusal(task, onBase).message })
  const wrong = wrongBranch(task, await currentBranch(ctx, task.repoRoot))
  if (wrong !== null)
    return err({ code: "bad_args", message: `${wrong}. Check ${task.branch} out first.` })
  return null
}

async function shipPullRequest(ctx: Ctx, task: Task) {
  const closed = await closeBeforePush(ctx, task)
  const made = closed.ok ? await openPullRequest(ctx, task) : closed
  if (made.ok) {
    await writeShipRecord(ctx, task, {
      choice: "pull-request",
      state: "open",
      url: made.data.pr.url,
    })
  } else if ((await readShipRecord(ctx, task))?.state !== "open") {
    await writeShipRecord(ctx, task, {
      choice: "pull-request",
      state: "failed",
      error: made.error.message,
    })
  }
  return made
}

async function failPullRequestOpening(ctx: Ctx, task: Task, error: string) {
  await writeShipRecord(ctx, task, { choice: "pull-request", state: "failed", error })
  return { prError: error }
}

async function runLockedPullRequestOpening(ctx: Ctx, task: Task) {
  const record = await readShipRecord(ctx, task)
  if (record?.choice !== "pull-request" || record.state !== "opening") return null
  try {
    const refused = await pullRequestRefusal(ctx, task)
    if (refused !== null)
      return refused.ok ? null : await failPullRequestOpening(ctx, task, refused.error.message)
    const made = await shipPullRequest(ctx, task)
    return made.ok
      ? { pr: made.data.pr, prNotes: made.data.notes }
      : { prError: made.error.message }
  } catch (cause) {
    return failPullRequestOpening(ctx, task, cause instanceof Error ? cause.message : String(cause))
  }
}

export async function openChosenPullRequest(ctx: Ctx, task: Task) {
  const gate = await readGate(ctx, task)
  if (gate?.target !== FINAL || gate.decision !== "approved") return null
  try {
    return await ctx.fs.withLock(join(task.runtimeDir, "ship-choice.lock"), () =>
      runLockedPullRequestOpening(ctx, task),
    )
  } catch {
    return null
  }
}
