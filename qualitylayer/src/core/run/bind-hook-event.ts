import type { Ctx } from "../../ctx.ts"
import { acceptedStopEvent, retainEvents } from "./bind-boundary.ts"
import type { HookPayload } from "./bind-hook.ts"
import { discoversLeadSession, isLeadCheckoutEvent } from "./bind-workspace.ts"
import {
  type ProcessIdentity,
  type RunEvent,
  type RunIntent,
  type RunRecord,
  stoppedReason,
} from "./contracts.ts"
import { INTENT_HELPER_WAIT } from "./intent.ts"
import { afterCompaction, informationalRunEvent } from "./quiet-events.ts"

const text = (value: unknown) => (typeof value === "string" ? value.slice(0, 256) : "")
const WAIT_CLEAR_EVENTS = new Set([
  "UserPromptSubmit",
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "Stop",
  "SessionEnd",
])

function isWaitingHookEvent(
  current: RunRecord,
  event: string,
  payload: HookPayload,
  lead: boolean,
): boolean {
  if (!lead) return false
  if (event === "PermissionRequest") return true
  const notifyAgent = current.agent === "claude-code" || current.agent === "copilot"
  return (
    notifyAgent && event === "Notification" && payload.notification_type === "permission_prompt"
  )
}

function shouldResumeIntent(
  current: RunRecord,
  intent: RunIntent,
  nativeSession: string | undefined,
  event: string,
): boolean {
  const currentTask =
    current.task ?? (current.purpose.kind === "task" ? current.purpose.task : undefined)
  const resumesByPrompt =
    event === "UserPromptSubmit" &&
    stoppedReason(intent) !== null &&
    intent.task === currentTask &&
    intent.nativeSession === nativeSession
  const toolEvent = event === "PreToolUse" || event === "PostToolUse"
  const waitReason =
    intent.reason === "Permission required in the agent." || intent.reason === INTENT_HELPER_WAIT
  const resumesBinding =
    Boolean(nativeSession) && intent.reason === "Waiting for native lead binding."
  return resumesByPrompt || (toolEvent && waitReason) || resumesBinding
}

function nextHookIntent(input: {
  current: RunRecord
  nativeSession: string | undefined
  event: string
  waiting: boolean
  interrupted: boolean
}): RunIntent | undefined {
  const { current, nativeSession, event, waiting, interrupted } = input
  if (!current.intent) return undefined
  const intent: RunIntent = {
    ...current.intent,
    nativeSession: current.intent.nativeSession || nativeSession || "",
  }
  if (intent.state === "complete") return intent
  if (interrupted)
    return {
      ...intent,
      state: "paused",
      reason: "Interrupted by you. Resume explicitly to continue.",
    }
  if (intent.state === "paused") return intent
  return waiting
    ? { ...intent, state: "waiting", reason: "Permission required in the agent." }
    : shouldResumeIntent(current, intent, nativeSession, event)
      ? // A run promoted from planning had none before it stopped.
        current.plannedInApp && event === "UserPromptSubmit"
        ? undefined
        : { ...intent, state: "active", reason: undefined }
      : intent
}

export type HookPatchOutcome = {
  patch: Partial<RunRecord>
  row: RunEvent
  capturedSession?: string
  leadCheckout?: string
}

function buildRunEventRow(input: {
  current: RunRecord
  payload: HookPayload
  session: string
  event: string
  caller: ProcessIdentity
  lead: boolean
  at: string
  interrupted: boolean
}): RunEvent {
  const { current, payload, session, event, caller, lead, at, interrupted } = input
  const turn = text(payload.turn_id)
  const permissionMode = text(payload.permission_mode)
  const notificationType = event === "Notification" ? text(payload.notification_type) : ""
  return {
    generation: current.generation,
    sequence: (current.eventSequence ?? 0) + 1,
    at,
    nativeSession: session,
    event,
    caller,
    lead,
    ...(turn ? { turn } : {}),
    ...(permissionMode ? { permissionMode } : {}),
    ...(notificationType ? { notificationType } : {}),
    ...(event === "Stop" ? { accepted: false } : {}),
    ...(interrupted ? { interrupted: true } : {}),
  }
}

export function buildHookPatch(input: {
  ctx: Ctx
  current: RunRecord
  payload: HookPayload
  session: string
  event: string
  caller: ProcessIdentity
  direct: boolean
}): HookPatchOutcome {
  const { ctx, current, payload, session, event, caller, direct } = input
  const discovered = discoversLeadSession(current, direct, payload)
  const nativeSession = discovered ? session : current.nativeSession
  const lead = nativeSession === session
  const capturedSession = nativeSession !== current.nativeSession ? nativeSession : undefined
  const leadCheckout = isLeadCheckoutEvent(current, event, payload, lead, direct)
    ? payload.cwd
    : undefined
  const shutdown = event === "SessionEnd" && lead && current.status === "stopping" && direct
  const at = new Date(ctx.clock.now()).toISOString()
  const before = (current.runEvents ?? []).filter((r) => r.generation === current.generation)
  const interrupted = payload.reason === "interrupted" || payload.reason === "user_interrupt"
  const row = buildRunEventRow({ current, payload, session, event, caller, lead, at, interrupted })
  const waiting = isWaitingHookEvent(current, event, payload, lead)
  const intent = lead
    ? nextHookIntent({ current, nativeSession, event, waiting, interrupted })
    : current.intent
  const keepRestart =
    shutdown ||
    (informationalRunEvent(row, before) &&
      acceptedStopEvent(current)?.sequence === current.guardedRestart?.sequence)
  const isPrompt = lead && event === "UserPromptSubmit"
  const waitPatch = waiting
    ? { waitSince: current.waitSince ?? at }
    : lead && WAIT_CLEAR_EVENTS.has(event)
      ? { waitSince: undefined }
      : {}
  const patch: Partial<RunRecord> = {
    runEvents: retainEvents(afterCompaction(current.agent, row, before)),
    eventSequence: row.sequence,
    ...(current.guardedRestart && !keepRestart
      ? { guardedRestart: { ...current.guardedRestart, valid: false } }
      : {}),
    ...(isPrompt
      ? {
          lastPrompt: {
            generation: current.generation,
            sequence: row.sequence,
            ...(row.turn ? { turn: row.turn } : {}),
          },
        }
      : {}),
    ...(lead && row.permissionMode ? { permissionMode: row.permissionMode } : {}),
    ...(isPrompt && !current.firstPromptAt ? { firstPromptAt: at } : {}),
    ...waitPatch,
    ...(lead && current.intent ? { intent } : {}),
  }
  return { patch, row, capturedSession, leadCheckout }
}
