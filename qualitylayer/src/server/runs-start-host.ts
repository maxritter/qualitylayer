import { AGENT_OWN } from "../core/agents/model-values.ts"
import type { Config } from "../core/config-values.ts"
import { recordStart } from "../core/handoff/start.ts"
import { nativeCommand } from "../core/platform.ts"
import { readPlanners, writePlanners } from "../core/review/planners.ts"
import type { RunRecord, StartRequest } from "../core/run/contracts.ts"
import { armIntent } from "../core/run/intent.ts"
import type { launchDiagnostic } from "../core/run/launch-diagnostics.ts"
import {
  planningStartOf,
  rememberPlanningStart,
  writePlanningStart,
} from "../core/run/planning-start.ts"
import { connectHost, readRun, startHost, updateRun, writeLaunch } from "../core/run/registry.ts"
import { patchReadme, type Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import { prepareStartProcess, readyLaunchHooks } from "./run-launch-process.ts"
import type { LaunchContext } from "./run-purpose-context.ts"

/** How long a start waits for its host to answer before the person's reply goes out without it. */
const HOST_REPLY_GRACE_MS = 750

export async function readyHost(ctx: Ctx, id: string, deadline: number) {
  let last: unknown
  while (Date.now() < deadline) {
    try {
      return await connectHost(ctx.home, id, Math.min(500, Math.max(1, deadline - Date.now())))
    } catch (cause) {
      last = cause
      const run = readRun(ctx.home, id)
      if (run?.status === "failed" && run.error) throw new Error(run.error)
      await Bun.sleep(Math.min(25, Math.max(1, deadline - Date.now())))
    }
  }
  console.error(`QualityLayer agent start: run ${id} did not become ready: ${String(last)}`)
  throw new Error(
    "The agent did not start within 10 seconds. Start it again, or continue in another agent.",
  )
}

async function recordTaskStart(ctx: Ctx, task: Task, run: RunRecord): Promise<void> {
  const agent = run.agent
  const recorded = await recordStart(ctx, task, {
    agent,
    orchestrator: run.settings?.model ?? "session",
    workers: agent === "other" ? "session" : (run.settings?.subagentModel ?? AGENT_OWN),
    effort: run.settings?.effort ?? "high",
    where: "new",
  })
  if (!recorded.ok) throw new Error(recorded.error.message)
}

async function syncTaskLaunchMetadata(
  ctx: Ctx,
  active: RunRecord,
  input: StartRequest,
  context: LaunchContext,
): Promise<void> {
  // The extra planners the start chose; a task that already has its own keeps them.
  if (
    input.planners !== undefined &&
    context.task &&
    (await readPlanners(ctx, context.task)).length === 0
  )
    await writePlanners(ctx, context.task, input.planners)
  if (
    context.task &&
    active.settings?.answers &&
    context.task.answers !== active.settings.answers
  ) {
    await patchReadme(
      ctx,
      context.task,
      { answers: active.settings.answers, approvals: null },
      "run_start",
    )
    const { approvals: _split, ...followed } = context.task
    context.task = { ...followed, answers: active.settings.answers }
  }
}

async function awaitHostWithGrace(
  ctx: Ctx,
  active: RunRecord,
  deadline: number,
  recorded?: (run: RunRecord) => void,
): Promise<void> {
  const hostAnswered = readyHost(ctx, active.id, deadline).then(
    (connection) => ({ connection }),
    (cause: unknown) => ({ cause }),
  )
  let grace: ReturnType<typeof setTimeout> | undefined
  const slow = await Promise.race([
    hostAnswered,
    new Promise<"slow">((resolve) => {
      grace = setTimeout(() => resolve("slow"), HOST_REPLY_GRACE_MS)
    }),
  ])
  clearTimeout(grace)
  if (slow === "slow") recorded?.(readRun(ctx.home, active.id) ?? active)
  const answered = await hostAnswered
  if ("cause" in answered) throw answered.cause
  answered.connection.close()
}

export async function launchAndAwaitHost(
  ctx: Ctx,
  current: RunRecord,
  input: StartRequest,
  context: LaunchContext,
  options: {
    nowConfig: Config
    deadline: number
    diagnostic: ReturnType<typeof launchDiagnostic> | null
    recorded?: (run: RunRecord) => void
  },
): Promise<RunRecord> {
  await syncTaskLaunchMetadata(ctx, current, input, context)
  const prepared = await prepareStartProcess(ctx, {
    input,
    run: current,
    context,
    config: options.nowConfig,
    deadline: options.deadline,
    diagnostic: options.diagnostic,
  })
  let active = prepared.run
  const { env, binary, hooks, spec } = prepared
  if (
    context.task &&
    context.task.stage === "implement" &&
    !(input.purpose.kind === "task" && input.purpose.phase === "planning")
  )
    await recordTaskStart(ctx, context.task, active)
  readyLaunchHooks(ctx, active.id, active.generation, hooks, env)
  const launch = {
    argv: nativeCommand(binary.path, spec.args),
    cwd: context.cwd,
    env: { ...env, ...spec.env },
    cols: input.cols ?? 80,
    rows: input.rows ?? 24,
    colors: input.colors ?? { fg: 0x1c1917, bg: 0xfafaf9, cursor: 0x1c1917 },
  }
  const armTaskIntent =
    context.task &&
    active.purpose.kind === "task" &&
    active.purpose.phase !== "planning" &&
    active.agent !== "other"
  active = updateRun(ctx.home, active.id, active.generation, () => {
    writeLaunch(ctx.home, active.id, launch)
    return {
      binary,
      status: "starting",
      startPhase: "launch-written",
      ...(armTaskIntent && context.task
        ? {
            intent: armIntent(
              `${context.task.repoId}~${context.task.slug}`,
              active.nativeSession ?? "",
              new Date(ctx.clock.now()).toISOString(),
            ),
          }
        : {}),
      ...(context.task
        ? {
            task: input.purpose.kind === "task" ? input.purpose.task : active.task,
            taskRuntimeDir: context.task.runtimeDir,
          }
        : {}),
    }
  })
  await startHost(ctx.home, active.id)
  await awaitHostWithGrace(ctx, active, options.deadline, options.recorded)
  const ready = updateRun(ctx.home, active.id, active.generation, {
    status: "running",
    startPhase: "ready",
    error: undefined,
    launchDiagnostic: undefined,
    launchDiagnosticAt: undefined,
  })
  const remembered = planningStartOf(ready, input)
  if (remembered) {
    if (context.task) await writePlanningStart(ctx, context.task, remembered)
    await rememberPlanningStart(ctx, remembered)
  }
  return ready
}

export function recordStartFailure(
  ctx: Ctx,
  run: RunRecord,
  current: RunRecord,
  diagnostic: ReturnType<typeof launchDiagnostic> | null,
  cause: unknown,
): never {
  const message = cause instanceof Error ? cause.message : String(cause)
  const latest = readRun(ctx.home, current.id)
  if (latest?.status === "running") {
    throw new Error(`The agent started, but its planning setup could not be remembered: ${message}`)
  }
  let failed = current
  if (latest?.generation === run.generation) {
    failed = updateRun(ctx.home, current.id, run.generation, {
      status: "failed",
      error: message,
      launchDiagnostic: diagnostic?.failed(current.startPhase),
      launchDiagnosticAt: diagnostic ? new Date(ctx.clock.now()).toISOString() : undefined,
    })
  }
  throw new Error(`${message}${failed.branch ? ` The branch ${failed.branch} was kept.` : ""}`)
}
