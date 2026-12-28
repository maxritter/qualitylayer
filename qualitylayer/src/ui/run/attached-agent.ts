// The agent that is on a task although no session of this App shows it: the panel says so instead of
// offering a start as if nobody were there. A session the App runs has its conversation there, and one
// known to run outside has its own view (OutsideLead.tsx).

import { shellStatus } from "../../core/interaction-shell/status.ts"
import { agentName, type LiveSignals, livenessOf } from "../../core/live/liveness.ts"
import type { TaskDetail } from "../api.ts"
import { clockWords } from "../steps/progress/work-facts.ts"

export type AttachedAgent = { agent: string | null; stopped: boolean; title: string; line: string }

const AT_WORK = new Set(["chat", "plan", "implement", "verify"])
const ELSEWHERE = "Its conversation and its questions are in its own window."

function limitLine(resumeAt: number | null | undefined, resetsAt: number | null, now: number) {
  if (resumeAt != null) return `It goes on by itself at ${clockWords(resumeAt, now)}.`
  return resetsAt === null ? "" : `The limit resets at ${clockWords(resetsAt, now)}.`
}

const working = (agent: string | null): AttachedAgent => ({
  agent,
  stopped: false,
  title: `${agentName(agent)} works on this task`,
  line: ELSEWHERE,
})

/** An agent without hooks of its own: what it last reported says whether it works. */
function reportedAgent(task: TaskDetail, now: number): AttachedAgent | null {
  if (!task.session) return null
  const { state, agent } = shellStatus(task, now)
  return state === "working" || state === "quiet" ? working(agent) : null
}

/** What an agent's own signs say: it waits for its limit, stopped, waits, or works. */
function signalledAgent(signals: LiveSignals, now: number): AttachedAgent | null {
  const { agent, limit } = signals
  const name = agentName(agent)
  if (limit)
    return {
      ...working(agent),
      title: `${name} waits for its limit to reset`,
      line: `${limitLine(limit.resumeAt, limit.resetsAt, now)} ${ELSEWHERE}`.trim(),
    }
  const { state } = livenessOf(signals, now)
  if (state === "none") return null
  if (state === "stopped")
    return { agent, stopped: true, title: `${name} stopped`, line: "The work so far is kept." }
  const waits = state === "permission" || state === "turn-end"
  return waits ? { ...working(agent), title: `${name} waits in its own window` } : working(agent)
}

/** Null where no session has spoken for the task, or its work is over. */
export function attachedAgent(task: TaskDetail, now: number): AttachedAgent | null {
  if (task.archived || !AT_WORK.has(task.stage)) return null
  const signals = task.live?.signals ?? null
  return signals === null ? reportedAgent(task, now) : signalledAgent(signals, now)
}

/** How the card starts an agent: as its main move, plainly, or behind a fold. */
export function startWay(
  attached: AttachedAgent | null,
  { chosen, resumable, decides }: { chosen: string; resumable: boolean; decides: boolean },
): { label: string; quiet: boolean; folded: boolean } {
  if (attached === null) return { label: "Start here", quiet: decides, folded: false }
  if (!attached.stopped) return { label: "Start here", quiet: true, folded: true }
  // Its own session can go on: that button leads, over this card.
  const goesOn = !resumable && attached.agent === chosen
  return {
    label: goesOn ? "Continue here" : "Start here",
    quiet: decides || !goesOn,
    folded: false,
  }
}
