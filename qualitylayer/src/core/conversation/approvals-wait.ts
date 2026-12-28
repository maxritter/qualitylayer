// The wait of an agent's permission hook for the person's answer in the App: how long, who still looks, and
// what becomes of a request nobody answered.

import type { Ctx } from "../../ctx.ts"
import type { NativeAgent } from "../agents/ids.ts"
import { procStartChecked } from "../process-info.ts"
import { takeDecision } from "./approvals.ts"
import { addPending, beatPending, clearPending, isPending, tooLong } from "./approvals-lifecycle.ts"
import type { ApprovalRequest } from "./approvals-tools.ts"
import {
  CUT_WAIT_MS,
  HOOK_BEAT_MS,
  isOpen,
  isViewed,
  readViewing,
  stopViewing,
  VIEW_CONFIRM_MS,
  VIEW_LEASE_MS,
  WAIT_MAX_MS,
} from "./approvals-viewing.ts"
import { type ApprovalDecision, nobodyAllowed } from "./types.ts"

const POLL_MS = 250
const VIEW_CHECK_MS = 1_000

export type WaitOptions = {
  pollMs?: number
  maxMs?: number
  /** Called with a function that drops the request, for a signal handler to run. */
  onPending?: (clear: () => Promise<void>) => void
}

type Target = { agent: NativeAgent; session: string; id: string }
type WaitLoopState = {
  start: number
  /** When a view that may answer last read. */
  seen: number
  checked: number
  beat: number
  maxMs: number
  /** Whether the request goes back to the agent the moment the view closes. */
  handsBack: boolean
}
type WaitStep = { state: WaitLoopState; done: boolean; decision?: ApprovalDecision }

/** The views that read the session, as this look finds them, and whether none is left. */
async function lookAtViews(
  ctx: Ctx,
  { agent, session }: Target,
  state: WaitLoopState,
  now: number,
): Promise<{ state: WaitLoopState; left: boolean }> {
  const marker = await readViewing(ctx, agent, session, now)
  const seen = Math.max(state.seen, marker?.at ?? 0)
  const quiet =
    seen > state.start ? now - seen > VIEW_LEASE_MS : now - state.start >= VIEW_CONFIRM_MS
  // Another page may still show the request: where nobody else asks, a closed view is given that time.
  const closed = marker === null && state.handsBack
  return { state: { ...state, seen }, left: closed || quiet }
}

/** Whether the request is still there; the hook says now and then that it lives. */
async function stillWaits(
  ctx: Ctx,
  { agent, session, id }: Target,
  state: WaitLoopState,
  now: number,
): Promise<boolean> {
  if (now - state.checked >= VIEW_CHECK_MS) {
    state.checked = now
    if (!(await isPending(ctx, agent, session, id))) return false
  }
  if (now - state.beat < HOOK_BEAT_MS) return true
  state.beat = now
  return beatPending(ctx, agent, session, id)
}

async function pollApprovalStep(
  ctx: Ctx,
  target: Target,
  before: WaitLoopState,
): Promise<WaitStep> {
  const { agent, session, id } = target
  const decision = await takeDecision(ctx, agent, session, id)
  if (decision !== null) return { state: before, done: true, decision }
  const now = ctx.clock.now()
  if (now - before.start >= before.maxMs) return { state: before, done: true }
  const { state, left } = await lookAtViews(ctx, target, before, now)
  return { state, done: left || !(await stillWaits(ctx, target, state, now)) }
}

/**
 * Ask the Conversation view and wait. Null at once when the view is not open on this session: nothing was
 * filed, and the agent's own rules apply. A filed request may have been seen anywhere in the App, so without
 * an answer it is refused where the agent would not ask the person itself (approvals-reviewer.ts).
 */
export async function awaitApproval(
  ctx: Ctx,
  request: ApprovalRequest,
  options: WaitOptions = {},
): Promise<ApprovalDecision | null> {
  const { agent, session, approval } = request
  if (!(await isOpen(ctx, agent, session))) return null
  const start = ctx.clock.now()
  const added = { ...approval, createdAt: new Date(start).toISOString(), session }
  const own = request.options.pid === process.pid ? procStartChecked(process.pid)[0] : null
  const filed = { ...request.options, ...(own !== null ? { start: own } : {}) }
  if (!(await addPending(ctx, added, filed))) return null
  const clear = () => clearPending(ctx, agent, session, approval.id)
  options.onPending?.(clear)
  const denies = (approval.unanswered ?? "denied") === "denied"
  let state: WaitLoopState = {
    start,
    seen: 0,
    checked: start,
    beat: start,
    maxMs: options.maxMs ?? (tooLong(added) ? CUT_WAIT_MS : WAIT_MAX_MS),
    handsBack: !denies,
  }
  const target = { agent, session, id: approval.id }
  try {
    for (;;) {
      const step = await pollApprovalStep(ctx, target, state)
      state = step.state
      if (step.decision) return step.decision
      if (step.done) break
      await ctx.clock.sleep(options.pollMs ?? POLL_MS)
    }
  } catch (cause) {
    if (!denies) throw cause
  } finally {
    await clear()
  }
  if (!denies) return null
  // A page that went without closing left its marker: later calls are not refused for it.
  if (!(await isViewed(ctx, agent, session))) await stopViewing(ctx, agent, session)
  return { behavior: "deny", message: nobodyAllowed({ ...added, cut: tooLong(added) }) }
}
