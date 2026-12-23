// A review wakes the agent that ended its turn for it. Its worker does that itself, so one that is
// killed outright leaves the agent waiting. While a run rests at the end of its turn with a review
// running, the server looks whether the worker is still there, and wakes the agent once if not.

import { admit } from "../core/licensing-client/admission.ts"
import { type ReviewRun, readRun as readReview } from "../core/review/cross-runs.ts"
import { reviewFile } from "../core/review/cross-step.ts"
import { wakeReviewed } from "../core/review/review-wake.ts"
import type { RunRecord } from "../core/run/contracts.ts"
import { wakeableTurnBoundary } from "../core/run/idle.ts"
import { toldOfReview } from "../core/run/pending-wake.ts"
import { listRuns, readRun } from "../core/run/registry.ts"
import { pidAlive } from "../core/self.ts"
import type { Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import { locate } from "./api-projects.ts"

const LOOK_MS = 5_000
const POINTS = ["plan", "build", "verify"] as const

/** The worker is gone and nobody told the agent; its own ending tells it while it still runs. */
async function lostReview(
  ctx: Ctx,
  task: Task,
  review: ReviewRun,
  restingSince: number,
): Promise<boolean> {
  if (review.state !== "failed" || (review.ended ?? 0) < restingSince) return false
  if (review.pid === undefined || pidAlive(review.pid)) return false
  return !(await toldOfReview(ctx, task, review.point, review.started))
}

function restingAt(run: RunRecord): number | null {
  const sequence = wakeableTurnBoundary(run)
  const stop = run.runEvents?.findLast((event) => event.sequence === sequence)
  return sequence === undefined || !stop ? null : Date.parse(stop.at)
}

export class ReviewWatch {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  /** One look at a run at a time, or two could both find the agent untold. */
  private readonly looking = new Map<string, Promise<void>>()

  constructor(
    private readonly ctx: Ctx,
    private readonly everyMs = LOOK_MS,
  ) {}

  /** The runs whose review ended, or still runs, from before this server started. */
  resume(): void {
    for (const run of listRuns(this.ctx.home))
      if (run.status === "running") void this.look(run.id).catch(() => {})
  }

  /** Called when a run changed; looks again only while it rests with a review running. */
  look(id: string): Promise<void> {
    const look = (this.looking.get(id) ?? Promise.resolve())
      .catch(() => {})
      .then(() => this.check(id))
      .finally(() => {
        if (this.looking.get(id) === look) this.looking.delete(id)
      })
    this.looking.set(id, look)
    return look
  }

  private async check(id: string): Promise<void> {
    clearTimeout(this.timers.get(id))
    this.timers.delete(id)
    const run = readRun(this.ctx.home, id)
    const since = run ? restingAt(run) : null
    const ref = run?.task ?? (run?.purpose.kind === "task" ? run.purpose.task : undefined)
    if (since === null || ref === undefined) return
    const found = await locate(this.ctx, ref)
    if (!found.ok) return
    const { task } = found.data
    const reviews = await Promise.all(POINTS.map((point) => readReview(this.ctx, task, point)))
    for (const review of reviews) {
      if (review === null || !(await lostReview(this.ctx, task, review, since))) continue
      if ((await admit(this.ctx)).ok)
        await wakeReviewed(this.ctx, task, review, reviewFile(task, review.point))
    }
    if (!reviews.some((review) => review?.state === "running")) return
    const timer = setTimeout(() => void this.look(id).catch(() => {}), this.everyMs)
    timer.unref?.()
    this.timers.set(id, timer)
  }

  stop(): void {
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
  }
}
