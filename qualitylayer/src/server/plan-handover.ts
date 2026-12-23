// Fresh-build launch & planner retirement helpers for server-owned Plan → Implement handover.

import { isNativeAgent } from "../core/agents/ids.ts"
import { readConfig } from "../core/config.ts"
import { pinnedRunOf } from "../core/factory-runtime/stage-text.ts"
import { readBuildStart } from "../core/git/build-start.ts"
import { outsidePlanner } from "../core/handoff/outside.ts"
import { buildAgentOf } from "../core/handoff/start-values.ts"
import type { RunRecord, StartRequest } from "../core/run/contracts.ts"
import { idleRunBoundary } from "../core/run/idle.ts"
import { runTaskLeaseKey } from "../core/run/lease.ts"
import { clearPendingHandover, isPlanningRunRecord } from "../core/run/promote-build.ts"
import { listRuns, readRun, updateRun } from "../core/run/registry.ts"
import { smallRequested } from "../core/scaling.ts"
import type { Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"

export type FreshBuildLauncher = (request: StartRequest) => Promise<RunRecord>

/** Why a queued fresh handover started nothing: no agent the App can start applies. */
const NO_BUILD_AGENT =
  "No agent the App can start is set for the build. Start the build from the task."

/**
 * A fresh build uses the task's Builder in the planner's checkout. Only a task from before
 * factories has no binding and uses the old launch order.
 */
export async function buildFreshStartRequest(
  ctx: Ctx,
  task: Task,
  planner?: RunRecord | null,
  gateId?: string,
): Promise<StartRequest | null> {
  const run = await pinnedRunOf(ctx, task)
  const blueprint = run?.pinnedSpec.blueprint
  const build =
    blueprint && Object.values(blueprint.stages).find((stage) => stage.surface === "build")
  const builder = run?.bindings[build?.worker ?? run.pinnedSpec.blueprint.foreman]
  const preferred =
    task.layout === "factory-v1"
      ? builder?.resolvedAgent
      : buildAgentOf(planner?.agent, await readConfig(ctx), isNativeAgent)
  if (!preferred || preferred === "other") return null
  const inherited = planner?.agent === preferred ? planner.settings : undefined
  const taskId = `${task.repoId}~${task.slug}`
  return {
    agent: preferred,
    purpose: { kind: "task", task: taskId },
    cwd: planner?.cwd ?? task.repoRoot,
    works: "checkout",
    settings: {
      answers: task.answers,
      // Leave the model to the existing size check when the Plan asks for a small build.
      ...(builder && !(builder.role === "ql/builder" && smallRequested(task))
        ? { model: builder.resolvedModel }
        : {}),
      ...(builder ? { effort: builder.resolvedEffort } : {}),
      ...(inherited?.perm ? { perm: inherited.perm } : {}),
      ...(inherited?.permMode ? { permMode: inherited.permMode } : {}),
    },
    idempotencyKey: `fresh-build:${taskId}:${gateId ?? ctx.clock.now()}`,
  }
}

/** Record why a queued handover failed: it stops waiting, and the App shows the reason. */
export function failPendingHandover(ctx: Pick<Ctx, "home">, run: RunRecord, message: string): void {
  const latest = readRun(ctx.home, run.id)
  if (latest?.generation !== run.generation || !latest.pendingHandover) return
  updateRun(ctx.home, latest.id, latest.generation, {
    pendingHandover: { ...latest.pendingHandover, error: message },
  })
}

/** Mark an idle planning run as handed off so its idle watcher retires it cleanly without a kill. */
export function retirePlannerForFresh(
  ctx: Pick<Ctx, "home" | "clock">,
  run: RunRecord,
  agent: string,
): void {
  const latest = readRun(ctx.home, run.id)
  if (!latest || latest.generation !== run.generation) return
  if (latest.status !== "running") {
    clearPendingHandover(ctx, latest)
    return
  }
  const sequence = idleRunBoundary(latest) ?? latest.eventSequence ?? 0
  updateRun(ctx.home, latest.id, latest.generation, {
    pendingHandover: undefined,
    handedOff: {
      agent,
      session: "fresh-build",
      at: new Date(ctx.clock.now()).toISOString(),
      sequence: Math.max(0, sequence - 1),
      told: true,
    },
  })
}

/** Retire any still-running App planning runs for `taskId` after a build run starts. */
export function retirePlannersForTask(
  ctx: Pick<Ctx, "home" | "clock">,
  taskId: string,
  builderAgent: string,
): void {
  for (const run of listRuns(ctx.home)) {
    if (runTaskLeaseKey(run) !== taskId || !isPlanningRunRecord(run) || run.status !== "running")
      continue
    if (!run.handedOff) retirePlannerForFresh(ctx, run, builderAgent)
  }
}

/** The build run already under way for the task, unless its own handover failed. */
function activeBuilder(ctx: Ctx, taskId: string): RunRecord | undefined {
  return listRuns(ctx.home).find(
    (run) =>
      runTaskLeaseKey(run) === taskId &&
      !isPlanningRunRecord(run) &&
      ["validated", "starting", "running"].includes(run.status) &&
      !run.pendingHandover?.error,
  )
}

/** Notes on the running planner that its fresh build is being started. */
function queueFreshHandover(ctx: Ctx, planner: RunRecord, taskId: string, gateId?: string): void {
  try {
    updateRun(ctx.home, planner.id, planner.generation, {
      pendingHandover: {
        mode: "fresh",
        task: taskId,
        ...(gateId ? { gateId } : {}),
        requestedAt: new Date(ctx.clock.now()).toISOString(),
      },
    })
  } catch {
    // Generation moved concurrently; launch still proceeds against current leases.
  }
}

/** Launch a fresh session on the task's Builder. Returns null when no App agent applies. */
export async function launchFreshBuild(
  ctx: Ctx,
  task: Task,
  planner: RunRecord | null,
  startFresh: FreshBuildLauncher,
  gateId?: string,
): Promise<RunRecord | null> {
  if (!planner && (await outsidePlanner(ctx, task)) !== null) return null
  // A build already started (here or in another session): it leads, and the queued handover is spent.
  if ((await readBuildStart(ctx, task)) !== null) {
    if (planner) clearPendingHandover(ctx, planner)
    return null
  }
  const taskId = `${task.repoId}~${task.slug}`
  const existingBuilder = activeBuilder(ctx, taskId)
  if (existingBuilder) {
    if (planner) retirePlannerForFresh(ctx, planner, existingBuilder.agent)
    return null
  }
  const request = await buildFreshStartRequest(ctx, task, planner, gateId)
  if (request === null) {
    // A queued handover that can start nothing says so, rather than waiting on every event.
    if (planner) failPendingHandover(ctx, planner, NO_BUILD_AGENT)
    return null
  }
  const hadPending = planner?.pendingHandover?.mode === "fresh"
  if (planner && !hadPending && planner.status === "running")
    queueFreshHandover(ctx, planner, taskId, gateId)
  try {
    const launched = await startFresh(request)
    if (planner) retirePlannerForFresh(ctx, planner, request.agent)
    return launched
  } catch (cause) {
    if (planner && !hadPending) clearPendingHandover(ctx, planner)
    throw cause
  }
}

/** Parse optional Plan → Implement handover mode sent on `POST /api/tasks/:id/gate`. */
export function parseHandoverChoice(raw: unknown): "continue" | "fresh" | "manual" | undefined {
  return raw === "continue" || raw === "fresh" || raw === "manual" ? raw : undefined
}

/** Build the WakeTrigger + WakeOptions for a recorded gate decision. */
export function buildGateWakeArgs(
  decision: string,
  target: "plan" | "final",
  opts: {
    remark?: unknown
    handover?: "continue" | "fresh" | "manual"
    gateId?: string
    startFresh?: FreshBuildLauncher
    /** The stage a request for changes sent the task back to. */
    stage?: string
  },
) {
  const trimmed =
    typeof opts.remark === "string" && opts.remark.trim() !== "" ? opts.remark.trim() : undefined
  return {
    trigger: {
      kind: decision === "approved" ? ("gate-approved" as const) : ("gate-changes" as const),
      target,
      ...(trimmed !== undefined ? { remark: trimmed } : {}),
      ...(opts.stage !== undefined && decision !== "approved" ? { stage: opts.stage } : {}),
    },
    options: {
      ...(opts.handover !== undefined ? { handover: opts.handover } : {}),
      ...(opts.gateId ? { gateId: opts.gateId } : {}),
      ...(opts.startFresh ? { startFresh: opts.startFresh } : {}),
    },
  }
}
