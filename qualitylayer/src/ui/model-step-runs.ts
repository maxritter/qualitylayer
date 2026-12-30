import type { TaskSummary } from "./api.ts"

type Row = NonNullable<TaskSummary["helpers"]>[number]

function reviewRows(task: TaskSummary): Row[] {
  return (task.helpers ?? []).filter((r) => {
    if (r.kind !== "review") return false
    if (r.state === "running") return true
    return r.id === "review-plan" ? task.stage === "plan" : task.stage !== "plan"
  })
}

export function approvalLockReason(task: TaskSummary): string | null {
  if (!task.gate?.locked) return null
  const review = reviewRows(task).find((row) => row.state === "running")
  if (review) {
    const who = /^Panel review\b/.test(review.label ?? "")
      ? "The panel"
      : (review.label ?? "The other agent").replace(/ review$/i, "")
    return `${who} is reviewing${task.stage === "plan" ? " the Plan" : ""}`
  }
  const finished = reviewRows(task).find((row) => row.id === "review-plan")
  if (finished?.state === "done") return "Review findings need an update"
  return finished ? "Review needs attention" : "Approval pending"
}
