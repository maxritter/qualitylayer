import { STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import type { TaskSummary } from "../api.ts"
import { rowEnd } from "./project-model.ts"
import type { RowLook } from "./row-look.ts"

export function rowStage(task: TaskSummary): string {
  if (task.factory?.background && task.stage === "shipped" && !task.archived) return "Done"
  // A finished review factory shipped nothing: it goes by what it was, as a review task does.
  if (task.factory?.kind === "review" && task.stage === "shipped" && !task.archived) return "Review"
  if (
    !task.archived &&
    task.stage !== "shipped" &&
    task.stage !== "abandoned" &&
    task.factory?.stageLabel
  ) {
    return task.factory.stageLabel
  }
  return rowEnd(task)
}

/** Only presentation shortens; the row's full state stays in its accessible name and tooltip. */
export function compactStatus(look: RowLook): string {
  // The agent's own line (what it does now, what it asks) is already short.
  if (look.session !== null) return look.sub
  if (look.state === "stopped" && look.sub.endsWith(" · Continue")) return "Stopped · Continue"
  if (
    [
      "Running in the App",
      "building",
      "reading the code",
      "writing the Plan",
      "preparing your review",
      "changing the result",
    ].includes(look.sub)
  )
    return "Working"
  if (look.sub.startsWith("Quiet ")) return "Quiet"
  return look.sub
}

export function rowDescription(
  task: TaskSummary,
  look: RowLook,
  age: string,
  unread: boolean,
): string {
  const stage = rowStage(task)
  const status = stage.toLowerCase() === look.sub.toLowerCase() ? stage : `${stage} · ${look.sub}`
  const factoryNote =
    task.factory && task.factory.id !== STANDARD_FACTORY_ID ? ` Factory: ${task.factory.name}.` : ""
  const when = age === "" ? "" : age === "now" ? " Last changed now." : ` Last changed ${age} ago.`
  return `${task.title}. ${status}.${factoryNote}${when}${unread ? " Changed since you looked." : ""}`
}
