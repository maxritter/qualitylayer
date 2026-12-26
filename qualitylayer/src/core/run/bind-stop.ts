// What a lead session's Stop leaves on its run: whether it was accepted, and the intent it settles to.

import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { fromLead, managed } from "./bind.ts"
import {
  isNoProgressHalt,
  type RunEvent,
  type RunIntent,
  type RunRecord,
  type StopCause,
  stoppedSentence,
} from "./contracts.ts"
import { armIntent, decideIntent, INTENT_HELPER_WAIT, intentFacts } from "./intent.ts"
import { updateRun } from "./registry.ts"

/** The Stop remains pending until QualityLayer's own hook has decided whether to block it. */
export async function settleRunStop(
  ctx: Ctx,
  event: RunEvent | null,
  blocked: boolean,
): Promise<void> {
  const run = managed(ctx)
  if (!run || !event || event.event !== "Stop" || !event.lead) return
  if (run.generation !== event.generation) return
  updateRun(ctx.home, run.id, event.generation, (current) => ({
    runEvents: (current.runEvents ?? []).map((row) =>
      row.generation === event.generation && row.sequence === event.sequence
        ? { ...row, accepted: !blocked && !row.interrupted }
        : row,
    ),
  }))
}

function matchesLeadStopForIntent(ctx: Ctx, run: RunRecord, event: RunEvent): boolean {
  const sameRun = event.generation === run.generation && event.nativeSession === run.nativeSession
  const prompt = run.lastPrompt
  const validPrompt =
    prompt !== undefined &&
    prompt.generation === run.generation &&
    prompt.sequence < event.sequence &&
    (!prompt.turn || !event.turn || prompt.turn === event.turn)
  return sameRun && validPrompt && fromLead(ctx, run, process.pid)
}

/**
 * The intent of a step that stopped unfinished with nothing recorded to wait on, or null where
 * something is. A person's pause stays theirs. A build promoted from planning was never armed: it
 * carries an intent only to say why it stopped (bind-hook-event.ts ends that).
 */
function haltedIntent(
  ctx: Ctx,
  run: Readonly<RunRecord>,
  facts: Awaited<ReturnType<typeof intentFacts>>,
  halt: StopCause,
): RunIntent | null {
  const promoted = run.plannedInApp && run.purpose.kind === "task"
  const intent =
    run.intent ??
    (promoted
      ? armIntent(facts.task, facts.session, new Date(ctx.clock.now()).toISOString())
      : null)
  if (!intent) return null
  // A review that went back to the agents left the intent complete; a step that halts is not.
  const result = decideIntent(
    intent.state === "complete" ? { ...intent, state: "active" } : intent,
    facts,
  )
  if (result.action !== "continue" && !isNoProgressHalt(result.intent)) return null
  const theirs = halt.kind === "asked" || halt.kind === "answered"
  return {
    ...intent,
    state: theirs ? "waiting" : "blocked",
    reason: stoppedSentence(run.agent, halt),
  }
}

function applyStopIntentPatch(
  ctx: Ctx,
  current: Readonly<RunRecord>,
  event: RunEvent,
  facts: Awaited<ReturnType<typeof intentFacts>>,
  halt: StopCause | null,
): Partial<RunRecord> | null {
  const last = current.runEvents?.at(-1)
  if (last?.sequence !== event.sequence || last.generation !== event.generation) return null
  const halted = halt === null ? null : haltedIntent(ctx, current, facts, halt)
  if (halted) return { intent: halted }
  if (!current.intent) return null
  const result = decideIntent(current.intent, facts)
  if (result.action === "continue") return null
  const enteredHelperWait =
    result.intent.state === "waiting" &&
    result.intent.reason === INTENT_HELPER_WAIT &&
    (current.intent.state !== "waiting" || current.intent.reason !== INTENT_HELPER_WAIT)
  if (enteredHelperWait) result.intent.waitSince = new Date(ctx.clock.now()).toISOString()
  return { intent: result.intent }
}

/**
 * A lead Stop records boundaries; the native harness owns whether another turn runs. `halt` says why
 * an unfinished step stopped with nothing to wait on, so the App shows that in place of Running.
 */
export async function continueRunIntent(
  ctx: Ctx,
  event: RunEvent | null,
  task: Task,
  halt: StopCause | null = null,
): Promise<void> {
  const run = managed(ctx)
  if (!event?.lead || event.event !== "Stop") return
  if (!run || (!run.intent && halt === null)) return
  if (!matchesLeadStopForIntent(ctx, run, event)) return
  const facts = await intentFacts(ctx, task, run)
  facts.interrupted = event.interrupted
  updateRun(ctx.home, run.id, run.generation, (current) =>
    applyStopIntentPatch(ctx, current, event, facts, halt),
  )
}
