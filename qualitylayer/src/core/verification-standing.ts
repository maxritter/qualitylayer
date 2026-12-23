// Pass standing, assignment currency and current-verification queries.

import type { Ctx } from "../ctx.ts"
import { lastIteration, readBuildRecord } from "./docs/build-log.ts"
import { hasReviewCandidate } from "./review-candidate.ts"
import type { Task } from "./task/store.ts"
import { looseOwn } from "./verification-loose.ts"
import { codeMoved } from "./verification-moves.ts"
import {
  checkedWithoutIndependentJudge,
  movedSinceChecksPassed,
  readAssignment,
  staleContext,
  staleInputs,
  verificationContextRevision,
} from "./verification-receipt.ts"
import type { Assignment, PassStanding } from "./verification-types.ts"

/**
 * Whether an assignment's judge still reads what is there: the Plan, the deviations, the task's
 * commits and what its own files hold uncommitted are as they were when it was handed out.
 */
export async function assignmentCurrent(
  ctx: Ctx,
  task: Task,
  assignment: Assignment,
): Promise<boolean> {
  if ((await staleInputs(ctx, task, assignment)).length > 0) return false
  if (assignment.recovery) return true
  const loose = await looseOwn(ctx, task, assignment.combined === true)
  return loose !== null && loose.digest === assignment.loose
}

async function candidatePassStanding(ctx: Ctx, task: Task): Promise<PassStanding> {
  const receipt = await readAssignment(ctx, task)
  const invalid =
    !receipt?.recovery ||
    receipt.result !== "pass" ||
    receipt.withdrawn ||
    !(await verificationCurrent(ctx, task))
  if (invalid)
    return {
      stands: false,
      moved: ["No fresh judge's pass is counted for the selected candidate"],
    }
  return (await assignmentCurrent(ctx, task, receipt))
    ? { stands: true }
    : { stands: false, moved: ["The selected review candidate changed"] }
}

function passReceiptProblem(receipt: Assignment | null): string | null {
  if (receipt === null || receipt.result !== "pass")
    return "The last round is not recorded as passed"
  if (receipt.withdrawn === true) return "A fresh review was asked for"
  return null
}

/**
 * The one answer to "does the counted pass cover this task as it is": the round passed, no fresh
 * review was asked for, and neither the Plan, a deviation nor the code moved since the judge was
 * handed out. A combined review's tests and docs added after it ruled do not move it. Verify
 * and Review both ask this, so they cannot disagree; `moved` says what changed.
 */
export async function passStanding(ctx: Ctx, task: Task): Promise<PassStanding> {
  if (await hasReviewCandidate(ctx, task)) return candidatePassStanding(ctx, task)
  if (await checkedWithoutIndependentJudge(ctx, task)) return { stands: true }
  if (!(await verificationCurrent(ctx, task))) {
    const since = await movedSinceChecksPassed(ctx, task)
    return { stands: false, moved: [since ?? "No judge's pass is counted for this round"] }
  }
  const receipt = await readAssignment(ctx, task)
  const problem = passReceiptProblem(receipt)
  if (problem !== null || receipt === null)
    return { stands: false, moved: [problem ?? "The last round is not recorded as passed"] }
  const moved: string[] = []
  if (receipt.context !== (await verificationContextRevision(ctx, task))) {
    const words = await staleContext(ctx, task, receipt)
    moved.push(...(words.length > 0 ? words : ["The Plan or a deviation changed"]))
  }
  const code = await codeMoved(ctx, task, receipt)
  if (code !== null) moved.push(code)
  return moved.length === 0 ? { stands: true } : { stands: false, moved }
}

async function candidateVerificationCurrent(
  ctx: Ctx,
  task: Task,
  receipt: Assignment | null,
): Promise<boolean> {
  if (!receipt?.recovery || receipt.result !== "pass" || receipt.iteration > task.iterations)
    return false
  const collected = (await readBuildRecord(ctx, task)).verification.findLast(
    (round) => round.assignment === receipt.id,
  )
  return collected?.result === "pass"
}

/** The build is verified: the round's judge passed it. Later edits do not undo that. */
export async function verificationCurrent(ctx: Ctx, task: Task): Promise<boolean> {
  const receipt = await readAssignment(ctx, task)
  if (await hasReviewCandidate(ctx, task)) return candidateVerificationCurrent(ctx, task, receipt)
  if (await checkedWithoutIndependentJudge(ctx, task)) return true
  const invalidReceipt =
    receipt === null ||
    receipt.iteration > task.iterations ||
    (receipt.iteration !== task.iterations && receipt.result !== "pass")
  if (invalidReceipt) return false
  try {
    const iteration = lastIteration(await readBuildRecord(ctx, task))
    return iteration?.assignment === receipt.id && iteration.result === "pass"
  } catch {
    return false
  }
}
