import { realpathSync } from "node:fs"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { canvasPromptPatch } from "../artifact/canvas-authority.ts"
import { keepRunRevisions } from "../artifact/run-revisions.ts"
import { recordNativePlan } from "../conversation/native-plan.ts"
import { resolveRepo } from "../paths.ts"
import { loadTask } from "../task/store.ts"
import { managed } from "./bind.ts"
import { buildHookPatch } from "./bind-hook-event.ts"
import { applyHookLeaseClaim } from "./bind-hook-lease.ts"
import { isForeignWorkspaceHook } from "./bind-workspace.ts"
import type { RunEvent, RunRecord } from "./contracts.ts"
import { leadCaller } from "./lead-process.ts"
import { refreshRunLeases } from "./lease.ts"
import { recordNativeSession } from "./native-sessions.ts"
import { processIdentity, runDir, updateRun } from "./registry.ts"

export type HookPayload = {
  prompt?: unknown
  last_user_input?: unknown
  cwd?: unknown
  workspace_paths?: unknown
  workspace_roots?: unknown
  hook_event_name?: unknown
  session_id?: unknown
  turn_id?: unknown
  permission_mode?: unknown
  notification_type?: unknown
  message?: unknown
  reason?: unknown
  source?: unknown
  trigger?: unknown
  agent_pid?: unknown
  tool_name?: unknown
  tool_use_id?: unknown
  tool_input?: unknown
  tool_response?: unknown
  is_error?: unknown
}

const text = (value: unknown) => (typeof value === "string" ? value.slice(0, 256) : "")

function isResumeRotationPayload(
  initial: RunRecord | null,
  payload: HookPayload,
  session: string,
): initial is RunRecord {
  if (initial?.purpose.kind !== "task") return false
  const isResume = payload.hook_event_name === "SessionStart" && payload.source === "resume"
  const validNewSession =
    /^[A-Za-z0-9_-]{1,128}$/.test(session) &&
    Boolean(initial.nativeSession) &&
    initial.nativeSession !== session
  return isResume && validNewSession
}

function isLiveResumeOwner(
  ctx: Ctx,
  current: RunRecord | null,
  initial: RunRecord,
  payload: HookPayload,
  callerPid: number,
): current is RunRecord & { lead: NonNullable<RunRecord["lead"]> } {
  if (!current || current.generation !== initial.generation || !current.lead) return false
  const active = current.status === "starting" || current.status === "running"
  const directCaller = Boolean(leadCaller(ctx.home, current, callerPid)?.direct)
  return (
    active &&
    directCaller &&
    typeof payload.cwd === "string" &&
    realpathSync(payload.cwd) === realpathSync(current.cwd)
  )
}

/** A native resume may rotate its conversation id inside the same proven live lead process. */
async function resumeNativeSession(
  ctx: Ctx,
  payload: HookPayload,
  callerPid: number,
): Promise<void> {
  const initial = managed(ctx)
  const session = text(payload.session_id)
  if (!isResumeRotationPayload(initial, payload, session)) return
  await ctx.fs.withLock(join(runDir(ctx.home, initial.id), ".bind.lock"), async () => {
    const current = managed(ctx)
    if (!isLiveResumeOwner(ctx, current, initial, payload, callerPid)) return
    const repo = await resolveRepo(ctx)
    const expected = current.task ?? (current.purpose.kind === "task" ? current.purpose.task : "")
    const task = repo.ok ? await loadTask(ctx, repo.data, expected.split("~").at(-1) ?? "") : null
    const stageOk = task?.stage === "implement" || task?.stage === "verify"
    const taskMatches =
      task !== null &&
      task.runtimeDir === current.taskRuntimeDir &&
      (expected === task.slug || expected === `${task.repoId}~${task.slug}`)
    if (!stageOk || !taskMatches) return
    await refreshRunLeases(
      ctx,
      current,
      {
        nativeSession: session,
        ...(current.intent ? { intent: { ...current.intent, nativeSession: session } } : {}),
        lastPrompt: undefined,
        runEvents: [],
        guardedRestart: undefined,
      },
      { previousSession: current.nativeSession ?? "", lead: current.lead },
    )
  })
}

/** Run metadata never depends on finding a repository or a bound task. */
export async function recordRunHook(
  ctx: Ctx,
  payload: HookPayload,
  fallbackEvent: string,
  callerPid = process.pid,
): Promise<RunEvent | null> {
  await recordNativeSession(ctx, payload, fallbackEvent, callerPid)
  await resumeNativeSession(ctx, payload, callerPid)
  const run = managed(ctx)
  if (!run) return null
  let recorded: RunEvent | null = null
  let nativePlanProducer = false
  let capturedSession: string | undefined
  let leadCheckout: string | undefined
  updateRun(ctx.home, run.id, run.generation, (current) => {
    const authority = leadCaller(ctx.home, current, callerPid)
    const caller = authority ? processIdentity(callerPid, "descendant") : null
    const session = text(payload.session_id)
    const event = text(payload.hook_event_name) || fallbackEvent
    if (!authority || !caller || !/^[A-Za-z0-9_.-]{1,128}$/.test(session) || !event) return {}
    if (isForeignWorkspaceHook(current, session, payload)) return {}
    const outcome = buildHookPatch({
      ctx,
      current,
      payload,
      session,
      event,
      caller,
      direct: authority.direct,
    })
    recorded = outcome.row
    nativePlanProducer = current.agent === "codex"
    capturedSession = outcome.capturedSession
    leadCheckout = outcome.leadCheckout
    const words = typeof payload.prompt === "string" ? payload.prompt : payload.last_user_input
    return { ...outcome.patch, ...canvasPromptPatch(current, outcome.row, words, authority.direct) }
  })
  const current = recorded ? managed(ctx) : null
  if (recorded && current?.artifactBinding) await keepRunRevisions(ctx, current, recorded)
  if (nativePlanProducer) await recordNativePlan(ctx, payload, fallbackEvent)
  await applyHookLeaseClaim(ctx, run, capturedSession, leadCheckout)
  return recorded
}
