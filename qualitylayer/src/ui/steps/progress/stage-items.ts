// The one list of a stage, chosen from its data: the checks and reviewers of a check, or what the agent
// itself says it does. Every page and test asks here.

import type { TaskDetail } from "../../api.ts"
import { agentItems, helperItems } from "./agent-items.ts"
import { type StageItem, type StageItems, settleItems } from "./items.ts"
import { agentsOn, factoryPlace, type StagePlace } from "./place.ts"
import { reviewItems } from "./record-items.ts"
import { activityOf, reviewedItems, reviewOnlyItems } from "./review-only-items.ts"
import { checkItems } from "./suite-items.ts"
import { verifyItems } from "./verify-items.ts"

function rowsOf(task: TaskDetail, place: StagePlace, active: boolean): StageItem[] {
  if (place.surface === "review") {
    const { record, progress } = task.reviewOnly ?? {}
    return record
      ? reviewedItems(record, place.stop?.facts?.notRun ?? [])
      : reviewOnlyItems(progress ?? null, activityOf(task))
  }
  // A build that keeps steps has a page of its own; this list stands for one that keeps none.
  if (place.surface === "build" || place.surface === "plan") return active ? agentItems(task) : []
  const at = factoryPlace(place)
  if (place.surface === "verify") return verifyItems(task, at, place.stop?.facts?.notRun)
  const recorded = at ? [...checkItems(task, at), ...reviewItems(task, at)] : []
  if (recorded.length > 0) return recorded
  return active ? helperItems(task) : []
}

function titleOf({ surface }: StagePlace, items: readonly StageItem[]): string {
  if (surface === "verify") return "Checks"
  if (items.some((item) => item.key.startsWith("check-"))) return "Checks"
  if (surface === "review") return "Steps"
  return items.some((item) => item.key.startsWith("review-")) ? "Reviews" : "Steps"
}

export function stageItemsOf(task: TaskDetail, place: StagePlace, now: number): StageItems {
  const at = agentsOn(task, place, now)
  const items = settleItems(rowsOf(task, place, at.active), at)
  return { title: titleOf(place, items), items }
}
