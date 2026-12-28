import { dirname } from "node:path"
import { readConfig } from "../core/config.ts"
import { pendingRunApproval } from "../core/conversation/approvals.ts"
import { factoryDraftDirOf } from "../core/factory/draft.ts"
import { agentEntry } from "../core/install/where.ts"
import { canonicalPath } from "../core/platform.ts"
import {
  acceptedStopSequence,
  acceptedTurnBoundary,
  permissionChangeBoundary,
  runAttention,
} from "../core/run/bind.ts"
import type { RunRecord, RunSummary } from "../core/run/contracts.ts"
import { nativeSessionFile } from "../core/run/control.ts"
import {
  observedNativeSettings,
  reportedNativePermission,
} from "../core/run/effective-native-settings.ts"
import { launchSpec, permissionDescription } from "../core/run/launch-spec.ts"
import { identityState, readHost, readRun } from "../core/run/registry.ts"
import { settingsLock } from "../core/run/settings-intent.ts"
import { isArchived } from "../core/task/archive.ts"
import type { Ctx } from "../ctx.ts"
import { listProjects, locate } from "./api.ts"
import { settingsOf } from "./run-launch-settings.ts"
import { isPendingFresh, runTitleOf, safeResumeLine } from "./runs-intent.ts"
import { requestState, taskIdOfRun } from "./runs-types.ts"

export { refreshRunIntentWait } from "./runs-intent.ts"

type HostRecord = NonNullable<ReturnType<typeof readHost>>

function canFreshRun(
  run: RunRecord,
  host: HostRecord | null,
  canStart: boolean,
  keyPaired: boolean,
): boolean {
  if (!keyPaired || !canStart || host?.guardedRestart !== true) return false
  if (!["claude-code", "codex", "pi"].includes(run.agent)) return false
  if (run.status === "running") return true
  return run.fresh?.generation === run.generation && run.fresh.state !== "started"
}

function canResumeRun(ctx: Ctx, run: RunRecord, canStart: boolean): boolean {
  if (!canStart || !["stopped", "failed"].includes(run.status)) return false
  if (run.cleanup && !run.cleanup.complete) return false
  if ([run.lead, run.host].some((identity) => identity && identityState(identity) !== "dead"))
    return false
  return Boolean(nativeSessionFile(ctx, run))
}

function canRestartRun(run: RunRecord, host: HostRecord | null, canStart: boolean): boolean {
  if (!canStart || run.agent === "other" || run.status !== "running") return false
  return host?.guardedRestart === true && acceptedTurnBoundary(run)
}

function canChangeRunPermission(
  run: RunRecord,
  host: HostRecord | null,
  canStart: boolean,
  keyPaired: boolean,
): boolean {
  if (!canStart || !keyPaired || run.agent === "other") return false
  return (
    host?.permissionRestart === true &&
    host.guardedRestart === true &&
    permissionChangeBoundary(run)
  )
}

function summaryCapabilities(
  ctx: Ctx,
  run: RunRecord,
  host: HostRecord | null,
  canStart: boolean,
  keyPaired: boolean,
) {
  return {
    canFresh: canFreshRun(run, host, canStart, keyPaired),
    canResume: canResumeRun(ctx, run, canStart),
    canRestart: canRestartRun(run, host, canStart),
    canChangePermission: canChangeRunPermission(run, host, canStart, keyPaired),
  }
}

async function resolveTaskLifecycle(ctx: Ctx, run: RunRecord) {
  const taskId = taskIdOfRun(run)
  const task = taskId ? await locate(ctx, taskId) : undefined
  if (task?.ok) {
    return {
      task,
      lifecycle: { stage: task.data.task.stage, archived: await isArchived(ctx, task.data.task) },
    }
  }
  if (!taskId || !task || task.error.code !== "no_task") return { task, lifecycle: undefined }
  const project = (await listProjects(ctx)).find((item) => item.id === taskId.split("~")[0])
  // Inspect the run's own registered checkout. Old worktree paths may be offline without
  // making this task uncertain; an offline owning checkout still keeps its recovery entry.
  const checkout = run.sourceCheckout ?? run.cwd
  const owned = project?.paths.some((path) => canonicalPath(path) === canonicalPath(checkout))
  const removed =
    Boolean(owned) && (await ctx.fs.exists(checkout)) && (await ctx.fs.exists(run.cwd))
  return { task, lifecycle: removed ? { stage: "deleted", archived: true } : undefined }
}

function callbackStale(ctx: Ctx, run: RunRecord): boolean {
  const ending = readRun(ctx.home, run.id)
  if (!ending || ending.generation !== run.generation || ending.nativeSession !== run.nativeSession)
    return true
  return ending.status !== "running" && ending.status !== "starting"
}

export async function summarizeRun(
  ctx: Ctx,
  run: RunRecord,
  canStart: boolean,
  keyPaired: boolean,
): Promise<RunSummary> {
  const callback = await pendingRunApproval(ctx, run)
  const host = readHost(ctx.home, run.id)
  const { task, lifecycle } = await resolveTaskLifecycle(ctx, run)
  const launched = task?.ok
    ? {
        ...(run.settings ?? settingsOf(await readConfig(ctx), run)),
        answers: task.data.task.answers,
      }
    : run.settings
  const observed =
    run.agent === "copilot" ? observedNativeSettings(ctx, run) : reportedNativePermission(run)
  const settings =
    launched && observed.perm !== undefined
      ? { ...launched, perm: observed.perm, permMode: observed.permMode }
      : launched
  const settingsLocked = settingsLock(run, host)
  const spec = launchSpec({
    agent: run.agent,
    launchFiles: run.launchFiles,
    sharedPlan: run.sharedPlan,
    sharedDesign: run.sharedDesign,
    toolsFolder: dirname(agentEntry(ctx)),
    answers: settings?.answers,
    artifactPrompt: run.purpose.kind === "artifact" ? run.purpose.request : undefined,
    factoryDraftDir: factoryDraftDirOf(ctx, run.purpose),
    purpose:
      run.purpose.kind === "task"
        ? { kind: "task", task: run.purpose.task.split("~").at(-1) ?? run.purpose.task }
        : run.purpose,
  })
  const { canvasPending: _pending, canvasAssignment: _assignment, ...visibleRun } = run
  const summary: RunSummary = {
    ...visibleRun,
    ...(callback
      ? { waitSince: callback.createdAt, terminalPrompt: undefined, pendingApproval: callback }
      : {}),
    ...(observed.permMode ? { permissionMode: observed.permMode } : {}),
    settings,
    ...(lifecycle ? { taskLifecycle: lifecycle } : {}),
    title: runTitleOf(run),
    resumeLine: safeResumeLine(run),
    canConfigure: keyPaired,
    ...(settingsLocked ? { settingsLocked } : {}),
    ...summaryCapabilities(ctx, run, host, canStart, keyPaired),
    pendingFresh: isPendingFresh(ctx, run),
    acceptedStopSequence: acceptedStopSequence(run),
    canStart,
    attention: callback ? "waiting" : runAttention(run),
    request: run.agent === "other" && spec.prompt ? spec.prompt : undefined,
    requestSent:
      run.agent === "other" && spec.prompt ? requestState(ctx, run.id).sent === true : undefined,
    facts: [
      run.settings?.model && `model ${run.settings.model}`,
      run.settings?.effort && `effort ${run.settings.effort}`,
      permissionDescription(run.agent, settings?.perm, settings?.permMode),
      run.permissionMode ? `agent permission mode ${run.permissionMode}` : "agent settings unknown",
      run.branch ? `branch ${run.branch}` : "this checkout",
      run.cwd,
      run.nativeSession && `session ${run.nativeSession}`,
    ]
      .filter(Boolean)
      .join(" · "),
    ...(host?.lastScreen !== undefined ? { lastScreen: host.lastScreen } : {}),
  }
  if (callback && callbackStale(ctx, run)) {
    return {
      ...summary,
      attention: runAttention(run),
      waitSince: run.waitSince,
      terminalPrompt: run.terminalPrompt,
      pendingApproval: undefined,
    }
  }
  return summary
}
