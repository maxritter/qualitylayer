// The line over the build: since when agents are on it and how long that is, or how it stands.

import { shellStatus } from "../../../core/interaction-shell/status.ts"
import type { TaskDetail } from "../../api.ts"
import { STEP_TITLES } from "../../step-page/titles.ts"
import { metaLine } from "../meta-line.ts"
import { spanWords } from "../progress/items.ts"
import { agentsOn, factoryPlace, isCurrent, type StagePlace } from "../progress/place.ts"
import { clockWords, spanOf } from "../progress/work-facts.ts"

/** `27 Dec, 07:01`, in the viewer's own clock. */
const when = (at: number): string => {
  const date = new Date(at)
  const day = date.toLocaleDateString("en-GB", { day: "numeric", month: "short" })
  return `${day}, ${date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`
}

/** How often agents came to this stage. */
function roundOf(task: TaskDetail, place: StagePlace): string {
  const visits =
    factoryPlace(place)?.attempt?.visit ??
    task.events.filter((event) => event.to === place.step).length
  return visits > 1 ? `round ${visits} ` : ""
}

/** Where the task is now, once it left this stage. */
function nextWords(task: TaskDetail, place: StagePlace): string | undefined {
  const at = factoryPlace(place)
  if (at !== null) {
    const { executingStageId, pinnedSpec } = at.run
    const stage = executingStageId ? pinnedSpec.blueprint.stages[executingStageId] : undefined
    return stage ? `now in ${stage.displayName}` : undefined
  }
  return task.stage === "verify" ? `now in ${STEP_TITLES.verify}` : undefined
}

function overWords(task: TaskDetail, place: StagePlace): string {
  const { started, ended } = spanOf(task, place)
  if (started === null) return "The build has not started"
  if (ended === null) return "Built"
  const took = spanWords(ended - started)
  return metaLine(
    `Built ${when(ended)}`,
    took === "" ? undefined : `took ${took}`,
    nextWords(task, place),
  )
}

/** How a build stands that nobody works on, and since when. */
function restOf(task: TaskDetail, now: number): { words: string; at: number | null } {
  const { state, signals } = shellStatus(task, now)
  const limit = signals?.limit
  if (!limit && state !== "stopped")
    return {
      words: state === "waits-for-you" ? "Waits for you" : "Nobody works on it now",
      at: null,
    }
  const at = limit ? limit.at : (signals?.stoppedAt ?? signals?.end?.at ?? null)
  const verb = limit?.resumeAt == null ? "Stopped" : "Paused"
  return { words: at === null ? verb : `${verb} ${when(at)}`, at }
}

/** `starting`: an agent is on its way and has not given a sign yet. */
export function buildMeta(
  task: TaskDetail,
  place: StagePlace,
  now: number,
  starting: boolean,
): string {
  if (!isCurrent(task, place)) return overWords(task, place)
  const { started } = spanOf(task, place)
  const begun = (words: string) => `${roundOf(task, place)}started ${words}`
  if (agentsOn(task, place, now).active) {
    const span = started === null ? "" : spanWords(now - started)
    return metaLine(
      "Building",
      started === null ? undefined : begun(when(started)),
      span === "" ? undefined : `${span} so far`,
    )
  }
  const rest = starting ? { words: "The agent is starting", at: null } : restOf(task, now)
  if (started === null) return rest.words
  // The day is said once.
  const clock = rest.at === null ? when(started) : clockWords(started, rest.at)
  return metaLine(rest.words, begun(clock), undefined)
}
