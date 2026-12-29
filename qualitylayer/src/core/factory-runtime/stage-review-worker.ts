// The worker `verify judge` starts for a stage's review by another agent (`review stage-<assignment>`):
// that agent answers headless and read-only, and its lines become the review's record.

import { type Ctx, err, type Result } from "../../ctx.ts"
import { type CrossReviewResult, runCrossReview } from "../review/cross.ts"
import type { CrossReviewStep, StageReviewPoint } from "../review/cross-step.ts"
import type { Task } from "../task/store.ts"
import { outsideFile } from "./stage-review-outside.ts"
import { assignedReview, finishReview, recordReviewLine } from "./stage-review-verdict.ts"

/** `FAIL high src/a.ts:12 what goes wrong`, also as a list item, a heading or `[FAIL]`. */
const LINE = /^(?:\d+[.)])?[>*•#`[ \t-]*(PASS|FAIL)\b(.*)$/gm

/** Record the answer's verdict lines; why it cannot be taken, or null. */
async function takeAnswer(
  ctx: Ctx,
  task: Task,
  step: CrossReviewStep,
  id: string,
  answer: string,
): Promise<string | null> {
  const said = [...answer.matchAll(LINE)].map(([, verdict = "", rest = ""]) => ({
    verdict,
    text: rest.replace(/^[\s:*`·\]-]+/, ""),
  }))
  const fails = said.filter(({ verdict }) => verdict === "FAIL")
  if (fails.length > 0 && fails.every(({ text }) => text === ""))
    return `${step.name} said FAIL without saying what fails`
  const lines = said.filter(({ text }) => text !== "")
  if (lines.length === 0) return `${step.name} gave no verdict line`
  const assigned = await assignedReview(ctx, task, id)
  // The stage went on without it: there is nothing left to record on.
  if (!assigned?.open) return null
  for (const { verdict, text } of lines)
    await recordReviewLine(ctx, task, assigned, { item: "review", verdict, text })
  const finished = await finishReview(ctx, task, assigned, `${step.name} (${step.model})`)
  return finished.ok ? null : finished.error.message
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
