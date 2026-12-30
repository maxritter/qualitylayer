import type { TaskDetail } from "../../api.ts"

const clock = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })

function decidedPlanMeta(
  decision: string | undefined,
  at: number | undefined,
  approvedBy: { login: string; via: "github" } | undefined,
  unasked: boolean,
): string {
  const time = at !== undefined ? ` ${clock(at)}` : ""
  if (decision === "changes") return `changes sent${time} · the planner folds them in`
  if (unasked) return `went on without approval${time}`
  const by = approvedBy ? ` by @${approvedBy.login} on GitHub` : ""
  return `approved${by}${time}`
}

function lockedPlanMeta(
  locked: string,
  reviewState: TaskDetail["helpers"][number]["state"] | undefined,
  folding: number | undefined,
): string {
  const round = /\bround ([12]) of 2\b/.exec(locked)?.[1]
  if (reviewState === "running") {
    return round !== undefined ? `reviewing Plan · round ${round} of 2` : "reviewing Plan"
  }
  if (reviewState === "done") return "updating Plan"
  if (reviewState === "failed" || reviewState === "timed_out") return "review paused"
  if (folding !== undefined) return `answer sent ${clock(folding)} · the planner folds it in`
  return "not ready to approve"
}

/** The meta line of the Plan: the document's state, when, and what it needs from the person. */
export function planMeta(input: {
  phase: "open" | "writing" | "decided"
  locked: string | null
  /** The lock is a late answer the planner folds in: when the person sent it. */
  folding?: number | undefined
  reviewState?: TaskDetail["helpers"][number]["state"]
  decision?: string | undefined
  at?: number | undefined
  /** Approved by a review on the Plan's pull request: who, and where. */
  approvedBy?: { login: string; via: "github" } | undefined
  /** The task runs without Plan approval: nobody was asked. */
  unasked?: boolean
}): string {
  const { phase, locked, decision, at, approvedBy } = input
  if (phase === "writing") return "draft · Approve unlocks when it is complete"
  if (phase === "decided") return decidedPlanMeta(decision, at, approvedBy, input.unasked === true)
  if (locked !== null) return lockedPlanMeta(locked, input.reviewState, input.folding)
  return "ready to approve"
}
