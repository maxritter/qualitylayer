// Where an approved change stands: its approval saved or not, its pull request, the commits made since,
// and whether any of it waits on the person.

import type { LandingState } from "../../core/ship/landing.ts"
import { isWaiting } from "../../core/ship/pr-words.ts"
import type { TaskSummary } from "../api.ts"

export function hasUnsettledFinalApproval(task: Pick<TaskSummary, "stage" | "gate">): boolean {
  if (task.stage === "abandoned") return false
  return task.gate?.target === "final" && task.gate.decision === "approved" && !task.gate.settled
}

/**
 * The person's final approval is saved: the task shipped, or its final approval waits to be
 * applied (in Verify, also while it rechecks). From that moment nothing of the task
 * waits on them for the approval, and no page offers Approve again. A settled approval on a task
 * that is not shipped belongs to an earlier round of a reopened task.
 */
export const finalApproved = (task: Pick<TaskSummary, "stage" | "gate">): boolean =>
  task.stage === "shipped" || hasUnsettledFinalApproval(task)

/** A shipped task whose pull request is open: it stays under Open now, not under Shipped. */
export const prOpen = (task: Pick<TaskSummary, "stage" | "pullRequest">): boolean =>
  task.stage === "shipped" && task.pullRequest?.state === "open"

/** Something of the open pull request waits on the person: the one fact Home and the sidebar share. */
export const prWaits = (task: Pick<TaskSummary, "stage" | "pullRequest">): boolean =>
  prOpen(task) && task.pullRequest !== undefined && isWaiting(task.pullRequest.waiting)

/** A shipped task whose change has not reached its base branch yet: the chat stays open for merge, deploy and tweaks. */
export const landingOf = (
  task: Pick<TaskSummary, "stage"> & { landing?: LandingState | null },
): LandingState | null =>
  task.stage === "shipped" && task.landing?.state === "landing" ? task.landing : null

/** Two ids of one commit, one of them possibly shortened. */
const sameCommit = (a: string, b: string | null): boolean =>
  b !== null && a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a))

/**
 * The commits made after the approval that still wait for the person. Without a pull request, all
 * of them (Approve change). With one open, those it does not carry: the pull request is opened
 * with the approved commit alone, so a later commit is in it only once it was pushed (Push the
 * fix), and then the merge accepts it. A pull request whose head is not among them and is not the
 * approved commit (pushed from elsewhere, rewritten) is taken to carry them, as before.
 */
export function sinceOutsidePullRequest(
  task: Pick<TaskSummary, "stage" | "pullRequest"> & { landing?: LandingState | null },
): LandingState["since"] {
  const landing = landingOf(task)
  if (landing === null) return []
  if (!prOpen(task)) return landing.since
  const head = task.pullRequest?.head ?? ""
  // Not read yet, or still at the approved commit: nothing after the approval is in it.
  if (head === "" || sameCommit(head, landing.approvedHead)) return landing.since
  const pushed = landing.since.findIndex((commit) => sameCommit(commit.sha, head))
  return pushed < 0 ? [] : landing.since.slice(0, pushed)
}

/**
 * Commits were made after the approval and wait for the person's Approve change. With the pull
 * request open that move is not theirs: what it carries the merge accepts, and what it does not
 * carry waits for Push the fix (`pushWaits`).
 */
export const landingWaits = (
  task: Pick<TaskSummary, "stage" | "pullRequest"> & { landing?: LandingState | null },
): boolean => !prOpen(task) && pendingHead(landingOf(task)) !== null

/**
 * The open pull request does not carry every commit made since the approval: the ones it lacks
 * wait for the person's Push the fix, whether or not anything else of the pull request waits.
 */
export const pushWaits = (task: Parameters<typeof landingWaits>[0]): boolean =>
  prOpen(task) && sinceOutsidePullRequest(task).length > 0

/**
 * What the person has not approved yet: approved files changed again before any commit took them, the
 * newest commit after the approval, or the head of a branch rewritten since (amend, rebase,
 * force-push), which lists no commits but is never hidden.
 */
export function pendingHead(landing: LandingState | null): string | null {
  if (landing === null) return null
  if (landing.uncommitted?.now !== undefined) return landing.uncommitted.now
  if (landing.rewritten === true) return landing.tip ?? null
  return landing.since[0]?.sha ?? null
}

/** Something waits on the person in an open shipped task: a pull request thread, or changes after the approval. */
export const openWaits = (task: Parameters<typeof landingWaits>[0]): boolean =>
  prWaits(task) || landingWaits(task) || pushWaits(task)

/** A shipped task whose change is not in its base branch yet: its pull request is open, or it has not landed. */
export const unlanded = (task: Pick<TaskSummary, "stage" | "pullRequest" | "landing">): boolean =>
  prOpen(task) || landingOf(task) !== null

/**
 * A shipped task that stays in the open list: only one that still needs the person (a thread or a
 * failing check on its pull request, changes after the approval). An approved task nobody has to
 * act on stands with the finished ones from the click on, its pull request open or not: nothing
 * runs (Max, 10 November 2026).
 */
export const staysOpen = (task: Pick<TaskSummary, "stage" | "pullRequest" | "landing">): boolean =>
  openWaits(task)
