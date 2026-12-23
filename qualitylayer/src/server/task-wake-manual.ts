// The App's "Wake agent": delivers a task's kept wakes now, to its running session or a resumed one.

import type { RunRecord } from "../core/run/contracts.ts"
import { controlRun } from "../core/run/control.ts"
import {
  consumePendingWakes,
  type PendingWakeRecord,
  readPendingWakes,
  wakeBatches,
} from "../core/run/pending-wake.ts"
import {
  clearPendingHandover,
  isPlanningRunRecord,
  promotePlanningRun,
} from "../core/run/promote-build.ts"
import { appendRunHostLog } from "../core/run/registry-host.ts"
import { sendToRun } from "../core/run/send-message.ts"
import type { Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import { prepareRunResume } from "./runs-resume.ts"
import { canAutoResume, newestTaskRun, taskRunsSorted, type WakeOutcome } from "./task-wake.ts"

async function deliverManualToRunning(
  ctx: Ctx,
  task: Task,
  run: RunRecord,
  wakes: readonly PendingWakeRecord[],
  fallbackPrompt: string,
): Promise<WakeOutcome | null> {
  const taskKey = `${task.repoId}~${task.slug}`
  const hasPlanApproval = wakes.some(
    (item) => item.trigger.kind === "gate-approved" && item.trigger.target === "plan",
  )
  const target =
    (hasPlanApproval || run.pendingHandover?.mode === "continue") && isPlanningRunRecord(run)
      ? promotePlanningRun(ctx, run, taskKey)
      : run
  const batches = wakes.length > 0 ? wakeBatches(wakes) : []
  const kind = wakes[0]?.trigger.kind ?? "manual"
  appendRunHostLog(
    ctx.home,
    target.id,
    `wake:manual kind=${kind} count=${wakes.length} via=server-manual-wake`,
  )
  try {
    if (batches.length > 0) {
      for (const batch of batches) {
        await sendToRun(ctx, target, batch.map((item) => item.prompt).join("\n"), {
          strictFlush: false,
        })
        await consumePendingWakes(
          ctx,
          task,
          `server-manual-wake:${target.id}`,
          batch.map((item) => item.id),
        )
      }
    } else {
      await sendToRun(ctx, target, fallbackPrompt, { strictFlush: false })
    }
    clearPendingHandover(ctx, target)
    appendRunHostLog(
      ctx.home,
      target.id,
      `wake:delivered kind=${kind} count=${wakes.length} via=server-manual-wake`,
    )
    return { status: "delivered", runId: target.id, mode: "injected" }
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause)
    appendRunHostLog(
      ctx.home,
      target.id,
      `wake:error kind=${kind} via=server-manual-wake err=${JSON.stringify(reason)}`,
    )
    return null
  }
}

function hasTaskHandoverError(runs: readonly RunRecord[], taskKey: string): boolean {
  return runs.some(
    (entry) => entry.pendingHandover?.task === taskKey && Boolean(entry.pendingHandover.error),
  )
}

/** Resumes a stopped session with the task's wakes; null when the run could not be resumed. */
async function resumeWithWakes(
  ctx: Ctx,
  task: Task,
  run: RunRecord,
  wakes: Awaited<ReturnType<typeof readPendingWakes>>,
): Promise<WakeOutcome | null> {
  const first = wakes[0]
  const promoteOnPlan = first?.trigger.kind === "gate-approved" && first.trigger.target === "plan"
  const taskKey = `${task.repoId}~${task.slug}`
  const target =
    (promoteOnPlan || run.pendingHandover?.mode === "continue") && isPlanningRunRecord(run)
      ? promotePlanningRun(ctx, run, taskKey)
      : run
  appendRunHostLog(
    ctx.home,
    target.id,
    `wake:manual kind=${first?.trigger.kind ?? "manual"} count=${wakes.length} via=server-manual-resume`,
  )
  try {
    await controlRun(
      ctx,
      target,
      { action: "resume", mode: "continue", generation: target.generation },
      { prepareResume: (current, choice) => prepareRunResume(ctx, current, choice, false) },
    )
    if (wakes.length > 0) {
      await consumePendingWakes(
        ctx,
        task,
        `server-manual-resume:${target.id}`,
        wakes.map((item) => item.id),
      )
    }
    clearPendingHandover(ctx, target)
    appendRunHostLog(
      ctx.home,
      target.id,
      `wake:delivered kind=${first?.trigger.kind ?? "manual"} count=${wakes.length} via=server-manual-resume`,
    )
    return { status: "delivered", runId: target.id, mode: "resumed" }
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause)
    appendRunHostLog(
      ctx.home,
      target.id,
      `wake:error kind=${first?.trigger.kind ?? "manual"} via=server-manual-resume err=${JSON.stringify(reason)}`,
    )
    return null
  }
}

/**
 * Manually retry undelivered wakes for a task (from the App's "Wake agent" action).
 * Injects pending wakes into a running managed session or resumes a stopped session, and logs to host.log.
 */
export async function retryPendingWakes(ctx: Ctx, task: Task): Promise<WakeOutcome> {
  const wakes = await readPendingWakes(ctx, task)
  const taskKey = `${task.repoId}~${task.slug}`
  const runs = taskRunsSorted(ctx, task)
  const run = newestTaskRun(ctx, task)
  const hasError = hasTaskHandoverError(runs, taskKey)
  const copyCommand =
    task.stage === "implement"
      ? `qualitylayer build start --task ${task.slug}`
      : `qualitylayer next --task ${task.slug}`
  if (wakes.length === 0 && !hasError) return { status: "no-wake-needed" }

  if (run && run.status === "running" && !run.startupPrompt && !run.terminalPrompt) {
    const delivered = await deliverManualToRunning(
      ctx,
      task,
      run,
      wakes,
      `Continue task ${task.slug}: run \`${copyCommand}\` and follow the next step.`,
    )
    if (delivered) return delivered
  }

  if (run && canAutoResume(run)) {
    const resumed = await resumeWithWakes(ctx, task, run, wakes)
    if (resumed) return resumed
  }

  return {
    status: "queued-for-external",
    ...(wakes[0] ? { wakeId: wakes[0].id } : {}),
    ...(run?.nativeSession ? { sessionId: run.nativeSession } : {}),
    canTakeOverInApp: Boolean(run?.nativeSession),
    copyCommand,
  }
}
