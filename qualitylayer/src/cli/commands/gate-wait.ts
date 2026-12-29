// `qualitylayer gate wait [--wait-seconds <n>]`: event-driven wait for a gate decision, comments or
// a running review in outside-App sessions, so the agent wakes immediately when the person acts in
// the App or the reviewers finish.

import { ownDecision } from "../../core/factory-runtime/person-request.ts"
import { outsideReviews } from "../../core/factory-runtime/stage-review-outside.ts"
import * as gate from "../../core/gate/gate.ts"
import { waitingShips } from "../../core/next/ship.ts"
import { resolveBoundRepo } from "../../core/paths.ts"
import {
  TASK_GONE,
  taskGone,
  waitForRuntimeChange,
  waitSliceMs,
} from "../../core/run/watch-runtime.ts"
import { reconcilePickerCompletions } from "../../core/task/picker-completion.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { heardBefore, reviewWithoutGate, shipNext, standingGateReply } from "./gate-wait-reply.ts"
import { parseArgs } from "./shared.ts"
import { makeHeldCall, type ShownStop } from "./stop-shown.ts"
import { parseWaitSeconds } from "./wait-seconds.ts"

const WAIT_USAGE = "usage: qualitylayer gate wait [--wait-seconds <1..540>]"

function parseWaitArgs(rest: string[]): Result<number | undefined> {
  const { positional, flags } = parseArgs(rest, ["wait-seconds"])
  if (positional.length > 0) return err({ code: "bad_args", message: WAIT_USAGE })
  return parseWaitSeconds(flags["wait-seconds"])
}

/**
 * The approval closed the task, so no open one is left to wait on: the wait names its closing step.
 * Null when no approved task waits for that.
 */
export async function closedWait(ctx: Ctx): Promise<Record<string, unknown> | null> {
  const repo = await resolveBoundRepo(ctx)
  const slug = repo.ok ? (await waitingShips(ctx, repo.data))[0]?.slug : undefined
  return slug === undefined
    ? null
    : { decision: "approved", target: gate.FINAL, task: slug, then_do: shipNext(slug) }
}

async function checkGateWait(ctx: Ctx, task: Task): Promise<Record<string, unknown> | null> {
  if (await taskGone(ctx, task)) return { decision: "none", target: task.stage, then_do: TASK_GONE }
  await reconcilePickerCompletions(ctx, task).catch(() => {})
  const own = (await outsideReviews(ctx, task)) ?? (await ownDecision(ctx, task))
  if (own) return own.waiting ? null : own
  const current = await gate.readGate(ctx, task)
  if (current === null || (await heardBefore(ctx, task, current)))
    return reviewWithoutGate(ctx, task)
  return standingGateReply(ctx, task, current)
}

/** The wait's own words, after where the person reads the stop while the call to it did not arrive. */
const missedCall = (missed: ShownStop | null, wait: string) =>
  missed === null ? { then_do: wait } : { url: missed.url, then_do: `${missed.words} ${wait}` }

export async function waitGateCmd(ctx: Ctx, task: Task, rest: string[]): Promise<Result<unknown>> {
  const seconds = parseWaitArgs(rest)
  if (!seconds.ok) return seconds
  const missed = await makeHeldCall(ctx, task).catch(() => null)
  const resolved = await waitForRuntimeChange(
    task.runtimeDir,
    () => checkGateWait(ctx, task),
    waitSliceMs(ctx, seconds.data),
  )
  if (resolved !== null) return ok(resolved)
  const read = await gate.readGate(ctx, task)
  const current = read !== null && (await heardBefore(ctx, task, read)) ? null : read
  const what =
    current === null || current.waitsFor !== undefined
      ? "the review"
      : "the person's decision in the QualityLayer App"
  return ok({
    status: "waiting",
    waiting: true,
    gate: current?.target ?? task.stage,
    ...missedCall(
      missed,
      `Still waiting for ${what}. Run \`qualitylayer gate wait --json\` again.`,
    ),
  })
}
