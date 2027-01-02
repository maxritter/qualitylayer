// Where an approved change stands: its approval saved or not, its pull request, the commits made since,
// and whether any of it waits on the person.

import type { LandingState } from "../../core/ship/landing.ts"
import { currentRequest } from "../../core/ship/pr-merge-order.ts"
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

/** The change was finished without the person's approval, as they had asked for. */
export const withoutThem = ({ gate }: Pick<TaskSummary, "gate">): boolean =>
  gate?.target === "final" && gate.by === "auto-mode"

/**
 * The message an approval given in the agent's chat rests on, for the words that say it is approved;
 * absent for one given in the App.
 */
export function approvalMessage(
  task: Pick<TaskSummary, "gate">,
  final: boolean,
): string | undefined {
  const { gate } = task
  if (gate?.decision !== "approved" || (gate.target === "final") !== final) return undefined
  if (!gate.asked) return undefined
  return `${withoutThem(task) ? "You switched its approvals off" : "Approved in the chat"}: “${gate.asked}”`
}

/** A shipped task whose pull request is open: it stays under Open now, not under Shipped. */
export const prOpen = (task: Pick<TaskSummary, "stage" | "pullRequest">): boolean =>
  task.stage === "shipped" && currentRequest(task.pullRequest)?.state === "open"

/** Something of its pull requests waits on the person: the one fact Home and the sidebar share. */
export function prWaits(task: Pick<TaskSummary, "stage" | "pullRequest">): boolean {
  const request = currentRequest(task.pullRequest)
  return task.stage === "shipped" && request !== undefined && isWaiting(request.waiting)
}

/**
 * A shipped task whose change has not reached its base branch yet: the chat stays open for merge, deploy and
 * tweaks. A run in the background asked nobody for an approval, so nothing of it waits for a merge.
 */
export const landingOf = ({
  stage,
  factory,
  landing,
}: Pick<TaskSummary, "stage" | "factory"> & {
  landing?: LandingState | null
}): LandingState | null =>
  stage === "shipped" && landing?.state === "landing" && !factory?.background ? landing : null

/** Two ids of one commit, one of them possibly shortened. */
const sameCommit = (a: string, b: string | null): boolean =>
  b !== null && a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a))

/**
 * The commits made after the approval that nothing sent out yet. Without a pull request, all of them:
 * its dialog names them, and until then they ask for nothing. With one open, those it does not carry: the pull request is opened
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
  // A push stands in the branch at once; the request itself is read again a little later.
  const sent = landing.since.findIndex(({ sha }) => sameCommit(sha, landing.pushed ?? null))
  const waiting = sent < 0 ? landing.since : landing.since.slice(0, sent)
  const head = task.pullRequest?.head ?? ""
  // Not read yet, or still at the approved commit: nothing after the approval is in it.
  if (head === "" || sameCommit(head, landing.approvedHead)) return waiting
  const pushed = landing.since.findIndex((commit) => sameCommit(commit.sha, head))
  return pushed < 0 ? [] : waiting.slice(0, pushed)
}

/**
 * The open pull request does not carry every commit made since the approval: the ones it lacks
 * wait for the person's Push the fix, whether or not anything else of the pull request waits.
 */
export const pushWaits = (task: Parameters<typeof sinceOutsidePullRequest>[0]): boolean =>
  prOpen(task) && sinceOutsidePullRequest(task).length > 0

/**
 * Something waits on the person in an open shipped task: a thread or check of its pull request, a fix to push,
 * or the pull request another part of its large change waits for.
 */
export const openWaits = (
  task: Parameters<typeof sinceOutsidePullRequest>[0] & Pick<TaskSummary, "holdsPart">,
): boolean => prWaits(task) || pushWaits(task) || task.holdsPart === true

/** A shipped task whose change is not in its base branch yet: its pull request is open, or it has not landed. */
export const unlanded = (task: Pick<TaskSummary, "stage" | "pullRequest" | "landing">): boolean =>
  prOpen(task) || landingOf(task) !== null

/**
 * A shipped task that stays in the open list: only one that still needs the person (a thread or a
 * failing check on its pull request, a fix to push). An approved task nobody has to
 * act on stands with the finished ones from the click on, its pull request open or not: nothing
 * runs (Max, 10 November 2026).
 */
export const staysOpen = (task: Parameters<typeof openWaits>[0]): boolean => openWaits(task)
