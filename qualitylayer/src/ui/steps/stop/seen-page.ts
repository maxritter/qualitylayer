// The version of a stop's page that stands on this window's screen. The page is drawn in the task's
// body and the decision is taken in its header, and the task may already know a newer version than the
// one the person reads: a decision names what they had in front of them.

import type { TaskDetail } from "../../api.ts"

/** Null: the stop stood there without a page. */
const seen = new Map<string, string | null>()
const key = (taskId: string, stop: string) => `${taskId}\n${stop}`

/** Undefined where the page does not say which version it is: nothing is claimed then. */
export function noteSeenPage(taskId: string, stop: string, version: string | null | undefined) {
  if (version === undefined) seen.delete(key(taskId, stop))
  else seen.set(key(taskId, stop), version)
}

type SeenPage = { pageDigest?: string | null }

/** What a decision on this stop carries; nothing when this window never showed it. */
export function seenPage(taskId: string, stop: string): SeenPage {
  const version = seen.get(key(taskId, stop))
  return version === undefined ? {} : { pageDigest: version }
}

/** The same for the stop that the task's Plan or final approval decides. */
export function seenAtGate(task: Pick<TaskDetail, "id" | "gate" | "factoryRun">): SeenPage {
  const surface = task.gate?.target === "final" ? "verify" : "plan"
  const run = task.factoryRun
  if (!run) return seenPage(task.id, surface)
  const { stageOrder, stages } = run.pinnedSpec.blueprint
  const stops = stageOrder.filter((id) => stages[id]?.surface === surface)
  const at = stops.find((id) => id === run.executingStageId)
  return seenPage(task.id, at ?? stops.at(surface === "plan" ? 0 : -1) ?? surface)
}
