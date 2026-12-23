// Unified event-driven wake & Plan handover coordinator for QualityLayer App actions (v15.0.1).
// Every App mutation persists durably (`pending-wake.json` / `pendingHandover`) and NEVER kills or
// pastes into an active turn: idle runs receive the wake immediately (with in-place Plan → Build
// promotion), busy runs finish their current turn cleanly before transitioning, and stopped runs
// auto-resume cleanly.

import { readConfig } from "../core/config.ts"
import type { PlanHandover } from "../core/config-values.ts"
import type { RunRecord } from "../core/run/contracts.ts"
import { controlRun } from "../core/run/control.ts"
import { wakeableTurnBoundary } from "../core/run/idle.ts"
import { runTaskLeaseKey } from "../core/run/lease.ts"
import {
  consumePendingWakes,
  enqueuePendingWake,
  type PendingWakeRecord,
  type WakeTrigger,
} from "../core/run/pending-wake.ts"
import { isPlanningRunRecord, promotePlanningRun } from "../core/run/promote-build.ts"
import { listRuns, updateRun } from "../core/run/registry.ts"
import { appendRunHostLog } from "../core/run/registry-host.ts"
import { sendToRun } from "../core/run/send-message.ts"
import { heldByPerson, releaseHeld } from "../core/run/stop-guard.ts"
import type { Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import { type FreshBuildLauncher, launchFreshBuild } from "./plan-handover.ts"
import { sendPlanWake } from "./plan-wake.ts"
import { prepareRunResume } from "./runs-resume.ts"

export type HandoverChoice = PlanHandover | "manual"

export type WakeOptions = {
  handover?: HandoverChoice
  gateId?: string
  startFresh?: FreshBuildLauncher
}

export type WakeOutcome =
  | {
      status: "delivered"
      runId: string
      mode: "injected" | "resumed" | "fresh"
      handover?: HandoverChoice
    }
  | {
      status: "queued-for-turn-end"
      runId: string
      wakeId?: string
      handover?: HandoverChoice
    }
  | {
      status: "queued-for-external"
      wakeId?: string
      handover?: HandoverChoice
      sessionId?: string
      canTakeOverInApp: boolean
      copyCommand: string
    }
  | { status: "no-wake-needed"; handover?: HandoverChoice }

export function taskRunsSorted(ctx: Ctx, task: Task): RunRecord[] {
  const key = `${task.repoId}~${task.slug}`
  return listRuns(ctx.home)
    .filter((run) => runTaskLeaseKey(run) === key)
    .sort(
      (a, b) =>
        (Date.parse(b.startedAt) || 0) - (Date.parse(a.startedAt) || 0) ||
        b.generation - a.generation ||
        b.id.localeCompare(a.id),
    )
}

export function newestTaskRun(ctx: Ctx, task: Task): RunRecord | null {
  const runs = taskRunsSorted(ctx, task)
  const active = runs.find((run) => ["running", "starting", "validated"].includes(run.status))
  if (active) return active
  const resumable = runs.find((run) => canAutoResume(run))
  return resumable ?? runs[0] ?? null
}

export function userPaused(run: RunRecord): boolean {
  const cancelled =
    run.recovery?.generation === run.generation && run.recovery.state === "cancelled"
  return run.intent?.state === "paused" || cancelled
}

function isControllableRunning(run: RunRecord): boolean {
  return run.status === "running" && !userPaused(run) && !run.startupPrompt && !run.terminalPrompt
}

export function canAutoResume(run: RunRecord): boolean {
  if (userPaused(run) || run.agent === "other" || !run.nativeSession) return false
  return run.status === "stopped" || run.status === "failed"
}

function recordPendingHandover(
  ctx: Ctx,
  run: RunRecord,
  mode: PlanHandover,
  taskKey: string,
  gateId?: string,
): void {
  try {
    updateRun(ctx.home, run.id, run.generation, {
      pendingHandover: {
        mode,
        task: taskKey,
        ...(gateId ? { gateId } : {}),
        requestedAt: new Date(ctx.clock.now()).toISOString(),
      },
    })
  } catch {
    // Generation changed concurrently; durable pending-wake.json / gate.json remain intact.
  }
}

async function handleFreshPlanHandover(
  ctx: Ctx,
  task: Task,
  run: RunRecord | null,
  options?: WakeOptions,
): Promise<WakeOutcome> {
  const taskKey = `${task.repoId}~${task.slug}`
  const planner = run && isPlanningRunRecord(run) ? run : null
  // A planner mid-turn, even one waiting on a permission prompt, hands over at its turn boundary.
  if (
    planner?.status === "running" &&
    !userPaused(planner) &&
    wakeableTurnBoundary(planner) === undefined
  ) {
    recordPendingHandover(ctx, planner, "fresh", taskKey, options?.gateId)
    return { status: "queued-for-turn-end", runId: planner.id, handover: "fresh" }
  }
  if (options?.startFresh) {
    try {
      const launched = await launchFreshBuild(
        ctx,
        task,
        planner,
        options.startFresh,
        options.gateId,
      )
      if (launched) {
        return { status: "delivered", runId: launched.id, mode: "fresh", handover: "fresh" }
      }
    } catch {
      // Fall through so the UI keeps the approval and offers Start the build.
    }
  }
  return {
    status: "queued-for-external",
    handover: "fresh",
    ...(run?.nativeSession ? { sessionId: run.nativeSession } : {}),
    canTakeOverInApp: Boolean(run?.nativeSession),
    copyCommand: `qualitylayer build start --task ${task.slug}`,
  }
}

async function tryDeliverToIdleRun(
  ctx: Ctx,
  task: Task,
  run: RunRecord,
  wake: PendingWakeRecord,
  promoteOnPlan: boolean,
): Promise<string | null> {
  try {
    const taskKey = `${task.repoId}~${task.slug}`
    const target =
      promoteOnPlan && isPlanningRunRecord(run) ? promotePlanningRun(ctx, run, taskKey) : run
    if (promoteOnPlan) {
      if (target.generation !== run.generation) return null
      await sendPlanWake(ctx, task, target, wake, `server-inject:${target.id}`)
      return target.id
    }
    appendRunHostLog(
      ctx.home,
      target.id,
      `wake:attempt kind=${wake.trigger.kind} wake=${wake.id.slice(0, 8)} via=server-inject`,
    )
    await sendToRun(ctx, target, wake.prompt, { strictFlush: false })
    await consumePendingWakes(ctx, task, `server-inject:${target.id}`, [wake.id])
    appendRunHostLog(
      ctx.home,
      target.id,
      `wake:delivered kind=${wake.trigger.kind} wake=${wake.id.slice(0, 8)} via=server-inject`,
    )
    return target.id
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause)
    appendRunHostLog(
      ctx.home,
      run.id,
      `wake:error kind=${wake.trigger.kind} wake=${wake.id.slice(0, 8)} via=server-inject err=${JSON.stringify(reason)}`,
    )
    return null
  }
}

async function tryDeliverByResume(
  ctx: Ctx,
  task: Task,
  run: RunRecord,
  wake: PendingWakeRecord,
  promoteOnPlan: boolean,
): Promise<string | null> {
  try {
    const taskKey = `${task.repoId}~${task.slug}`
    const target =
      promoteOnPlan && isPlanningRunRecord(run) ? promotePlanningRun(ctx, run, taskKey) : run
    appendRunHostLog(
      ctx.home,
      target.id,
      `wake:attempt kind=${wake.trigger.kind} wake=${wake.id.slice(0, 8)} via=server-resume`,
    )
    await controlRun(
      ctx,
      target,
      { action: "resume", mode: "continue", generation: target.generation },
      { prepareResume: (current, choice) => prepareRunResume(ctx, current, choice, false) },
    )
    await consumePendingWakes(ctx, task, `server-resume:${target.id}`, [wake.id])
    appendRunHostLog(
      ctx.home,
      target.id,
      `wake:delivered kind=${wake.trigger.kind} wake=${wake.id.slice(0, 8)} via=server-resume`,
    )
    return target.id
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause)
    appendRunHostLog(
      ctx.home,
      run.id,
      `wake:error kind=${wake.trigger.kind} wake=${wake.id.slice(0, 8)} via=server-resume err=${JSON.stringify(reason)}`,
    )
    return null
  }
}

type RunningDeliveryOptions = {
  promoteOnPlan: boolean
  gateId?: string
  handover?: HandoverChoice
}

async function tryDeliverToRunningRun(
  ctx: Ctx,
  task: Task,
  run: RunRecord,
  wake: PendingWakeRecord,
  opts: RunningDeliveryOptions,
): Promise<WakeOutcome | null> {
  const tag = opts.handover ? { handover: opts.handover } : {}
  if (wakeableTurnBoundary(run) !== undefined) {
    const runId = await tryDeliverToIdleRun(ctx, task, run, wake, opts.promoteOnPlan)
    if (runId !== null) return { status: "delivered", runId, mode: "injected", ...tag }
  }
  if (opts.promoteOnPlan) {
    const taskKey = `${task.repoId}~${task.slug}`
    const target = isPlanningRunRecord(run) ? promotePlanningRun(ctx, run, taskKey) : run
    recordPendingHandover(ctx, target, "continue", taskKey, opts.gateId)
  }
  return { status: "queued-for-turn-end", runId: run.id, wakeId: wake.id, ...tag }
}

async function wakeManagedOrExternal(
  ctx: Ctx,
  task: Task,
  trigger: WakeTrigger,
  options?: WakeOptions,
  handover?: HandoverChoice,
): Promise<WakeOutcome> {
  const wake = await enqueuePendingWake(ctx, task, trigger)
  const run = newestTaskRun(ctx, task)
  const promoteOnPlan = trigger.kind === "gate-approved" && trigger.target === "plan"
  const tag = handover ? { handover } : {}

  // The person told this session to stop: what they did not do themselves waits until they go on.
  if (run?.nativeSession && (await heldByPerson(ctx, task, run.nativeSession)))
    return { status: "queued-for-turn-end", runId: run.id, wakeId: wake.id, ...tag }

  if (run && isControllableRunning(run)) {
    const outcome = await tryDeliverToRunningRun(ctx, task, run, wake, {
      promoteOnPlan,
      gateId: options?.gateId,
      handover,
    })
    if (outcome) return outcome
  }

  // A menu is open in its terminal: the wake goes out when it closes (processRunTurnBoundary).
  if (run?.status === "running" && run.terminalPrompt === "menu")
    return { status: "queued-for-turn-end", runId: run.id, wakeId: wake.id, ...tag }

  if (run && canAutoResume(run)) {
    const runId = await tryDeliverByResume(ctx, task, run, wake, promoteOnPlan)
    if (runId !== null) return { status: "delivered", runId, mode: "resumed", ...tag }
  }

  return {
    status: "queued-for-external",
    wakeId: wake.id,
    ...tag,
    ...(run?.nativeSession ? { sessionId: run.nativeSession } : {}),
    canTakeOverInApp: Boolean(run?.nativeSession),
    copyCommand: promoteOnPlan
      ? `qualitylayer build start --task ${task.slug}`
      : `qualitylayer next --task ${task.slug}`,
  }
}

/** What the person decides or says about the work. A need marked set or a finished review is news. */
const PERSON_ACTS: ReadonlySet<WakeTrigger["kind"]> = new Set([
  "gate-approved",
  "gate-changes",
  "answers-ready",
  "feedback-batch",
  "factory-gate",
])

/**
 * Wake the task's agent session after a person acts in the App.
 * Never throws: failure to inject leaves durable records intact for the next hook or turn boundary.
 */
export async function wakeTaskSession(
  ctx: Ctx,
  task: Task,
  trigger: WakeTrigger,
  options?: WakeOptions,
): Promise<WakeOutcome> {
  if (PERSON_ACTS.has(trigger.kind)) await releaseHeld(ctx, task).catch(() => {})
  if (trigger.kind === "gate-approved" && trigger.target === "final") {
    return { status: "no-wake-needed" }
  }
  if (trigger.kind === "gate-approved" && trigger.target === "plan") {
    const handover: HandoverChoice = options?.handover ?? (await readConfig(ctx)).planHandover
    if (handover === "manual") return { status: "no-wake-needed", handover: "manual" }
    if (handover === "fresh") {
      return handleFreshPlanHandover(ctx, task, newestTaskRun(ctx, task), options)
    }
    return wakeManagedOrExternal(ctx, task, trigger, options, handover)
  }
  return wakeManagedOrExternal(ctx, task, trigger, options)
}
