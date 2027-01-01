// The reviews a factory's stage asks for, and where each one stands: which apply to this change,
// which have a verdict that still holds, and which need a reviewer. Handing one out is
// stage-review-handout.ts; recording its verdict is stage-review-verdict.ts.

import { basename } from "node:path"
import type { Ctx, Result } from "../../ctx.ts"
import { err, ok } from "../../ctx.ts"
import type {
  ComponentCheckRecord,
  FactoryReviewAssignment,
  FactoryReviewDef,
  FactoryStageDef,
  ResolvedFactoryRun,
  StageAttemptRecord,
} from "../../factory-contracts.ts"
import { largeOrSensitive } from "../done/risk.ts"
import { chosenParameters } from "../factory/task-settings.ts"
import { taskChange } from "../git/task-change.ts"
import { defaultVerifyBase } from "../git/verify-range.ts"
import type { ReviewMode } from "../review-modes.ts"
import { advance } from "../task/machine.ts"
import type { Task } from "../task/store.ts"
import { skipReason } from "./conditions.ts"
import type { ReducerEvent } from "./reducer.ts"
import { holdsStage } from "./stage-findings.ts"
import { lastReading, type Since, staysRead, stillFound } from "./stage-review-standing.ts"
import { pinnedRunOf } from "./stage-text.ts"
import { offWhere, switchedOff } from "./switched-off.ts"

/** The change a stage's checks and reviews look at: where it starts, and the files it touches. */
export type StageChange = { base: string; files: readonly string[] }

export async function stageChange(ctx: Ctx, task: Task): Promise<StageChange> {
  const base = (await defaultVerifyBase(ctx, task.repoRoot, task)) ?? "HEAD"
  return { base, files: (await taskChange(ctx, task, base)).allFiles }
}

/** The name a handed-out review is left by: `review:` and the name of its brief. */
export const reviewName = ({ briefFile }: FactoryReviewAssignment): string =>
  `review:${basename(briefFile.replaceAll("\\", "/"), ".md")}`

export const reviewLabel = (review: FactoryReviewDef): string => review.label ?? review.id

export function modeOf(run: ResolvedFactoryRun, review: FactoryReviewDef): ReviewMode {
  const { mode } = review
  const value = typeof mode === "object" && mode !== null ? run.parameters[mode.param]?.value : mode
  return value === "off" || value === "auto" ? value : "always"
}

/** Where a review is switched off, or null when it is on. */
function offIn(run: ResolvedFactoryRun, review: FactoryReviewDef): string | null {
  if (review.points?.change === "off") return offWhere(run, null)
  return modeOf(run, review) === "off" ? offWhere(run, review.mode) : null
}

/** Why a review that is switched on has nothing to do on this change, or null when it runs. */
function whyIdle(
  run: ResolvedFactoryRun,
  review: FactoryReviewDef,
  files: readonly string[],
): string | null {
  if (review.point === "plan") return "Reads the Plan, not the change."
  const about = { params: chosenParameters(run), type: run.taskType }
  const unmet = skipReason(review.when, files, about)
  if (unmet !== null) return unmet
  const due = modeOf(run, review) === "always" || largeOrSensitive(files)
  return due ? null : "Auto: a small change that touches nothing sensitive."
}

/** Whether the review has nothing to do on these files, switched off or not. */
export const reviewIdle = (
  run: ResolvedFactoryRun,
  review: FactoryReviewDef,
  files: readonly string[],
): boolean => offIn(run, review) !== null || whyIdle(run, review, files) !== null

/**
 * Where a review stands on the code as it is. `open` needs a reviewer; `at-work` has one that
 * recorded nothing yet; `settled` has the record that counts, its own or one that says it is idle.
 */
export type ReviewStanding = {
  review: FactoryReviewDef
  state: "open" | "at-work" | "settled"
  record?: ComponentCheckRecord
  assignment?: FactoryReviewAssignment
}

/** An empty record of one review, for its verdict to fill. */
export function reviewRecord(review: FactoryReviewDef, digest: string): ComponentCheckRecord {
  return {
    stepId: review.id,
    component: review.component ?? null,
    componentDigest: null,
    point: "review",
    resultFormat: "ql-check-result/v1",
    outcome: "unavailable",
    exitCode: null,
    summary: "Not run",
    durationMs: 0,
    findings: [],
    findingsDropped: 0,
    notChecked: [],
    candidateDigest: digest,
  }
}

/**
 * Whether the review insists on another model family. Without a reviewer from one it is not run, and
 * says so: the working agent's own subagents never do it.
 */
export function needsOtherFamily(review: FactoryReviewDef): boolean {
  return (
    review.familyConstraint === "different-family" && review.fallbackOtherwise !== "fresh-session"
  )
}

export const noOtherFamily = (why: string): string =>
  `Needs a reviewer from another model family: ${why}.`

function standingOf(
  run: ResolvedFactoryRun,
  attempt: StageAttemptRecord,
  review: FactoryReviewDef,
  { digest, since, goesBack }: { digest: string; since: Since; goesBack: boolean },
): ReviewStanding {
  const last = lastReading(run, review.id)
  const handed = attempt.reviewAssignments?.findLast((each) => each.reviewId === review.id)
  // Who still reads goes on reading while code moves, and one that was left is not asked for again.
  const unanswered = handed !== undefined && !since.answered.has(handed.id)
  const left = unanswered && last?.record.candidateDigest === handed.candidateDigest
  if (last && (left || last.record.candidateDigest === digest))
    return { review, state: "settled", record: last.record }
  if (last && staysRead(last, review, since)) {
    const { record } = last
    if (record.outcome === "failed")
      return { review, state: "settled", record: stillFound(last, review, since) }
    const carried = last.attempt.attemptId !== attempt.attemptId
    const reason = "Passed in an earlier round; only what failed is read again."
    return { review, state: "settled", record: carried ? { ...record, reason } : record }
  }
  if (last && goesBack && last.attempt.attemptId === attempt.attemptId) {
    // What it found goes back to be fixed now; its second look comes with the fix.
    const record = stillFound(last, review, since)
    if (holdsStage(review, record, since.left)) return { review, state: "settled", record }
  }
  return handed && (unanswered || handed.candidateDigest === digest)
    ? { review, state: "at-work", assignment: handed }
    : { review, state: "open" }
}

/** What this review found on code that changed before its stage could end: nobody was shown it yet. */
export function unseenFindings(
  attempt: StageAttemptRecord,
  { id }: FactoryReviewDef,
): ComponentCheckRecord[] {
  const last = attempt.checkRecords?.findLast(
    (record) => record.point === "review" && record.stepId === id,
  )
  return last?.outcome === "failed" ? [last] : []
}

/** Every review the stage names, with where it stands on the code `digest` names. */
export function stageReviews(
  run: ResolvedFactoryRun,
  stage: FactoryStageDef,
  attempt: StageAttemptRecord,
  change: { files: readonly string[]; digest: string; since: Since },
): ReviewStanding[] {
  const goesBack = stage.to.some(({ fact }) => fact === "reviews.blocking")
  return (stage.parallel ?? []).flatMap((id): ReviewStanding[] => {
    const review = run.pinnedSpec.reviews[id]
    if (!review) return []
    const settled = (result: Partial<ComponentCheckRecord>): ReviewStanding[] => [
      {
        review,
        state: "settled",
        record: { ...reviewRecord(review, change.digest), ...result },
      },
    ]
    const off = offIn(run, review)
    if (off !== null) return settled({ ...switchedOff(off), status: "not-needed" })
    const reason = whyIdle(run, review, change.files)
    if (reason !== null)
      return settled({ outcome: "not-needed", status: "not-needed", summary: "Not needed", reason })
    // What a factory adds to Verify is read by helpers only.
    if (needsOtherFamily(review) && attempt.surface === "verify")
      return settled({ reason: noOtherFamily("none was available here") })
    return [standingOf(run, attempt, review, { ...change, goesBack })]
  })
}

/** Keep results on the running attempt; a change saved by someone else meanwhile is read again. */
export async function keepOnAttempt(
  ctx: Ctx,
  task: Task,
  attemptId: string,
  kept: Omit<Extract<ReducerEvent, { type: "attempt.recorded" }>, "type" | "attemptId">,
): Promise<Result<ResolvedFactoryRun>> {
  for (let tries = 0; ; tries++) {
    const run = await pinnedRunOf(ctx, task)
    if (run === null) return err({ code: "bad_args", message: "This task runs no factory." })
    const saved = await advance(ctx, task, {
      inputId: `keep:${attemptId}:${run.revision}:${ctx.clock.now()}:${tries}`,
      expectedRevision: run.revision,
      event: { type: "attempt.recorded", attemptId, ...kept },
    })
    if (saved.ok) return ok(saved.run)
    if (saved.code !== "conflict" || tries >= 5)
      return err({ code: "bad_args", message: saved.message })
  }
}
