// The worker `done` starts for a stage's review by another agent (`review stage-<assignment>`):
// that agent answers headless and read-only, and its answer becomes the review's record.

import { type Ctx, err, type Result } from "../../ctx.ts"
import { readAnswer } from "../done/answer.ts"
import { type CrossReviewResult, runCrossReview } from "../review/cross.ts"
import { readRun } from "../review/cross-runs.ts"
import type { CrossReviewStep, StageReviewPoint } from "../review/cross-step.ts"
import type { Task } from "../task/store.ts"
import { outsideFile } from "./stage-review-outside.ts"
import { assignedReview, handInStageReview } from "./stage-review-verdict.ts"

/** Record the answer; why it cannot be taken, or null. */
async function takeAnswer(
  ctx: Ctx,
  task: Task,
  step: CrossReviewStep,
  id: string,
  answer: string,
): Promise<string | null> {
  if (!readAnswer(answer, []).verdict) return `${step.name} gave no verdict`
  const assigned = await assignedReview(ctx, task, id)
  // The stage went on without it: there is nothing left to record on.
  if (!assigned?.open) return null
  const why = (await readRun(ctx, task, step.point))?.why
  const by = `${step.name} (${step.model})${why ? `, because ${why}` : ""}`
  const taken = await handInStageReview(ctx, task, assigned, answer, by)
  return taken.ok ? null : taken.error.message
}

export async function runStageReview(
  ctx: Ctx,
  task: Task,
  point: StageReviewPoint,
  step: CrossReviewStep | null,
): Promise<Result<CrossReviewResult>> {
  const id = point.slice("stage-".length)
  const assigned = await assignedReview(ctx, task, id)
  if (step === null || !assigned?.open)
    return err({ code: "bad_args", message: "QualityLayer starts this review itself." })
  return runCrossReview(ctx, task, point, {
    ...step,
    file: outsideFile(task, point),
    brief: await ctx.fs.readFile(assigned.assignment.briefFile),
    take: (answer) => takeAnswer(ctx, task, step, id, answer),
  })
}
