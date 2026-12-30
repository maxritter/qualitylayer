import { type ReviewRun, readRun } from "../../src/core/review/cross-runs.ts"
import type { ReviewPoint } from "../../src/core/review/cross-step.ts"
import type { Task } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"

/** The review once it has ended, one way or another; null when none was started. */
export async function waitForReview(
  ctx: Ctx,
  task: Task,
  point: ReviewPoint,
): Promise<ReviewRun | null> {
  for (;;) {
    const run = await readRun(ctx, task, point)
    if (run?.state !== "running") return run
    await Bun.sleep(200)
  }
}
