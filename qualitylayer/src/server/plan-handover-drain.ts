// Server turn-boundary processor for deferred Plan handovers and unconsumed wakes (v15.0.1).

import { join } from "node:path"
import type { RunRecord } from "../core/run/contracts.ts"
import { wakeableTurnBoundary } from "../core/run/idle.ts"
import { consumePendingWakes, readPendingWakes, wakeBatches } from "../core/run/pending-wake.ts"
import {
  clearPendingHandover,
  isPlanningRunRecord,
  promotePlanningRun,
} from "../core/run/promote-build.ts"
import { listRuns, readRun } from "../core/run/registry.ts"
import { appendRunHostLog } from "../core/run/registry-host.ts"
import { sendToRun } from "../core/run/send-message.ts"
import { heldByPerson } from "../core/run/stop-guard.ts"
import type { Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import { locate } from "./api-projects.ts"
import { type FreshBuildLauncher, failPendingHandover, launchFreshBuild } from "./plan-handover.ts"
import { deliverApproval } from "./plan-wake.ts"

function isUserPaused(run: RunRecord): boolean {
  const cancelled =
    run.recovery?.generation === run.generation && run.recovery.state === "cancelled"
  return run.intent?.state === "paused" || cancelled
}

async function drainFreshHandover(
  ctx: Ctx,
  run: RunRecord,
  startFresh: FreshBuildLauncher,
): Promise<void> {
  const pending = run.pendingHandover
  if (pending?.mode !== "fresh") return
  const found = await locate(ctx, pending.task)
  if (!found.ok) {
    clearPendingHandover(ctx, run)
    return
  }
  // Dropping a part takes its handover back, also in the moment its task was looked up.
  if (readRun(ctx.home, run.id)?.pendingHandover?.mode !== "fresh") return
  try {
    await launchFreshBuild(ctx, found.data.task, run, startFresh, pending.gateId)
  } catch (cause) {
    failPendingHandover(ctx, run, cause instanceof Error ? cause.message : String(cause))
  }
}

function settleContinueMarker(ctx: Ctx, run: RunRecord, stage: string, taskKey: string): void {
  if (run.pendingHandover?.mode !== "continue") return
  if (stage === "implement" && isPlanningRunRecord(run)) promotePlanningRun(ctx, run, taskKey)
  else clearPendingHandover(ctx, run)
}

async function drainIdleWakes(ctx: Ctx, run: RunRecord): Promise<void> {
  if (run.handedOff || isUserPaused(run) || run.startupPrompt || run.terminalPrompt) return
  const taskRef =
    run.pendingHandover?.task ??
    run.task ??
    (run.purpose.kind === "task" ? run.purpose.task : undefined)
  if (!taskRef) return
  const found = await locate(ctx, taskRef)
  if (!found.ok) {
    clearPendingHandover(ctx, run)
    return
  }
  await deliverIdleWakes(ctx, run, found.data.task)
}

async function deliverIdleWakes(ctx: Ctx, run: RunRecord, task: Task) {
  if (run.nativeSession && (await heldByPerson(ctx, task, run.nativeSession))) return
  const taskKey = `${task.repoId}~${task.slug}`
  const rawWakes = await readPendingWakes(ctx, task)
  const startedAt = Date.parse(run.startedAt)
  const wakes =
    run.pendingHandover?.mode === "continue"
      ? rawWakes
      : rawWakes.filter((item) => !Number.isFinite(startedAt) || item.createdAt >= startedAt)
  if (wakes.length === 0) {
    settleContinueMarker(ctx, run, task.stage, taskKey)
    return
  }
  const approval = wakes.find(
    (item) => item.trigger.kind === "gate-approved" && item.trigger.target === "plan",
  )
  const shouldPromote =
    isPlanningRunRecord(run) && (run.pendingHandover?.mode === "continue" || approval)
  const target = shouldPromote ? promotePlanningRun(ctx, run, taskKey) : run
  if (target.generation !== run.generation) return
  if (approval) {
    await deliverApproval(ctx, task, target, approval)
    return
  }
  settleContinueMarker(ctx, target, task.stage, taskKey)
  try {
    // Each message fits one input frame; a delivered batch is consumed before the next goes.
    for (const batch of wakeBatches(wakes)) {
      const ids = batch.map((item) => item.id)
      appendRunHostLog(
        ctx.home,
        target.id,
        `wake:attempt kind=${batch[0]?.trigger.kind ?? "unknown"} count=${batch.length} via=server-turn-end`,
      )
      await sendToRun(ctx, target, batch.map((item) => item.prompt).join("\n"), {
        strictFlush: false,
      })
      await consumePendingWakes(ctx, task, `server-turn-end:${target.id}`, ids)
      appendRunHostLog(
        ctx.home,
        target.id,
        `wake:delivered kind=${batch[0]?.trigger.kind ?? "unknown"} count=${batch.length} via=server-turn-end`,
      )
    }
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause)
    appendRunHostLog(
      ctx.home,
      target.id,
      `wake:error kind=${wakes[0]?.trigger.kind ?? "unknown"} via=server-turn-end err=${JSON.stringify(reason)}`,
    )
    // Host socket unavailable or generation moved: leave pending-wake.json for next hook/resume.
  }
}

/**
 * Driven by server `run-changed` events whenever a managed run reaches an idle turn boundary.
 * Executes deferred fresh-build handovers and delivers any unconsumed pending wakes safely.
 */
export async function processRunTurnBoundary(
  ctx: Ctx,
  runId: string,
  startFresh: FreshBuildLauncher,
): Promise<void> {
  const run = readRun(ctx.home, runId)
  if (!run) return
  const fresh = run.pendingHandover?.mode === "fresh" && !run.pendingHandover.error
  // A planner that ended before its turn boundary was seen still hands over to the fresh build.
  if (fresh && (run.status === "stopped" || run.status === "failed")) {
    await drainFreshHandover(ctx, run, startFresh)
    return
  }
  if (run.status !== "running" || wakeableTurnBoundary(run) === undefined) return
  if (fresh) {
    await drainFreshHandover(ctx, run, startFresh)
    return
  }
  await drainIdleWakes(ctx, run)
}

/** Run records whose Plan handover still waits: the server checks them once as it starts. */
export function queuedHandoverPaths(home: string): string[] {
  return listRuns(home)
    .filter((run) => run.pendingHandover && !run.pendingHandover.error)
    .map((run) => join(home, "runs", run.id))
}
