// One place asks: the one the task's two sides name (Settings › General). An agent's own dialog cannot
// be closed from outside, so while an agent asks there, the App shows what it asks and takes no answer.
// Once that agent is gone, nobody asks there any more, and the App takes the answer.

import { type LiveSignals, livenessOf } from "../live/liveness.ts"
import { approvesInAgent, askedInAgent } from "./sides.ts"

type Host = Parameters<typeof askedInAgent>[0]
type Asked = Parameters<typeof askedInAgent>[1]

/** The session closed or its process is gone. One the person only interrupted still has its window. */
export function agentGone(signals: LiveSignals | null | undefined, now: number): boolean {
  if (signals == null) return false
  const life = livenessOf(signals, now)
  return life.state === "stopped" && life.why !== "interrupted"
}

/** Whether these questions are asked in the agent's own window now, so not in the App. */
export const askedThere = (
  host: Host,
  questions: Asked,
  signals: LiveSignals | null | undefined,
  now: number,
): boolean => askedInAgent(host, questions) && !agentGone(signals, now)

/** Whether the task's approvals are asked in the agent's own window now. */
export const approvedThere = (
  host: Host,
  signals: LiveSignals | null | undefined,
  now: number,
): boolean =>
  host.answers !== undefined &&
  approvesInAgent({ answers: host.answers, approvals: host.approvals }) &&
  !agentGone(signals, now)

/** Why the App took no answer, for a page that was open before or a panel that still offers one. */
export const askedThereMessage = (what: "question" | "approval"): string =>
  what === "question"
    ? "Your agent asks this in its own window, so answer it there. To answer in the App, change Settings › General › Answer questions in."
    : "Your agent asks for this approval in its own window, so decide there. To approve in the App, change Settings › General › Approve in."
