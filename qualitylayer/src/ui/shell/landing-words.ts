// The words an approved change gets: the line in the header, on Home and in the sidebar, and its pull
// request's chip.

import { endedWord } from "../../core/interaction-shell/shell-standstill.ts"
import type { LandingState } from "../../core/ship/landing.ts"
import { numberedName } from "../../core/ship/pr-address.ts"
import { stillFollowed } from "../../core/ship/pr-gate-words.ts"
import { currentRequest } from "../../core/ship/pr-merge-order.ts"
import {
  lifeWords,
  outcomeWords,
  type PullRequestLife,
  waitingWords,
} from "../../core/ship/pr-words.ts"
import { factoryApproved } from "../../core/ship/publish-choices.ts"
import type { TaskSummary } from "../api.ts"
import { hasUnsettledFinalApproval, landingOf, prOpen, withoutThem } from "./landing-state.ts"

/**
 * The chip of the pull request an approval chose: "Opening pull request" from the click until
 * GitHub has given it a number, then "Pull request #248"; null for a task with no pull request.
 */
export function pullRequestChip(task: Pick<TaskSummary, "stage" | "pullRequest">): string | null {
  if (task.stage !== "shipped" || task.pullRequest === undefined) return null
  const { number, url } = currentRequest(task.pullRequest)
  if (url === "" && number === null) return "Opening pull request"
  return numberedName(number)
}

/** What an approved change without a merge still lacks: a commit, a push, the merge, or any change at all. */
export function standingWords(landing: LandingState) {
  if (landing.uncommitted?.gone === true) return "its files are gone" as const
  if (landing.uncommitted !== undefined) return "not committed yet" as const
  if (landing.unchanged === true) return "nothing to merge" as const
  if (landing.pushTo !== undefined) return "not pushed yet" as const
  return "not merged yet" as const
}

/** Where a landed change went. Built on the base itself, nothing was merged: it was committed there. */
export const landedWords = ({ how, branch, base }: LandingState): string =>
  `${how !== "person" && branch !== null && branch === base ? "Committed to" : "Merged into"} ${base ?? "the base branch"}`

type Landing = Parameters<typeof landingOf>[0] & Pick<TaskSummary, "gate" | "pullRequest">

/** Nobody approved a change that went without the person: it is finished. */
export const approvedWord = (task: Pick<TaskSummary, "gate">): "Approved" | "Finished" =>
  withoutThem(task) ? "Finished" : "Approved"

/** "Approved · not merged yet"; null once landed. */
export function landingLine(task: Landing): string | null {
  const landing = landingOf(task)
  return landing === null ? null : `${approvedWord(task)} · ${standingWords(landing)}`
}

/** What was made after the approval, for the ⋯ menu; null when nothing was. */
export function sinceWords(task: Landing): string | null {
  const landing = landingOf(task)
  if (landing === null || prOpen(task)) return null
  if (landing.rewritten === true) return "rewritten"
  const n = landing.since.length + (landing.uncommitted?.changed?.length ?? 0)
  return n > 0 ? String(n) : null
}

/** What stands in the header after the approval: one line, and what a hover adds to it. */
export type LandingHeader = { line: string; hint?: string; href?: string }

const HEADER_STANDING: Record<ReturnType<typeof standingWords>, string> = {
  "its files are gone": "Its files are gone.",
  "not committed yet": "Ready for a pull request.",
  "nothing to merge": "Nothing to merge.",
  "not pushed yet": "Not pushed yet.",
  "not merged yet": "Not merged yet.",
}

function standingHint({
  uncommitted,
  pushTo,
  approvedHead,
  base,
}: LandingState): Pick<LandingHeader, "hint"> {
  if (uncommitted?.gone === true)
    return { hint: "This checkout no longer changes them, and no commit holds them." }
  if (uncommitted !== undefined) return { hint: "A commit of your own counts too." }
  if (pushTo !== undefined && approvedHead !== null)
    return { hint: `Ends when ${pushTo} contains ${approvedHead.slice(0, 7)}.` }
  // Git here is read, never fetched: a merge made on the web shows once the base is pulled.
  return base === null ? {} : { hint: `Merged on the web? Pull ${base} first.` }
}

function pullRequestHeader(task: Pick<TaskSummary, "stage" | "pullRequest">): LandingHeader | null {
  const life = currentRequest(task.pullRequest)
  const line = pullRequestLine(task)
  if (life === undefined || line === null) return null
  const link = life.url === "" ? {} : { href: life.url }
  return { ...(headerOf(life) ?? { line: named(line, life) }), ...link }
}

const named = (line: string, { number }: PullRequestLife) =>
  line.replace(/^Pull request( · open(?= · ))?/, numberedName(number))

/** A request that is over, on hold or still opening; null for one whose line says where it stands. */
function headerOf(life: PullRequestLife): LandingHeader | null {
  const name = numberedName(life.number)
  if (life.state === "closed") return { line: `${name} was closed without a merge` }
  if (life.state === "merged") {
    if (stillFollowed(life)) return null
    const outcome = outcomeWords(life)
    const line = `Merged into ${life.base || "its base"}`
    return outcome === null ? { line } : { line, hint: outcome }
  }
  if (life.hold) return { line: `${name} · on hold`, hint: life.hold.reason }
  return life.url === "" ? { line: "Opening the pull request" } : null
}

function landedHeader(landing: LandingState): LandingHeader | null {
  if (landing.how === "legacy") return null
  return { line: landing.how === "person" ? "Marked as merged" : landedWords(landing) }
}

function standingHeader(landing: LandingState, word: string): LandingHeader {
  return {
    line: `${word}. ${HEADER_STANDING[standingWords(landing)]}`,
    ...standingHint(landing),
  }
}

/** Saved, and QualityLayer has not applied it yet. */
function savedApprovalHeader(
  task: Pick<TaskSummary, "stage" | "gate" | "pullRequest"> & Parameters<typeof factoryApproved>[0],
): LandingHeader | null {
  if (!hasUnsettledFinalApproval(task) && !factoryApproved(task)) return null
  const next = task.pullRequest === undefined ? " Ready for a pull request." : ""
  return { line: `${approvedWord(task)}.${next}` }
}

/**
 * The one line in the header once the change is approved, where Approve was: what the change still
 * lacks, or where it went. Null before the approval, for a review (it ships
 * nothing of its own) and for a task from before QualityLayer followed changes to their base.
 */
export function landingHeader(
  task: Pick<TaskSummary, "stage" | "gate" | "archived" | "pullRequest" | "landing" | "factory"> &
    Parameters<typeof factoryApproved>[0],
): LandingHeader | null {
  if (task.archived || (task.factory?.kind === "review" && task.pullRequest === undefined))
    return null
  const { landing } = task
  const pullRequest = pullRequestHeader(task)
  if (pullRequest !== null) return pullRequest
  if (landing?.state === "landed") return landedHeader(landing)
  const live = landingOf(task)
  return live === null ? savedApprovalHeader(task) : standingHeader(live, approvedWord(task))
}

/**
 * A shipped task that went out as a pull request reads Shipped. One approved without a pull request
 * reads Approved: QualityLayer's part ended at the approval, and the person's own route takes it on.
 * A review factory ships nothing: its task reads Reviewed.
 */
export function shippedWord(
  task: Pick<TaskSummary, "pullRequest" | "closing"> & {
    factory?: { kind?: string; background?: true }
    shipped?: { pr: unknown; choice: string | null } | null
    review?: { pr?: unknown } | null
  },
): "Shipped" | "Approved" | "Reviewed" | "Done" {
  const ended = endedWord(task.factory)
  if (ended !== null) return ended
  // The closing record's words: "approved" (or "approved, pushed by you") when no pull request was opened.
  const how = task.closing?.how
  const signs = [
    task.pullRequest !== undefined,
    task.shipped?.pr != null,
    task.review?.pr != null,
    task.shipped?.choice === "pull-request",
    how?.startsWith("approved") === false,
  ]
  return signs.some(Boolean) ? "Shipped" : "Approved"
}

/**
 * What a shipped task says of its pull request: what waits on the person, else its state and its
 * checks, else that it was merged or closed; null for a task with no pull request.
 */
export function pullRequestLine(task: Pick<TaskSummary, "stage" | "pullRequest">): string | null {
  if (task.stage !== "shipped" || task.pullRequest === undefined) return null
  const request = currentRequest(task.pullRequest)
  return waitingWords(request) ?? lifeWords(request)
}

/**
 * The line of an open shipped task: its pull request with what waits on the person there, else that it is
 * approved and not merged yet.
 */
export function openLine(task: Landing): string | null {
  return pullRequestLine(task) ?? landingLine(task)
}

/** What Home asks of the person for an open shipped task. */
export function openMove(task: Landing): string {
  return task.pullRequest !== undefined ? "Open the pull request" : "Open the task"
}
