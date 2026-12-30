// What the pull request wake-up (core/ship/pr-wake.ts) needs from this server: the task's build
// session from the run registry and what can be done with it (told as it is when it is up and idle,
// resumed first when the idle stop ended it, or begun afresh from the task's files when its conversation
// is long or gone), the plan limits (read only when a wake-up is about to
// be sent), and the App's way of writing into a session. Nobody is spoken over: a session with input
// in the last 30 seconds, or a draft typed and not sent, is left alone and asked again next round.

import { AGENT_NAMES, isNativeAgent } from "../core/agents/ids.ts"
import { readConfig } from "../core/config.ts"
import { requireAdmission } from "../core/licensing-client/admission.ts"
import { untouchedRun } from "../core/run/bind.ts"
import type { RunRecord } from "../core/run/contracts.ts"
import { idlePending, idleRunBoundary } from "../core/run/idle.ts"
import { withPermission } from "../core/run/launch-spec.ts"
import { identityState, listRuns, readHost, readRun } from "../core/run/registry.ts"
import { sendToRun } from "../core/run/send-message.ts"
import { awaitStopOrRefusal } from "../core/run/sessions-view.ts"
import { connectOrRevive } from "../core/run/settle.ts"
import {
  type Place,
  type StopOutcome,
  type StopTarget,
  WAKE_QUIET_MS,
  type WakeDeps,
} from "../core/ship/pr-wake.ts"
import type { Ctx } from "../ctx.ts"
import { tightestLeftFor } from "./limits.ts"
import { takenByAnother } from "./pull-request-fresh.ts"

/** How long a resumed agent has to show a first event before the message goes in anyway. */
const RESUMED_READY_MS = 30_000

/** The task's build session: a started build, never its planning conversation; the one up, else the newest. */
function buildSession(ctx: Ctx, id: string): RunRecord | null {
  const mine = listRuns(ctx.home).filter(
    (run) =>
      run.purpose.kind === "task" &&
      run.purpose.phase !== "planning" &&
      (run.task === id || run.purpose.task === id),
  )
  return (
    mine.find((run) => run.status === "running") ??
    mine.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ??
    null
  )
}

/** Anyone typed into the session in the last 30 seconds (the host stamps it, at most once a second). */
function typedRecently(ctx: Ctx, run: RunRecord): boolean {
  const at = readHost(ctx.home, run.id)?.lastInputAt
  return at !== undefined && ctx.clock.now() - at < WAKE_QUIET_MS + 1000
}

export const BYPASS = "Runs with Bypass; not resumed unattended"

/** Why a stopped session is not resumed for good, from its record alone; null when nothing there says so. */
const stoppedFor = (run: RunRecord): string | null =>
  run.status === "failed"
    ? "The session failed; resume it yourself"
    : run.guardedRestart?.valid !== true
      ? "Stopped by you; not resumed"
      : run.agent === "other" || !run.nativeSession
        ? "This agent can't resume its session"
        : null

/** Why a stopped session is not resumed for good, or null when it may be: only what the idle stop ended. */
async function notResumed(ctx: Ctx, run: RunRecord): Promise<string | null> {
  const recorded = stoppedFor(run)
  if (recorded !== null) return recorded
  if (!isNativeAgent(run.agent)) return "This agent can't resume its session"
  if (!(await readConfig(ctx)).agents[run.agent].enabled)
    return `${AGENT_NAMES[run.agent]} is turned off`
  // The level of the mode the session runs in, however its settings name it (a mode id or a level).
  return withPermission(run.agent, run.settings)?.perm === "bypass" ? BYPASS : null
}

/** A stopped session is resumable once its host and agent are gone and cleanup is done. */
const settledStop = (run: RunRecord): boolean =>
  (!run.cleanup || run.cleanup.complete) &&
  ![run.lead, run.host].some((identity) => identity && identityState(identity) !== "dead")

/** The session is up with its turn settled and nothing waiting on a person or a helper. */
async function idleAndFree(ctx: Ctx, run: RunRecord): Promise<boolean> {
  if (idleRunBoundary(run) === undefined) return false
  const pending = await idlePending(ctx, run).catch(() => null)
  return pending !== null && !pending.human && !pending.helper
}

/** A stopped session may be brought up: nothing speaks against it for good, and nobody else has the task. */
async function stoppedPlace(ctx: Ctx, id: string, run: RunRecord): Promise<Place> {
  const reason =
    (await notResumed(ctx, run)) ??
    ((await takenByAnother(ctx, id, run)) ? "Another session works on this task" : null)
  if (reason !== null) return { say: "skip", reason }
  return settledStop(run) ? { say: "ready", run, stopped: true } : { say: "wait" }
}

async function placeOf(ctx: Ctx, id: string): Promise<Place> {
  const run = buildSession(ctx, id)
  if (run === null) return { say: "skip", reason: "No agent session is running for this task" }
  if (run.status === "stopped" || run.status === "failed") return stoppedPlace(ctx, id, run)
  if (run.status !== "running") return { say: "wait" }
  const last = Date.parse(run.runEvents?.at(-1)?.at ?? "")
  const quiet = !Number.isFinite(last) || ctx.clock.now() - last >= WAKE_QUIET_MS
  return quiet && !typedRecently(ctx, run) && (await idleAndFree(ctx, run))
    ? { say: "ready", run, stopped: false }
    : { say: "wait" }
}

/** Wait for the resumed agent's first event (its session start), so the message is not typed into a loading screen. */
async function untilStarted(ctx: Ctx, run: RunRecord, limitMs: number): Promise<RunRecord> {
  const end = Date.now() + limitMs
  let current = run
  while (Date.now() < end) {
    current = readRun(ctx.home, run.id) ?? current
    if ((current.runEvents ?? []).some((row) => row.generation === current.generation)) break
    await Bun.sleep(250)
  }
  return current
}

/** Nobody has prompted or typed into the session since it was resumed. */
const untouched = (ctx: Ctx, run: RunRecord): boolean =>
  untouchedRun(run) && !typedRecently(ctx, run)

/** What stopping the resumed session comes to from its record alone, or the run when the host must be asked. */
function stopSettled(
  ctx: Ctx,
  run: RunRecord | null,
  resumed: StopTarget,
): StopOutcome | RunRecord {
  if (run === null || run.status === "stopped") return "stopped"
  if (run.generation !== resumed.generation) return "taken-over"
  if (run.status !== "running") return "failed"
  return untouched(ctx, run) ? run : "taken-over"
}

/**
 * End a session that was resumed for a wake-up and could not be told. A resumed agent has had no
 * turn, so the idle stop (which waits for an accepted end of turn) would never reach it. It is
 * stopped the way the idle stop does, its restart kept valid so a later wake-up can resume it. One
 * that somebody has prompted or typed into is theirs and is left alone: checked here first, and
 * checked again by the host itself when it gets the stop (`guarded-stop`), since a person attached
 * to the host may type between this check and the stop.
 */
async function stopUntold(ctx: Ctx, resumed: StopTarget): Promise<StopOutcome> {
  const run = stopSettled(ctx, readRun(ctx.home, resumed.id), resumed)
  if (typeof run === "string") return run
  const connection = await connectOrRevive(ctx.home, run.id)
  try {
    let refused = false
    connection.onFrame((frame) => {
      refused ||= frame.type === "error" && frame.code === "stop_refused"
    })
    connection.send({
      type: "guarded-stop",
      generation: run.generation,
      sequence: run.runEvents?.at(-1)?.sequence ?? 0,
    })
    return (await awaitStopOrRefusal(ctx, run, () => refused)) ? "stopped" : "taken-over"
  } finally {
    connection.close()
  }
}

/**
 * The wake-up's view of this server. `resumeRun` is the run service's resume for a wake-up
 * (`RunAttachments.resumeDetached`); the message follows the agent's first event, and is held back
 * if someone has begun to type by then.
 */
export function wakeDeps(
  ctx: Ctx,
  resumeRun: (run: RunRecord) => Promise<RunRecord>,
  readyMs = RESUMED_READY_MS,
  changed?: () => void,
): WakeDeps {
  return {
    place: (id) => placeOf(ctx, id),
    planLeft: async (run) => (run.agent === "other" ? null : tightestLeftFor(ctx, run.agent)),
    resume: async (run) => untilStarted(ctx, await resumeRun(run), readyMs),
    send: async (run, message) => {
      await requireAdmission(ctx)
      if (typedRecently(ctx, run)) throw new Error("someone is typing in the session")
      await sendToRun(ctx, run, message)
    },
    stop: (run) => stopUntold(ctx, run),
    ...(changed === undefined ? {} : { changed }),
  }
}
