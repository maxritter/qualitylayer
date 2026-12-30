import type { Ctx } from "../../ctx.ts"
import type { ControlRequest, RunRecord } from "./contracts.ts"
import type { ControlOptions, ResumePreparation } from "./control.ts"
import { acquireRunLeases, releaseRunLeases, runTaskLeaseKey } from "./lease.ts"
import {
  connectHost,
  identityState,
  readRun,
  startHost,
  updateRun,
  writeLaunch,
} from "./registry.ts"

export function buildNextGenerationPatch(
  current: RunRecord,
  input: ControlRequest,
  settings: Partial<NonNullable<RunRecord["settings"]>>,
  binary: NonNullable<RunRecord["binary"]>,
): Partial<RunRecord> {
  const reactivateIntent =
    current.intent !== undefined &&
    input.action === "resume" &&
    input.mode !== "open" &&
    current.intent.state !== "complete"
      ? {
          intent: {
            ...current.intent,
            state: "active" as const,
            reason: undefined,
            attemptedProgress: undefined,
          },
        }
      : {}
  return {
    status: "validated",
    settings: settings as RunRecord["settings"],
    pendingSettings: undefined,
    binary,
    lead: undefined,
    host: undefined,
    cleanup: undefined,
    stoppedAt: undefined,
    error: undefined,
    firstPromptAt: undefined,
    startupPrompt: undefined,
    terminalPrompt: undefined,
    waitSince: undefined,
    attention: "clear",
    lastPrompt: undefined,
    runEvents: [],
    permissionMode: undefined,
    startPhase: "validated",
    guardedRestart: undefined,
    ...reactivateIntent,
  }
}

export function assertCurrentCleaned(current: RunRecord): void {
  if (current.cleanup && !current.cleanup.complete)
    throw new Error("Owned-process cleanup must finish before Resume")
  if (
    [current.lead, current.host].some((identity) => identity && identityState(identity) !== "dead")
  )
    throw new Error("Owned processes are still alive or unverified; Resume was refused")
}

function isStartupCancelled(
  saved: Readonly<RunRecord>,
  generation: number,
  options: ControlOptions,
): boolean {
  const recoveryCancelled =
    saved.recovery?.generation === generation && saved.recovery.state === "cancelled"
  const settingsRevoked = Boolean(options.settingsChange && !options.settingsChange.authorized())
  return recoveryCancelled || settingsRevoked
}

async function waitForStartedHost(
  ctx: Ctx,
  next: RunRecord,
  assertStartup: (saved: Readonly<RunRecord>) => void,
): Promise<RunRecord> {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    try {
      const connection = await connectHost(ctx.home, next.id, 250)
      connection.close()
      return updateRun(ctx.home, next.id, next.generation, (saved) => {
        assertStartup(saved)
        return { status: "running", startPhase: "ready" }
      })
    } catch {
      const state = readRun(ctx.home, next.id)
      if (state) assertStartup(state)
      if (state?.status === "failed") throw new Error(state.error || "Resume host failed")
      await Bun.sleep(25)
    }
  }
  throw new Error(
    "The agent did not start within 10 seconds. Start it again, or continue in another agent.",
  )
}

async function handleCancelledStartup(input: {
  ctx: Ctx
  next: RunRecord
  latest: RunRecord
  hostSpawnBegan: boolean
  hostStarted: boolean
  stopRun: (run: RunRecord) => Promise<RunRecord>
}): Promise<void> {
  const { ctx, next, latest, hostSpawnBegan, hostStarted, stopRun } = input
  if (hostStarted || latest.host) {
    await stopRun(latest)
    return
  }
  if (hostSpawnBegan) return
  updateRun(ctx.home, next.id, next.generation, {
    status: "stopped",
    launchOwner: undefined,
    recovery: {
      generation: next.generation,
      state: "cancelled",
      at: new Date().toISOString(),
    },
  })
  await releaseRunLeases(ctx, next.id, next.generation)
}

export async function launchNextGeneration(input: {
  ctx: Ctx
  next: RunRecord
  prepared: ResumePreparation
  options: ControlOptions
  stopRun: (run: RunRecord) => Promise<RunRecord>
}): Promise<RunRecord> {
  const { ctx, next, prepared, options, stopRun } = input
  const assertStartup = (saved: Readonly<RunRecord>) => {
    if (saved.generation !== next.generation || isStartupCancelled(saved, next.generation, options))
      throw new Error("Session startup was cancelled")
  }
  let hostSpawnBegan = false
  let hostStarted = false
  try {
    await acquireRunLeases(ctx, next, {
      checkout: next.cwd,
      branch: false,
      ...(runTaskLeaseKey(next) ? { task: runTaskLeaseKey(next) } : {}),
      session: next.nativeSession,
    })
    updateRun(ctx.home, next.id, next.generation, (saved) => {
      assertStartup(saved)
      writeLaunch(ctx.home, next.id, prepared.launch)
      return { status: "starting", startPhase: "launch-written" }
    })
    await startHost(ctx.home, next.id, options.hostCommand?.(next.id), (saved) => {
      assertStartup(saved)
      hostSpawnBegan = true
    })
    hostStarted = true
    return await waitForStartedHost(ctx, next, assertStartup)
  } catch (cause) {
    const latest = readRun(ctx.home, next.id)
    if (
      latest?.generation === next.generation &&
      isStartupCancelled(latest, next.generation, options)
    ) {
      await handleCancelledStartup({ ctx, next, latest, hostSpawnBegan, hostStarted, stopRun })
      throw cause
    }
    updateRun(ctx.home, next.id, next.generation, {
      status: "failed",
      error: cause instanceof Error ? cause.message : String(cause),
    })
    throw cause
  }
}
