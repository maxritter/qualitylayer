import { unwrittenPlan } from "../../core/plan-written.ts"
import type { TaskDetail } from "../api.ts"
import { donePointItems, type StepDocument } from "./document.ts"
import { quotedRequest } from "./request-text.ts"

function isEligibleForPreparation(task: TaskDetail, doc: StepDocument | null): doc is StepDocument {
  if (task.stage !== "plan" || task.archived || doc?.step !== "plan") return false
  if (donePointItems(task.items ?? []).length > 0) return false
  return !doc.markers.some((marker) => marker.name === "artifact")
}

/** The initial Plan has no authored lead content; managed fallbacks and decisions are not its draft. */
export function planPreparation(
  task: TaskDetail,
  doc: StepDocument | null,
): { request: string } | undefined {
  if (!isEligibleForPreparation(task, doc)) return undefined
  const unwritten = unwrittenPlan(doc.markdown)
  if (unwritten === null) return undefined
  const quoted = unwritten.quote === "" ? "" : quotedRequest(unwritten.quote)
  return { request: task.request ?? quoted }
}

/** Something of the Plan stands to be read while its questions wait. Once approved it is no draft. */
export const readableDraft = (task: TaskDetail, doc: StepDocument | null): boolean =>
  task.stage === "plan" && doc !== null && planPreparation(task, doc) === undefined
