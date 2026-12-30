// The running product for a stage's reviews: started once before its reviewers are, and a review that
// needs it is not run where it does not start. That is no failure of the change.

import type { Ctx } from "../../ctx.ts"
import type {
  ComponentCheckRecord,
  FactoryReviewDef,
  FactoryStageDef,
  ResolvedFactoryRun,
} from "../../factory-contracts.ts"
import type { EnvironmentState } from "../environment/state.ts"
import { environmentUp } from "../environment/up.ts"
import { ranOn, reviewerSection } from "../environment/words.ts"
import type { Task } from "../task/store.ts"
import { keepOnAttempt, reviewRecord } from "./stage-reviews.ts"
import { pinnedRunOf } from "./stage-text.ts"

export const needsEnvironment = (
  stage: Pick<FactoryStageDef, "needs">,
  review?: Pick<FactoryReviewDef, "needs">,
): boolean => stage.needs !== undefined || review?.needs !== undefined

/** What the reviewers are told of the running product, or why there is none. */
export type ForReviews =
  | { section: string; ranOn: string; down?: never }
  | { down: string; section?: never; ranOn?: never }

/** What did not start, and why; null where every part runs. */
export function whatFailed(state: EnvironmentState | null): string | null {
  const failed = state?.parts.find((part) => part.state === "failed")
  return failed ? `The environment did not start. ${failed.id}: ${failed.why ?? "no reason"}` : null
}

export async function environmentForReviews(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
): Promise<ForReviews> {
  try {
    const state = await environmentUp(ctx, task, run)
    const down = state === null ? "This factory declares no environment." : whatFailed(state)
    return down === null
      ? {
          section: reviewerSection(state as EnvironmentState),
          ranOn: ranOn(state as EnvironmentState),
        }
      : { down }
  } catch (cause) {
    const why = cause instanceof Error ? cause.message : String(cause)
    return { down: `The environment did not start. ${why}` }
  }
}

/** The record of a review the running product kept from running. */
export const notRunWithout = (
  review: FactoryReviewDef,
  digest: string,
  down: string,
): ComponentCheckRecord => ({
  ...reviewRecord(review, digest),
  reason: down,
  waitsFor: "environment",
})

/** The product runs again: the reviews it kept from running are open once more. */
export async function askAgain(ctx: Ctx, task: Task): Promise<string[]> {
  const run = await pinnedRunOf(ctx, task)
  const attempt = run?.attempts.find((each) => each.attemptId === run.executingAttemptId)
  const waiting = attempt?.checkRecords?.filter(({ waitsFor }) => waitsFor === "environment") ?? []
  if (!attempt || waiting.length === 0) return []
  // A record that names no code settles nothing.
  const records = waiting.map((record) => ({ ...record, candidateDigest: "" }))
  await keepOnAttempt(ctx, task, attempt.attemptId, { records })
  return waiting.map(({ stepId }) => stepId)
}
