// Stop-hook event wake delivery and planning-answer context for `qualitylayer hook live`.
// Stop-hook `auto-continue` nudge loops and polling wait checks were removed in v15.

import { detectAgent } from "../../core/agents/detect.ts"
import { PLAN_TARGET, readGate } from "../../core/gate/gate-types.ts"
import { isCleanStopPayload, stopErrorWords } from "../../core/live/hook-payload.ts"
import { interruptedIn, realProbe } from "../../core/live/read.ts"
import { ownTranscript, workflowOwnerKey } from "../../core/live/record.ts"
import { reviewFile } from "../../core/review/cross-step.ts"
import { continueRunIntent } from "../../core/run/bind.ts"
import type { RunEvent, StopCause } from "../../core/run/contracts.ts"
import { consumePendingWakes, readPendingWakes } from "../../core/run/pending-wake.ts"
import {
  evaluateStopGuard,
  heldByPerson,
  recordTurnInterrupted,
} from "../../core/run/stop-guard.ts"
import { shipStatePath } from "../../core/ship/closing-record.ts"
import { GitSilent, liveTaskFor, probeCheckout } from "../../core/status/report.ts"
import { isArchived } from "../../core/task/archive.ts"
import { keyOf } from "../../core/task/binding.ts"
import { observedTarget } from "../../core/task/bound-target.ts"
import { reviewFindings } from "../../core/task/items-findings.ts"
import { answeredQuestions } from "../../core/task/question.ts"
import { batchProgress, readBatch } from "../../core/task/question-batch.ts"
import { loadTask, type Task } from "../../core/task/store.ts"
import type { Ctx } from "../../ctx.ts"
import { hookTask, type Prompt } from "./hook-shared.ts"

async function currentWakes(ctx: Ctx, task: Task) {
  const wakes = await readPendingWakes(ctx, task).catch(() => [])
  const notices = wakes.filter(
    (w) => w.trigger.kind === "review-done" && w.trigger.point === "plan",
  )
  if (!notices.length || task.stage !== "plan") return wakes
  const gate = await readGate(ctx, task)
  if (gate?.target !== PLAN_TARGET || gate.decision !== "pending" || gate.settled || gate.waitsFor)
    return wakes
  const text = await ctx.fs.readFile(reviewFile(task, "plan")).catch(() => null)
  if (!text) return wakes
  const findings = reviewFindings(text)
  if (!findings.length || findings.some((f) => !f.stance || !f.answer)) return wakes
  await consumePendingWakes(
    ctx,
    task,
    "plan-review-answered",
    notices.map((n) => n.id),
  )
  return wakes.filter((w) => !notices.includes(w))
}
async function pendingBatchNotice(
  ctx: Ctx,
  task: Task,
  sessionId: unknown,
): Promise<string | null> {
  const batch = await readBatch(ctx, task)
  if (!batch?.session || batch.session !== sessionId) return null
  const owner = await workflowOwnerKey(ctx, task)
  if (owner && owner !== keyOf(batch.session)) return null
  const progress = await batchProgress(ctx, task, batch.id)
  const members = new Set(progress?.members)
  const saved = (await answeredQuestions(ctx, task)).some(
    (answer) =>
      answer.id !== undefined &&
      members.has(answer.id) &&
      ((!answer.reopened && answer.delivered === false) || answer.changed?.delivered === false),
  )
  const more = batch.questions.some(
    (question) => question.more && question.more.cancelled === undefined,
  )
  return saved || more
    ? `The App saved updates for batch ${batch.id}. Read them with \`qualitylayer question poll --batch ${batch.id} --json\`.`
    : null
}

export async function planningAnswerContext(ctx: Ctx, payload: Prompt): Promise<string | null> {
  if (
    payload.hook_event_name !== "PreToolUse" ||
    !["claude-code", "codex", "pi", "oh-my-pi", "opencode"].includes(detectAgent(ctx.env))
  )
    return null
  const task = await hookTask(ctx, payload)
  // What waits for a session the person stopped stays queued until they go on.
  if (!task || (await heldByPerson(ctx, task, String(payload.session_id ?? "")))) return null
  const batchNotice = await pendingBatchNotice(ctx, task, payload.session_id)
  if (batchNotice !== null) return batchNotice
  // Event-driven wake inbox: deliver non-batch, non-approval App updates queued while working.
  // Plan approvals wait cleanly for the Stop hook / turn boundary so the planner finishes its turn first.
  const wakes = (await currentWakes(ctx, task)).filter(
    (item) => item.trigger.kind !== "answers-ready" && item.trigger.kind !== "gate-approved",
  )
  if (wakes.length === 0) return null
  const consumed = await consumePendingWakes(
    ctx,
    task,
    `hook-pretool:${String(payload.session_id ?? "unknown")}`,
    wakes.map((w) => w.id),
  ).catch(() => [])
  return consumed.length > 0 ? consumed.map((item) => item.prompt).join("\n") : null
}

export type StopHookOutcome = {
  blocked: boolean
  continueReason: string | null
  /** The turn ends here, unless something else continues it. */
  ended?: {
    task: Task
    /** Why an unfinished step stops with nothing to wait on. */
    halt: StopCause | null
    /** The person told it to stop: nothing else continues it either. */
    held: boolean
  }
}

async function consumeStopWake(ctx: Ctx, task: Task, session: string): Promise<string | null> {
  const wakes = await currentWakes(ctx, task)
  if (wakes.length === 0) return null
  const consumed = await consumePendingWakes(
    ctx,
    task,
    `hook-stop:${session}`,
    wakes.map((w) => w.id),
  ).catch(() => [])
  return consumed.length > 0 ? consumed.map((item) => item.prompt).join("\n") : null
}

async function resolveLiveStop(
  ctx: Ctx,
  task: Task,
  session: string,
  payload: Prompt,
  event: RunEvent | null,
): Promise<StopHookOutcome> {
  // Always honor explicit user interruption BEFORE consuming queued wakes or continuing.
  const transcript = ownTranscript(ctx, payload.transcript_path)
  if (transcript && interruptedIn(realProbe.tail(transcript, 8192))) {
    await continueRunIntent(ctx, event ? { ...event, interrupted: true } : null, task)
    return { blocked: true, continueReason: null }
  }
  // An error or limit stop may drop what the hook prints: a queued approval or answer stays queued.
  // The person's stop holds it too, until they go on.
  const held = await heldByPerson(ctx, task, session)
  const wakePrompt =
    isCleanStopPayload(payload) && !held ? await consumeStopWake(ctx, task, session) : null
  if (wakePrompt !== null) return { blocked: false, continueReason: wakePrompt }
  const guard = await evaluateStopGuard(ctx, task, session, payload as Record<string, unknown>)
  if (guard.action === "continue") {
    return { blocked: false, continueReason: guard.reason }
  }
  const error = stopErrorWords(payload)
  const halt = error === null ? (guard.halt ?? null) : { kind: "error" as const, words: error }
  return { blocked: false, continueReason: null, ended: { task, halt, held } }
}

/** When the session's task was approved and finished; 0 while it is not, or there is none. */
export async function finishedAt(ctx: Ctx, payload: Prompt): Promise<number> {
  const target = await observedTarget(ctx, keyOf(String(payload.session_id ?? "")))
  if (target.kind !== "bound") return 0
  const task = await loadTask(ctx, target.repo, target.slug)
  if (task?.stage !== "shipped") return 0
  const state = JSON.parse(await ctx.fs.readFile(shipStatePath(task))) as { shipped?: number }
  return state.shipped ?? 0
}

/** An agent ends a hook after 5 to 10 seconds, so git gets less time here than in a status read. */
const HOOK_GIT_WAIT_MS = 2000

/** The session's task by the folder it is in; none when git does not answer in a hook's time. */
async function checkoutTask(ctx: Ctx, session: string): Promise<Task | null> {
  try {
    const checkout = probeCheckout(ctx.env.cwd(), HOOK_GIT_WAIT_MS)
    if (checkout === null) return null
    return await liveTaskFor(ctx, checkout, session, { boundOnly: true })
  } catch (cause) {
    if (cause instanceof GitSilent) return null
    throw cause
  }
}

export async function stopHook(
  ctx: Ctx,
  payload: Prompt,
  event: RunEvent | null,
): Promise<StopHookOutcome> {
  const session = typeof payload.session_id === "string" ? payload.session_id : ""
  if (!session) return { blocked: true, continueReason: null }
  // Prefer authoritative session binding (immune to cwd drift or 24h heartbeat expiry);
  // fall back to checkout lookup only when observedTarget has no record.
  const bound = await hookTask(ctx, payload).catch(() => null)
  if (payload.reason === "interrupted" || payload.reason === "user_interrupt") {
    if (bound) await recordTurnInterrupted(ctx, bound, session).catch(() => {})
    return { blocked: true, continueReason: null }
  }
  const resolved = bound ?? (await checkoutTask(ctx, session))
  if (!resolved || (await isArchived(ctx, resolved)))
    return { blocked: false, continueReason: null }
  return resolveLiveStop(ctx, resolved, session, payload, event)
}
