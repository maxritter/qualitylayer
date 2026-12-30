// What the page of the checks says first: the check that runs, whoever reads the change, or what the agent
// is at since they answered.

import { agentName } from "../../../core/live/liveness.ts"
import { BUILT_HERE } from "../../../core/pages/lanes.ts"
import type { TaskDetail } from "../../api.ts"
import type { StageItem } from "../progress/items.ts"
import type { StagePlace } from "../progress/place.ts"
import { type BuildNow, buildNow } from "./build-now.ts"

const READS = /^(?:lane-(?:judge|security|second)|review-)/

/** A reviewer answered after the agent's last words: those tell of a wait that is over. */
function sinceAnswer(
  task: TaskDetail,
  at: BuildNow,
  items: readonly StageItem[],
  since: number,
): BuildNow {
  const answered = Math.max(0, ...(task.verifyLanes ?? []).map(({ ended = 0 }) => ended))
  const spoke = Math.max(at.said.at(-1)?.at ?? 0, task.live?.signals?.todo?.at ?? 0)
  // An answer of an earlier round says nothing of this one.
  if (answered < since || spoke >= answered) return at
  const found = items.some(({ state }) => state === "fixing")
  return {
    ...at,
    title: `${agentName(at.agent)} ${found ? "is fixing what the review found" : "is finishing the result"}`,
    words: "",
    said: [],
  }
}

/** The same for the checks: the check that runs or whoever reads the change comes before the agent's words. */
export function checkNow(
  task: TaskDetail,
  place: StagePlace,
  items: readonly StageItem[],
  now: number,
): BuildNow | null {
  const at = buildNow(task, place, now, false)
  if (at?.state !== "working") return at
  const works = items.filter(({ state }) => state === "working")
  const check = works.find(({ key }) => key === "lane-checks")
  if (check)
    return {
      ...at,
      title: "Running the project's checks",
      words: check.detail?.text ?? "Each command the plan names",
    }
  const reading = works.filter(({ key }) => READS.test(key)).length
  if (reading === 0) return sinceAnswer(task, at, items, place.attempt?.startedAt ?? 0)
  if (task.verifyLanes?.some(({ state, who }) => state === "running" && who === BUILT_HERE))
    return {
      ...at,
      title: `${agentName(at.agent)} reads its change again`,
      words: "No fresh reviewer: Settings keep the helpers in this session",
    }
  return {
    ...at,
    agent: null,
    ...(reading === 1
      ? {
          title: "A fresh reviewer is checking the change",
          words: "",
        }
      : {
          title: `${reading} fresh reviewers are checking the change`,
          words: "",
        }),
  }
}
