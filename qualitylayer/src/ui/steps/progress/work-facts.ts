// What the task's first row says while agents work on a stage: what they are at and since how long. When
// nobody does it says that, and afterwards how long it took.

import { ClockIcon, ListChecksIcon, PauseIcon } from "lucide-react"
import { shellStatus } from "../../../core/interaction-shell/status.ts"
import { agentName } from "../../../core/live/liveness.ts"
import type { TaskDetail } from "../../api.ts"
import type { Fact } from "../../shell/bar-facts.ts"
import { stripInlineCode } from "../../step-page/graph-edges.tsx"
import { buildView } from "../implement/view.ts"
import { spanWords } from "./items.ts"
import { agentsOn, factoryPlace, isCurrent, type StagePlace } from "./place.ts"

const WORK: Record<StagePlace["surface"], readonly [now: string, over: string]> = {
  plan: ["Writing", "Written"],
  build: ["Building", "Built"],
  checks: ["Checking", "Checked"],
  reviews: ["Reviewing", "Reviewed"],
  review: ["Reviewing", "Reviewed"],
  verify: ["Checking", "Checked"],
  stage: ["Working", "Done"],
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

type Doing = Omit<Fact, "key">

/** What agents are at, and since when; `null` where one beginning cannot be said. */
type Work = { doing: Doing; since: number | null }

/** The step of a build agents are on, by its name and with its own time, or how many there are. */
function buildingNow(task: TaskDetail, now: number): Work | null {
  const { steps } = buildView(task, true, now)
  const running = steps.filter(({ status }) => status === "run")
  if (running.length > 1)
    return { doing: { strong: `${running.length} steps`, words: "in progress" }, since: null }
  const at = task.live?.progress?.slice?.n
  const step = running[0] ?? steps.find(({ n }) => n === at)
  if (step === undefined) return null
  const place = `Step ${steps.indexOf(step) + 1} of ${steps.length}`
  return { doing: { strong: place, words: stripInlineCode(step.title) }, since: step.since ?? null }
}

function workingNow(task: TaskDetail, place: StagePlace, now: number): Work {
  const step = place.surface === "build" ? buildingNow(task, now) : null
  return step ?? { doing: { words: WORK[place.surface][0] }, since: spanOf(task, place).started }
}

function activeFacts(task: TaskDetail, place: StagePlace, now: number): Fact[] {
  const { doing, since } = workingNow(task, place, now)
  const facts: Fact[] = [{ key: "doing", icon: ListChecksIcon, ...doing }]
  const length = since === null ? "" : spanWords(now - since)
  if (since === null || length === "") return facts
  const title = `Since ${clockWords(since, now)}`
  return [...facts, { key: "since", icon: ClockIcon, words: length, title }]
}

/** The build's page says itself how it stands; a limit ends by itself, so the row asks for nothing. */
function pausedFacts(task: TaskDetail, now: number): Fact[] {
  const { agent, signals } = shellStatus(task, now)
  if (!signals?.limit) return []
  return [
    { key: "stands", icon: PauseIcon, words: `${agentName(agent)} waits for its limit to reset` },
  ]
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
    return [{ key: "stands", words: pastWords(WORK[place.surface][1], span) }]
  if (agentsOn(task, place, now).active) return activeFacts(task, place, now)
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
