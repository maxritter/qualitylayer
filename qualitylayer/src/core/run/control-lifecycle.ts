import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { acceptedTurnBoundary, permissionChangeBoundary } from "./bind.ts"
import { type ControlRequest, canRecoverRun, type RunRecord } from "./contracts.ts"
import type { ControlOptions } from "./control.ts"
import { guardedRestartStop } from "./control-guarded.ts"
import { assertNativeAvailable, nativeSessionFile } from "./control-native.ts"
import {
  assertCurrentCleaned,
  buildNextGenerationPatch,
  launchNextGeneration,
} from "./control-startup.ts"
import {
  assertNativePermissionChange,
  effectiveNativeSettings,
  observedNativeSettings,
} from "./effective-native-settings.ts"
import { assertPreviousMayResume } from "./fresh-state.ts"
import { releaseRunLeases } from "./lease.ts"
import { nextGeneration, readHost, readRun, runDir } from "./registry.ts"
import { settleDeadHost } from "./settle.ts"

function assertRecoveryClaim(saved: Readonly<RunRecord>, generation: number): void {
  if (
    saved.recovery?.generation !== generation ||
    saved.recovery.state !== "attempted" ||
    !canRecoverRun(saved)
  )
    throw new Error("Automatic recovery was cancelled; Resume explicitly when ready")
}

function assertSettingsClaim(saved: Readonly<RunRecord>, options: ControlOptions): void {
  if (
    options.settingsChange &&
    (saved.pendingSettings?.id !== options.settingsChange.id ||
      !options.settingsChange.authorized())
  )
    throw new Error("The queued settings change was cancelled before application")
}

function checkRestartBoundary(
  ctx: Ctx,
  current: RunRecord,
  requested: ControlRequest["settings"],
): number | undefined {
  const keys = Object.keys(requested ?? {})
  const permissionOnly =
    keys.length > 0 && keys.every((key) => key === "perm" || key === "permMode")
  const host = readHost(ctx.home, current.id)
  const permissionPause =
    permissionOnly && permissionChangeBoundary(current) && host?.permissionRestart === true
  const permissionInputAt =
    permissionPause && !acceptedTurnBoundary(current) ? (host?.lastInputAt ?? 0) : undefined
  if (current.status !== "running" || (!acceptedTurnBoundary(current) && !permissionPause))
    throw new Error("Restart needs an accepted turn boundary. Stop it, then choose Continue here.")
  if (host?.guardedRestart !== true)
    throw new Error("This host cannot guard Restart. Stop it, then choose Continue here.")
  if (!nativeSessionFile(ctx, current))
    throw new Error("The native session is gone. Start a fresh run instead.")
  return permissionInputAt
}

async function prepareAndStopCurrent(input: {
  ctx: Ctx
  current: RunRecord
  request: ControlRequest
  requested: ControlRequest["settings"]
  options: ControlOptions
}) {
  const { ctx, request, requested, options } = input
  let current = input.current
  // A run whose host died with its machine still reads running; settle it so Resume can proceed.
  if (request.action === "resume")
    current = (await settleDeadHost(ctx.home, current.id, current.generation, true)) ?? current
  await assertPreviousMayResume(ctx, current)
  let permissionInputAt: number | undefined
  if (request.action === "restart") {
    permissionInputAt = checkRestartBoundary(ctx, current, requested)
  } else {
    if (!["stopped", "failed"].includes(current.status))
      throw new Error("Stop this run before resuming it")
    assertNativeAvailable(ctx, current)
  }
  if (!options.prepareResume) throw new Error("Resume launch preparation is unavailable")
  assertNativePermissionChange(ctx, current, requested)
  const settings = effectiveNativeSettings(
    ctx,
    current,
    requested,
    request.action === "resume" || request.action === "restart" ? "resume" : undefined,
  )
  const acceptedPermission = observedNativeSettings(ctx, current).perm ?? current.settings?.perm
  if (
    settings.perm === "bypass" &&
    acceptedPermission !== "bypass" &&
    request.confirmBypass !== true
  )
    throw new Error("Confirm Bypass for this run before changing its permission level")
  const prepared = await options.prepareResume(
    { ...current, settings: settings as RunRecord["settings"] },
    {
      ...request,
      settings,
      ...(permissionInputAt !== undefined ? { mode: "continue" as const } : {}),
    },
  )
  if (options.settingsChange && !options.settingsChange.authorized())
    throw new Error("Settings-change authority was revoked before application")
  if (request.action === "restart") {
    current = await guardedRestartStop(ctx, current, permissionInputAt)
    assertNativeAvailable(ctx, current)
  }
  return { current, settings, prepared }
}

type LifecycleParams = {
  ctx: Ctx
  run: RunRecord
  input: ControlRequest
  requested: ControlRequest["settings"]
  options: ControlOptions
  stopRun: (target: RunRecord) => Promise<RunRecord>
}

async function runLifecycleLocked(params: LifecycleParams): Promise<RunRecord> {
  const { ctx, run, input, requested, options, stopRun } = params
  const current = readRun(ctx.home, run.id)
  if (!current || current.generation !== input.generation) throw new Error("stale run generation")
  if (options.settingsChange) {
    if (current.pendingSettings?.id !== options.settingsChange.id) return current
    if (!options.settingsChange.authorized())
      throw new Error("Settings-change authority was revoked")
  }
  if (options.automaticRecovery) assertRecoveryClaim(current, input.generation)
  if (input.action === "move") {
    const stopped = await stopRun(current)
    await releaseRunLeases(ctx, stopped.id, stopped.generation)
    return stopped
  }
  const {
    current: settled,
    settings,
    prepared,
  } = await prepareAndStopCurrent({
    ctx,
    current,
    request: input,
    requested,
    options,
  })
  assertCurrentCleaned(settled)
  await releaseRunLeases(ctx, settled.id, settled.generation)
  const next = nextGeneration(
    ctx.home,
    settled.id,
    settled.generation,
    buildNextGenerationPatch(settled, input, settings, prepared.binary),
    (saved) => {
      if (options.automaticRecovery) assertRecoveryClaim(saved, input.generation)
      assertSettingsClaim(saved, options)
    },
  )
  return launchNextGeneration({ ctx, next, prepared, options, stopRun })
}

export async function runLifecycleControl(params: LifecycleParams): Promise<RunRecord> {
  if (params.run.agent === "other")
    throw new Error("This agent has no qualified Move, Resume or Restart control")
  const dir = runDir(params.ctx.home, params.run.id)
  return params.ctx.fs.withLock(join(dir, ".bind.lock"), () =>
    params.ctx.fs.withLock(join(dir, "control.lock"), () => runLifecycleLocked(params)),
  )
}
