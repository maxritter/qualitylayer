// When a task's environment is stopped: at the task's end, or once nobody used it for a while.

import type { Ctx } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import { readEnded, readReviews } from "../done/reviews.ts"
import { runIsOver } from "../factory-runtime/background.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import { isArchived } from "../task/archive.ts"
import { type EnvironmentState, IDLE_MS, isStarting, ownParts } from "./state.ts"

/** A review at work may take longer; one that died never says so. */
const REVIEWED_MS = 3 * IDLE_MS

/** Whether one of Verify's own reviewers has not answered yet. */
async function judged(ctx: Ctx, runtimeDir: string): Promise<boolean> {
  const latest = (await readReviews(ctx, { runtimeDir })).slice(-2)
  const ended = await Promise.all(latest.map(({ id }) => readEnded(ctx, { runtimeDir }, id)))
  return ended.includes(null)
}

/** Whether a reviewer of the stage at work was handed this code and has not answered yet. */
function reviewed(run: ResolvedFactoryRun): boolean {
  const attempt = run.attempts.find(({ attemptId }) => attemptId === run.executingAttemptId)
  return (attempt?.reviewAssignments ?? []).some(
    ({ reviewId, candidateDigest }) =>
      !attempt?.checkRecords?.some(
        (record) =>
          record.point === "review" &&
          record.stepId === reviewId &&
          record.candidateDigest === candidateDigest,
      ),
  )
}

/**
 * The moment it is to stop, now or earlier when it is due; null while nothing of this task runs. What a
 * start that died left behind, and what belongs to a task that is over, is due at once.
 */
export async function environmentDue(
  ctx: Ctx,
  runtimeDir: string,
  state: EnvironmentState | null,
): Promise<number | null> {
  if (state === null || ownParts(state).length === 0) return null
  const now = ctx.clock.now()
  if (isStarting(state, now)) return state.usedAt + IDLE_MS
  const run = await readTaskFactoryRun(ctx, runtimeDir).catch(() => null)
  const cutOff = state.starting !== undefined
  if (run === null || cutOff || runIsOver(run) || (await isArchived(ctx, { runtimeDir })))
    return now
  const working = reviewed(run) || (await judged(ctx, runtimeDir))
  return state.usedAt + (working ? REVIEWED_MS : IDLE_MS)
}
