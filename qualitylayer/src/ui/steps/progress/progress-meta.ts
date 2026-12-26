// The line under a working stage's title: since when agents are on it, which round it is, and whether
// the person is needed. Afterwards it says how long it took.

import { resolveTaskAttention } from "../../../core/interaction-shell/attention.ts"
import { shellStatus } from "../../../core/interaction-shell/status.ts"
import { STOPPED_LABEL } from "../../../core/run/contracts.ts"
import type { TaskDetail } from "../../api.ts"
import { metaLine } from "../meta-line.ts"
import { spanWords } from "./items.ts"
import { agentsOn, factoryPlace, isCurrent, type StagePlace } from "./place.ts"
import { verifyRun } from "./verify-items.ts"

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
function spanOf(task: TaskDetail, place: StagePlace): Span {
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

function roundOf(task: TaskDetail, place: StagePlace): string | undefined {
  const round =
    factoryPlace(place)?.attempt?.visit ?? (place.surface === "verify" ? verifyRun(task).round : 1)
  return round > 1 ? `round ${round}` : undefined
}

/** A stage that is over, or one that is still ahead. */
function pastMeta(over: string, { started, ended }: Span, round: string | undefined): string {
  if (started === null) return "Not started yet"
  const span = ended === null ? "" : spanWords(ended - started)
  return metaLine(span === "" ? over : `${over} in ${span}`, round, undefined)
}

/** `starting`: an App session is on its way to the task, and its agent has not given a sign yet. */
export function progressMeta(
  task: TaskDetail,
  place: StagePlace,
  now: number,
  starting = false,
): string {
  const [verb, over] = WORK[place.surface]
  const span = spanOf(task, place)
  const { started } = span
  const round = roundOf(task, place)
  if (!isCurrent(task, place)) return pastMeta(over, span, round)
  const since = started === null ? undefined : `since ${clockWords(started, now)}`
  const { state, openItems } = shellStatus(task, now)
  if (agentsOn(task, place, now).active) {
    // An agent can go on while something waits: the banner and this line ask the same resolver.
    const needed =
      state === "waits-for-you" || openItems > 0 || resolveTaskAttention(task, now) !== null
    return metaLine(
      [verb, since].filter(Boolean).join(" "),
      round,
      needed ? undefined : "you are not needed",
    )
  }
  const stands =
    state === "stopped" ? STOPPED_LABEL : state === "waits-for-you" ? "Waits for you" : undefined
  if (starting && stands === undefined) return metaLine("The agent is starting", round, undefined)
  return metaLine(
    stands ?? "Nobody works on it now",
    started === null ? undefined : `started ${clockWords(started, now)}`,
    round,
  )
}
