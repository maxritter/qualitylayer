// What the task's first row says of a stage that agents work on: nothing while they do, because its page
// and the sidebar say it. When nobody does it says that, and afterwards how long it took.

import { ClockIcon, PauseIcon } from "lucide-react"
import { resolveTaskAttention } from "../../../core/interaction-shell/attention.ts"
import { shellStatus } from "../../../core/interaction-shell/status.ts"
import { agentName } from "../../../core/live/liveness.ts"
import type { TaskDetail } from "../../api.ts"
import type { Fact } from "../../shell/bar-facts.ts"
import { spanWords } from "./items.ts"
import { agentsOn, factoryPlace, isCurrent, type StagePlace } from "./place.ts"

const OVER: Record<StagePlace["surface"], string> = {
  plan: "Written",
  build: "Built",
  checks: "Checked",
  reviews: "Reviewed",
  review: "Reviewed",
  verify: "Checked",
  stage: "Done",
}

/** `11:50` today, `4 Nov, 13:40` on another day, in the viewer's own clock. */
export function clockWords(at: number, now: number): string {
  const date = new Date(at)
  const time = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
  if (date.toDateString() === new Date(now).toDateString()) return time
  return `${date.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${time}`
}

type Span = { started: number | null; ended: number | null }

/** When this round of the stage began and ended, by the run or by the task's own moves. */
export function spanOf(task: TaskDetail, place: StagePlace): Span {
  if (place.surface === "review") return { started: task.created, ended: null }
  const at = factoryPlace(place)
  if (at !== null)
    return { started: at.attempt?.startedAt ?? null, ended: at.attempt?.endedAt ?? null }
  const moves = task.events.filter((event) => typeof event.ts === "number")
  const into = moves.findLast((event) => event.to === place.step)
  const out = into && moves.find((e) => e.from === place.step && Number(e.ts) >= Number(into.ts))
  const started = place.step === "plan" && !into ? task.created : into?.ts
  return {
    started: typeof started === "number" ? started : null,
    ended: typeof out?.ts === "number" ? out.ts : null,
  }
}

/** A stage that is over, or one that is still ahead. */
function pastWords(over: string, { started, ended }: Span): string {
  if (started === null) return "Not started yet"
  const span = ended === null ? "" : spanWords(ended - started)
  return span === "" ? over : `${over} in ${span}`
}

/**
 * The build's page says itself how it stands. A limit ends by itself, so the row asks for nothing; an
 * answer the agent waits for in its own window is named where no request of the App does.
 */
function pausedFacts(task: TaskDetail, now: number): Fact[] {
  const { agent, signals, state } = shellStatus(task, now)
  const name = agentName(agent)
  if (signals?.limit)
    return [{ key: "stands", icon: PauseIcon, words: `${name} waits for its limit to reset` }]
  if (state !== "waits-for-you" || resolveTaskAttention(task) !== null) return []
  return [{ key: "stands", words: `Waits for your answer in ${name}`, tone: "warn" }]
}

/** `starting`: an App session is on its way to the task, and its agent has not given a sign yet. */
export function workFacts(
  task: TaskDetail,
  place: StagePlace,
  now: number,
  starting = false,
): Fact[] {
  const span = spanOf(task, place)
  const { started } = span
  if (!isCurrent(task, place))
    return [{ key: "stands", words: pastWords(OVER[place.surface], span) }]
  if (agentsOn(task, place, now).active) return []
  if (place.surface === "build" && !starting) return pausedFacts(task, now)
  const at = started === null ? "" : clockWords(started, now)
  const { state } = shellStatus(task, now)
  // The request beside the task's name says that it stopped or what it waits for.
  const asked = state === "stopped" || state === "waits-for-you"
  if (starting && !asked) return [{ key: "stands", words: "The agent is starting" }]
  return [
    ...(asked ? [] : [{ key: "stands", words: "Nobody works on it now" }]),
    ...(at === "" ? [] : [{ key: "since", icon: ClockIcon, words: `started ${at}` }]),
  ]
}
