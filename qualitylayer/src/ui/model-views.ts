import { type DocRole, roleOf } from "../core/docs/names.ts"
import { flowStepOf } from "../core/flow.ts"
import type { TaskDetail, TaskSummary } from "./api.ts"
import { decidedGate, fileOf, isEarlier, pendingGate, stepLabel, stepView } from "./model-core.ts"

function stageDefaultView(task: TaskDetail): string {
  if (task.stage === "implement") return "checkpoint"
  if (task.stage === "verify" || task.stage === "shipped") return "verify"
  const here = flowStepOf(task.stage)
  const mine = here !== null ? stepView(task, here) : ""
  if (task.docs.some((d) => d.name === mine && d.exists)) return mine
  const existing = task.docs.filter((d) => d.exists && d.name !== fileOf(task, "implement"))
  return existing[existing.length - 1]?.name ?? fileOf(task, "plan")
}

export function defaultDoc(task: TaskDetail): string {
  if (isEarlier(task)) return task.docs.find((d) => d.exists)?.name ?? fileOf(task, "plan")
  // A review has one page: what it checked and found.
  if (task.type === "review") return "verify"
  if (task.action === "implement" && pendingGate(task) === null) return fileOf(task, "plan")
  const target = pendingGate(task) ?? decidedGate(task)?.target ?? null
  if (target !== null) return target === "final" ? "verify" : target
  return stageDefaultView(task)
}

export function environmentBlockedChecks(list: TaskDetail["checklist"] | undefined): boolean {
  const failed = list?.groups.flatMap((g) => g.rows).filter((r) => r.state === "failed") ?? []
  const actual = failed.filter((r) => r.id !== "review" || !failed.some((v) => v.extra === true))
  return (
    actual.some((r) => r.id.startsWith("scenario:") || r.id.startsWith("acceptance:")) &&
    actual.every((r) => /^environment:\s*\S/i.test(r.text ?? ""))
  )
}

export const notesWorking = (task: Pick<TaskDetail, "changesRequested"> | TaskSummary): boolean =>
  ("changesRequested" in task ? task.changesRequested : null)?.notes.some(
    (n) => n.state !== "checked",
  ) === true

const DOC_WORDS: Partial<Record<DocRole, string>> = { plan: "the Plan" }

export function docWords(name: string): string | undefined {
  const role = roleOf(name)
  return role !== null ? DOC_WORDS[role] : undefined
}

export { commentTarget } from "./model-comment-place.ts"

export function firstName(name: string): string {
  const flat = name.trim()
  return (flat.includes("@") ? flat.split("@")[0] : flat.split(/\s+/)[0]) ?? flat
}

export function initialsOf(name: string): string {
  const flat = name.trim()
  if (flat === "") return "?"
  const words = flat.includes("@")
    ? [(flat.split("@")[0] ?? "").replace(/[^A-Za-z0-9]/g, "")]
    : flat.split(/\s+/)
  const letters =
    words.length > 1 ? `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}` : (words[0] ?? "").slice(0, 2)
  return letters.toUpperCase() || "?"
}

const TEAM_STAGE: Record<string, string> = {
  shipped: "Shipped",
  abandoned: "Abandoned",
}

export function teamStageWord(stage: string): string {
  const fixed = TEAM_STAGE[stage]
  if (fixed !== undefined) return fixed
  const step = flowStepOf(stage)
  return step !== null ? stepLabel(step) : stage
}
