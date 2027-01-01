import { join } from "node:path"
import { isNativeAgent } from "../core/agents/ids.ts"
import { readConfig } from "../core/config.ts"
import type { Config } from "../core/config-values.ts"
import { readTaskFactoryRun } from "../core/factory-runtime/pin-store.ts"
import { settle } from "../core/gate/gate.ts"
import type { Incoming } from "../core/interaction-docs/attachments.ts"
import { requireAdmission } from "../core/licensing-client/admission.ts"
import type { RunRecord, StartRequest } from "../core/run/contracts.ts"
import { launchDiagnostic } from "../core/run/launch-diagnostics.ts"
import { acquireRunLeases, runTaskLeaseKey } from "../core/run/lease.ts"
import { identityState, readRun, runDir, setLaunchPhase, updateRun } from "../core/run/registry.ts"
import { allocatePlanningTask } from "../core/run/start-task.ts"
import { nativeWorktree } from "../core/run/worktree.ts"
import { setUpWorktree } from "../core/run/worktree-setup.ts"
import { designPrompt } from "../core/share/task-design.ts"
import { VERSION } from "../core/version.ts"
import type { Ctx } from "../ctx.ts"
import type { GuardConfig } from "./guard.ts"
import { retirePlannersForTask } from "./plan-handover.ts"
import { keepLaunchFiles, sharedPlanOf } from "./run-launch-files.ts"
import { type LaunchContext, purposeContext } from "./run-purpose-context.ts"
import {
  prepareTaskBranch,
  prepareTaskWorktree,
  prepareUntaskedBranch,
} from "./runs-start-branch.ts"
import { launchAndAwaitHost, readyHost, recordStartFailure } from "./runs-start-host.ts"
import { resolveOrCreateRun } from "./runs-start-resolve.ts"
import {
  isApprovedPlanningHandoff,
  verifyKeptWorkspace,
  verifyStartSource,
} from "./runs-start-workspace.ts"
import { stableChoices } from "./runs-types.ts"

type WorkspacePrep = {
  run: RunRecord
  current: RunRecord
  input: StartRequest
  context: LaunchContext
  nowConfig: Config
  sourceCheckout: string
  keptWorkspace: boolean
  recorded?: (run: RunRecord) => void
}

/** A new task's own worktree, made before its leases are taken there. */
async function prepareNewWorktree(
  ctx: Ctx,
  { current, input, context, sourceCheckout }: WorkspacePrep,
  request: string,
): Promise<RunRecord> {
  setLaunchPhase(ctx.home, current.id, current.generation, "mutating")
  const worktree = await nativeWorktree(ctx, sourceCheckout, current.id, request, {
    branch: input.branch,
    worktreePath: input.worktreePath,
  })
  setLaunchPhase(ctx.home, current.id, current.generation, "prepared")
  context.cwd = worktree.cwd
  return updateRun(ctx.home, current.id, current.generation, {
    cwd: worktree.cwd,
    branch: worktree.branch,
    worktreePath: worktree.cwd,
    startPhase: "branch-made",
  })
}

/** Records the approval this start carries and hands back the task as it stands in its build. */
async function approvePlan(
  ctx: Ctx,
  input: StartRequest,
  task: NonNullable<LaunchContext["task"]>,
  gate: NonNullable<LaunchContext["planGate"]>,
) {
  const applied = await settle(ctx, task, gate, { app: true })
  if (!applied.ok) throw new Error(applied.error.message)
  if (applied.data.decision !== "approved")
    throw new Error("The Plan must be approved before starting its build")
  const reloaded = await purposeContext(ctx, input)
  if (!reloaded.task || reloaded.task.stage === "plan")
    throw new Error("The approved Plan did not advance to its build")
  return reloaded.task
}

async function prepareWorkspacesAndTask(ctx: Ctx, prep: WorkspacePrep): Promise<RunRecord> {
  const { run, input, context } = prep
  let active = prep.current
  if (input.purpose.kind === "new-task" && context.works === "worktree")
    active = await prepareNewWorktree(ctx, prep, input.purpose.request)
  const approvedPlanningHandoff = await isApprovedPlanningHandoff(ctx, input, context)
  await acquireRunLeases(
    ctx,
    active,
    {
      checkout: active.artifactBinding?.root ?? context.cwd,
      branch: context.works === "branch" && !active.branch,
      ...(runTaskLeaseKey(active) ? { task: runTaskLeaseKey(active) } : {}),
      ...(active.nativeSession ? { session: active.nativeSession } : {}),
    },
    { approvedPlanningHandoff, startAnyway: input.startAnyway },
  )
  if (context.task && context.planGate)
    context.task = await approvePlan(ctx, input, context.task, context.planGate)
  if (context.task && context.works === "worktree") {
    active = await prepareTaskWorktree(ctx, active, input, context, {
      sourceCheckout: prep.sourceCheckout,
      keptWorkspace: prep.keptWorkspace,
      approvedPlanningHandoff,
    })
  }
  if (context.works === "branch" && !context.task)
    active = await prepareUntaskedBranch(ctx, active, input, context.cwd)
  if (context.works === "branch" && context.task)
    active = await prepareTaskBranch(ctx, run, active, input, context)
  if (input.allocateTask && active.purpose.kind === "new-task") {
    context.task = await allocatePlanningTask(ctx, active, context.cwd)
    const pinned = context.task.factory
      ? await readTaskFactoryRun(ctx, context.task.runtimeDir)
      : null
    active = updateRun(ctx.home, active.id, active.generation, {
      status: "starting",
      startPhase: "task-created",
      allocatedTask: true,
      ...(active.purpose.design !== undefined
        ? { sharedDesign: await designPrompt(ctx, context.task) }
        : {}),
      ...(pinned
        ? { factoryRunId: pinned.runId, factoryStageId: pinned.executingStageId ?? undefined }
        : {}),
    })
    prep.recorded?.(active)
  }
  // It may take minutes: whoever asked for the start hears of the run first.
  await setUpWorktree(ctx, active.id, context, () => prep.recorded?.(active))
  return active
}

async function prepareLockedStart(
  ctx: Ctx,
  guard: GuardConfig,
  run: RunRecord,
  input: StartRequest,
  options: {
    config: Config
    initialContext?: LaunchContext
    session: string | null
    files: Incoming[]
  },
) {
  let current = readRun(ctx.home, run.id) as RunRecord
  if (!current || current.generation !== run.generation) throw new Error("stale run generation")
  const who = options.session === null ? null : guard.sessions?.authority(options.session)
  const nowConfig = await readConfig(ctx)
  if (options.session !== null && (!who || (!who.keyPaired && nowConfig.typeFrom !== "anyPaired")))
    throw new Error("This browser's start authority changed")
  const requestFile = join(runDir(ctx.home, run.id), "start-request.json")
  const saved = (await ctx.fs.exists(requestFile)) ? await ctx.fs.readFile(requestFile) : undefined
  const sourceCheckout = await verifyStartSource(ctx, current, input, saved)
  if (
    !saved &&
    (current.status !== "validated" ||
      current.startPhase !== "validated" ||
      current.cwd !== sourceCheckout)
  )
    throw new Error("This run has no verified original start request; inspect its kept session")
  const freshContext =
    options.initialContext ??
    (!saved ? await purposeContext(ctx, { ...input, cwd: sourceCheckout }, current) : undefined)
  if (!saved) await ctx.fs.atomicWrite(requestFile, stableChoices(input, sourceCheckout))
  if (!current.sourceCheckout)
    current = updateRun(ctx.home, current.id, current.generation, { sourceCheckout })
  if (!["running", "stopped", "stopping"].includes(current.status))
    current = setLaunchPhase(ctx.home, current.id, current.generation, "preparing")
  const launchFiles = await keepLaunchFiles(ctx, current, options.files)
  if (launchFiles.length)
    current = updateRun(ctx.home, current.id, current.generation, {
      launchFiles,
      ...sharedPlanOf(current),
    })
  return { current, nowConfig, sourceCheckout, freshContext }
}

export async function startAgentRun(
  ctx: Ctx,
  guard: GuardConfig,
  input: StartRequest,
  options: {
    session: string | null
    recorded?: (run: RunRecord) => void
    files?: Incoming[]
  },
): Promise<RunRecord> {
  // Every start comes through here: the App's, a board's, a schedule's and a handover's.
  await requireAdmission(ctx)
  const { run, config, initialContext } = await resolveOrCreateRun(ctx, input)
  return ctx.fs.withLock(join(runDir(ctx.home, run.id), "start.lock"), async () => {
    const locked = await prepareLockedStart(ctx, guard, run, input, {
      config,
      initialContext,
      session: options.session,
      files: options.files ?? [],
    })
    let current = locked.current
    // A host that came up after its launch was given up as failed leaves the run running: a running
    // run has no launch failure, so the stale diagnostic goes with it.
    if (current.status === "running" && current.launchDiagnostic)
      return updateRun(ctx.home, current.id, current.generation, {
        launchDiagnostic: undefined,
        launchDiagnosticAt: undefined,
      })
    if (["running", "stopped", "stopping"].includes(current.status)) return current
    if (current.host && identityState(current.host) !== "dead") {
      const connected = await readyHost(ctx, current.id, Date.now() + 10_000)
      connected.close()
      return updateRun(ctx.home, current.id, current.generation, {
        status: "running",
        startPhase: "ready",
        launchDiagnostic: undefined,
        launchDiagnosticAt: undefined,
      })
    }
    const context =
      locked.freshContext ??
      (await purposeContext(ctx, { ...input, cwd: locked.sourceCheckout }, current))
    const keptWorkspace =
      Boolean(current.worktreePath) &&
      current.worktreePath === current.cwd &&
      current.startPhase !== "validated"
    if (keptWorkspace) await verifyKeptWorkspace(ctx, current, context)
    const diagnostic = isNativeAgent(current.agent)
      ? launchDiagnostic(current.agent, VERSION)
      : null
    try {
      current = await prepareWorkspacesAndTask(ctx, {
        run,
        current,
        input,
        context,
        nowConfig: locked.nowConfig,
        sourceCheckout: locked.sourceCheckout,
        keptWorkspace,
        recorded: options.recorded,
      })
      const ready = await launchAndAwaitHost(ctx, current, input, context, {
        nowConfig: locked.nowConfig,
        deadline: Date.now() + 10_000,
        diagnostic,
        recorded: options.recorded,
      })
      if (input.purpose.kind === "task" && input.purpose.phase !== "planning") {
        retirePlannersForTask(ctx, input.purpose.task, ready.agent)
      }
      return ready
    } catch (cause) {
      recordStartFailure(ctx, run, current, diagnostic, cause)
    }
  })
}
