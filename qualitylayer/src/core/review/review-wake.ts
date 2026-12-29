import type { Ctx } from "../../ctx.ts"
import { wakeTaskSession } from "../../server/task-wake.ts"
import { dropWakes } from "../run/pending-wake.ts"
import type { Task } from "../task/store.ts"
import { couldNotRunLine, reviewerOf } from "./cross-handles.ts"
import type { ReviewRun } from "./cross-runs.ts"
import { isStagePoint } from "./cross-step.ts"

/** The agent was told to end its turn until the review finishes: every way it settles wakes it. */
export async function wakeReviewed(
  ctx: Ctx,
  task: Task,
  run: ReviewRun,
  file: string,
): Promise<void> {
  const { point } = run
  // The agent waits for a stage's review with `gate wait`, which sees the run settle.
  if (isStagePoint(point)) return
  const ended =
    run.state === "failed"
      ? couldNotRunLine(run)
      : run.state === "timed_out"
        ? `${reviewerOf(run)} ran out of time on the ${run.point === "plan" ? "Plan" : "change"}`
        : undefined
  await wakeTaskSession(ctx, task, {
    kind: "review-done",
    point,
    reviewer: run.name,
    file,
    findings: run.findings ?? 0,
    ...(ended !== undefined ? { ended } : {}),
  }).catch(() => undefined)
}

/** The planner reopened its gate on the settled review, which is all this wake asks for. */
export const dropPlanReviewWake = (ctx: Ctx, task: Task): Promise<void> =>
  dropWakes(
    ctx,
    task,
    "gate-open",
    (trigger) => trigger.kind === "review-done" && trigger.point === "plan",
  )
