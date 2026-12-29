// What approving a change rests on beside the proof: its pull request, the ways to approve, and what
// the team's review holds back.

import type { Reviewer, ReviewThread } from "./threads.ts"

export type PullRequestView = {
  number: number | null
  title: string
  url: string
  state: "open" | "merged" | "closed" | "draft"
  /** "checks passing", "2 checks failing" … as GitHub reports them. */
  checks: string
  branch: string
  head?: string
  failingChecks?: string[]
  /** What the task keeps of it while `gh` is still being asked; the page hears again when it answers. */
  pending?: true
}

/** How the three Approve choices stand: what each needs, and why one is off. */
export type ApproveChoices = {
  /** Approve and open a pull request needs `gh` and the task's own branch checked out; the reason when it is off, else null. */
  pullRequest: { ok: boolean; reason: string | null }
  /** The branch the commands push; null when the checkout is on none. */
  branch: string | null
  /** Copy the git commands: push the branch and open the pull request by hand, one per line. */
  commands: string[]
  /** The same as one text, ready to copy. */
  text: string
  /** Why the pull request the person chose at the approval could not be opened; null when nothing failed. */
  lastError: string | null
}

/** What the team's review holds back: an open thread, or a reviewer who has not approved. */
export function shipBlockers(review: { threads: ReviewThread[]; reviewers: Reviewer[] }): string[] {
  const waits: string[] = []
  const open = review.threads.filter((t) => t.state === "open" && t.src !== "link").length
  if (open > 0) waits.push(`${open} open ${open === 1 ? "thread" : "threads"}`)
  const holding = review.reviewers.filter((r) => r.role === "team" && r.state !== "approved")
  if (holding.length > 0) {
    const names = holding.map((r) => r.name).join(", ")
    waits.push(`${names} ${holding.length === 1 ? "has" : "have"} not approved yet`)
  }
  return waits
}
