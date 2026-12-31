import type { Ctx } from "../../ctx.ts"
import { livenessOf } from "../live/liveness.ts"
import { readLive } from "../live/read.ts"
import { type RunRecord, STOPPED_LABEL, stoppedReason } from "../run/contracts.ts"
import { plannerExited } from "../run/planner-exit.ts"
import { listRuns } from "../run/registry.ts"
import { asksInAgent } from "../task/sides.ts"
import { readSession, type Task } from "../task/store.ts"
import { REVIEW_STAGE } from "./types.ts"
import { stageCalls } from "./workflow-state.ts"

/**
 * What an open task waits on that its records alone do not say, as Home and the sidebar do: a factory's
 * own stage at its gate or out of fix rounds, or an agent that stopped.
 */
export async function heldFor(
  ctx: Ctx,
  task: Task,
): Promise<{ status: string; since?: number } | null> {
  const called = await stageCalls(ctx, task)
  if (called !== null) return { status: REVIEW_STAGE, since: called }
  const run = latestRun(ctx, `${task.repoId}~${task.slug}`)
  const ended = stoppedReason(run?.intent) !== null || (await agentEnded(ctx, task, run))
  return ended ? { status: STOPPED_LABEL } : null
}

async function agentEnded(ctx: Ctx, task: Task, run: RunRecord | undefined): Promise<boolean> {
  const signals = await readLive(ctx, task).catch(() => null)
  const state = signals === null ? "none" : livenessOf(signals, ctx.clock.now()).state
  if (state === "stopped") return true
  // A planner that ended before it gave a sign of its own is known by its run alone.
  if (state === "turn-end" || state === "permission") return false
  if (run === undefined || task.stage !== "plan" || asksInAgent(task)) return false
  const agent = signals?.agent ?? (await readSession(ctx, task))?.agent
  return plannerExited(run, { session: signals?.sessionId, agent })
}

/** The task a run works for, also one it was started to make. */
const taskOf = ({ purpose, task }: RunRecord) =>
  purpose.kind === "task" ? purpose.task : purpose.kind === "new-task" ? task : undefined

/** A newer run of the task supersedes what an earlier one stopped on. */
const latestRun = (ctx: Ctx, ref: string) =>
  listRuns(ctx.home)
    .filter((run) => taskOf(run) === ref)
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))[0]
