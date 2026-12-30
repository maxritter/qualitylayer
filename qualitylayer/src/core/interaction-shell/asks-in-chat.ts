import { wakesOf } from "../agents/wakes.ts"
import { calm, type LiveSignals, livenessOf } from "../live/liveness.ts"
import type { StartupPrompt } from "../run/startup-prompt.ts"
import {
  agentIdOf,
  autonomousTask,
  runningHelpers,
  type StatusInput,
  workEnded,
} from "./status-helpers.ts"

/** A turn end shows as Your turn only after this long, so a quick next step never flickers. */
export const TURN_HOLD_MS = 2000

export type LiveTask = StatusInput & { startupPrompt?: StartupPrompt }

function isEligibleForAsksInChat(task: LiveTask): boolean {
  if (task.stage === "verify" || task.stage === "chat" || task.archived || !autonomousTask(task)) {
    return false
  }
  if (workEnded(task) || task.action !== null || task.startupPrompt !== undefined) return false
  if (task.stopped !== undefined) return false
  if ((task.gate != null && !task.gate.settled) || task.factory?.gate) return false
  return task.session?.state !== "waiting"
}

function hasOpenAsksBlocker(task: LiveTask): boolean {
  const question = task.question === undefined ? task.live?.question : task.question
  if (question != null || task.batch?.members.some((m) => m.answer === undefined)) return true
  if ((task.live?.needs ?? []).some((n) => n.state !== "resolved")) return true
  return (task.live?.refusal?.count ?? 0) >= 2
}

function turnOver(signals: LiveSignals, now: number): boolean {
  const lv = livenessOf(signals, now)
  return lv.state === "turn-end" && now - lv.at >= TURN_HOLD_MS
}

/**
 * In Implement or Verify's checks the lead agent ended its turn (its own recorded Stop, after the
 * hold) with nothing left that wakes it, so the next move is the person's, in its chat. Its next
 * sign of life ends it. A question card, a gate, a permission prompt, the build start, a build need,
 * a gate wait, a second refusal and a stop keep their own states; a lead whose helpers or own
 * background work still run waits on them, not on the person, and an agent whose record cannot say
 * so (agents/wakes.ts) is never this state.
 */
export function asksInChat(task: LiveTask, now = Date.now()): boolean {
  const signals = calm(task.live?.signals ?? null)
  if (signals === null || signals.ask?.waiting === true) return false
  // They asked for changes and have yet to say which: nothing that still runs can answer that.
  if (task.gate?.unsaid) return turnOver(signals, now)
  if (!isEligibleForAsksInChat(task) || hasOpenAsksBlocker(task)) return false
  // Only where QualityLayer can know nothing will wake the agent (agents/wakes.ts): an agent whose
  // record cannot say never lights it, one whose record can lights only while nothing is open.
  if (wakesOf(agentIdOf(task)).wakes === "unknown" || task.live?.backgroundRunning === true) {
    return false
  }
  return turnOver(signals, now) && runningHelpers(task, now).length === 0
}
