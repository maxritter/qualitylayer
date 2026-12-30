import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { zeroTokens } from "./prices.ts"
import { type ReviewCost, readReviewCosts, reviewCostId } from "./reviews.ts"
import type { CostCollector } from "./task-cost-collect.ts"

type LegacyJsonReview = {
  state: string
  name: string
  model: string
  started: number
  ended?: number
  pid?: number
}

async function readJsonReview(
  ctx: Ctx,
  task: { runtimeDir: string },
  point: string,
): Promise<LegacyJsonReview | null> {
  try {
    const run = JSON.parse(await ctx.fs.readFile(join(task.runtimeDir, `review-${point}.json`)))
    return typeof run?.state === "string" &&
      typeof run?.name === "string" &&
      typeof run?.model === "string" &&
      typeof run?.started === "number"
      ? run
      : null
  } catch {
    return null
  }
}

function reviewDescription(review: ReviewCost): string {
  if (review.point === "question") return `${review.name} answering questions on the change`
  if (review.point === "another")
    return `${review.name} reviewing the change, asked from the Review workspace`
  return `${review.name} ${review.point} review`
}

export async function collectReviewCosts(collector: CostCollector): Promise<void> {
  const { ctx, task } = collector
  const reviewCosts = await readReviewCosts(ctx, task)
  for (const review of reviewCosts) {
    const row = collector.rowOf(
      { prompt: "You are reviewing: the change", brief: { helper: null } },
      review.id,
      reviewDescription(review),
    )
    row.first = review.started
    row.last = review.ended
    row.agent = review.by
    for (const [index, call] of review.calls.entries())
      collector.record(review.by, review.id, { ...call, id: String(index) }, row)
    if (review.missing) {
      row.missing = true
      collector.missing++
    }
  }
  // Older ephemeral reviews left no usage. Their cost is unknown, never zero.
  for (const point of ["plan", "verify"] as const) {
    const run = await readJsonReview(ctx, task, point)
    if (!run || typeof run.pid !== "number" || run.state === "running") continue
    const id = reviewCostId({ point, started: run.started })
    // A panel's members keep a row each (`-<seat>` ids, started a moment after the panel's record).
    if (reviewCosts.some((r) => r.point === point && r.started >= run.started)) continue
    const row = collector.rowOf(
      { prompt: "You are reviewing: the change", brief: { helper: null } },
      id,
      `${run.name} ${point} review`,
    )
    row.first = run.started
    row.last = run.ended ?? run.started
    row.missing = true
    row.byModel[run.model] = zeroTokens()
    collector.missing++
  }
}
