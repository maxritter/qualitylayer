// What a detailed task row says beside its status: when the task last changed, its branch, its pull
// request with the state of its checks, and the agent that works on it. Pure: the row draws these,
// the logic suites test them.

import { agentIdOf } from "../../core/interaction-shell/status.ts"
import { currentRequest } from "../../core/ship/pr-merge-order.ts"
import type { TaskSummary } from "../api.ts"

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/**
 * When the task last changed in a way the person cares about: it began, it started waiting on them, a
 * gate opened or was decided, its agent's state turned (a turn finished), its pull request began to
 * wait on them, or it shipped. The agent's heartbeat and live signs move all the time and count for
 * nothing here.
 */
export function lastChange(task: TaskSummary): number {
  const shipped = task.closing?.shipped ? Date.parse(task.closing.shipped) : Number.NaN
  return Math.max(
    task.created,
    task.archivedAt ?? 0,
    task.waitingSince ?? 0,
    task.gate?.opened ?? 0,
    task.gate?.decided ?? 0,
    task.session?.since ?? 0,
    task.pullRequest?.waiting.since ?? 0,
    Number.isNaN(shipped) ? 0 : shipped,
  )
}

/** What its pull request stands at: its state and how many checks run, passed and failed. */
function pullKey(pr: TaskSummary["pullRequest"]): string {
  if (pr === undefined) return ""
  const count = (result: string) => pr.checks.filter((check) => check.result === result).length
  return `${pr.state}:${count("running")}/${count("passed")}/${count("failed")}`
}

/**
 * What the person would notice changing in a task: the step, a gate, the wait, how its agent stands, its
 * pull request and its checks, shipping. Two readings with the same key are the same to the person, so
 * a task is unread when its key is not the one they last saw.
 */
export const changeKey = (task: TaskSummary): string =>
  [
    task.stage,
    task.action ?? "",
    task.archived ? "archived" : "",
    task.gate?.id ?? task.gate?.opened ?? "",
    task.gate?.decision ?? "",
    task.waitingSince ?? "",
    task.session?.state ?? "",
    task.session?.since ?? "",
    // A Chat whose turn ended is yours to read: each turn end is a change.
    (task.type === "chat" || task.type === "review") && task.live?.signals?.end?.kind === "turn-end"
      ? task.live.signals.end.at
      : "",
    task.closing?.shipped ?? "",
    pullKey(currentRequest(task.pullRequest)),
  ].join("|")

/** "now", "4 min", "3 h", "2 d": how long ago, in the row's few characters. */
export function ageWords(at: number, now: number): string {
  // An unknown time (a Plan without `created`) says nothing.
  if (at <= 0) return ""
  const ago = Math.max(0, now - at)
  if (ago < MINUTE) return "now"
  if (ago < HOUR) return `${Math.floor(ago / MINUTE)} min`
  if (ago < DAY) return `${Math.floor(ago / HOUR)} h`
  return `${Math.floor(ago / DAY)} d`
}

/** Where the checks of a pull request stand, or how it ended. */
export type PrState = "pass" | "fail" | "run" | "merged" | "closed" | "open"

const STATE_WORDS: Record<PrState, string> = {
  pass: "checks passed",
  fail: "a check failed",
  run: "checks running",
  merged: "merged",
  closed: "closed",
  open: "open",
}

export type PrFacts = { number: number; state: PrState; title: string }

function stateOf(pr: NonNullable<TaskSummary["pullRequest"]>): PrState {
  if (pr.state !== "open") return pr.state
  if (pr.checks.some((check) => check.result === "failed")) return "fail"
  if (pr.checks.some((check) => check.result === "running")) return "run"
  return pr.checks.length > 0 ? "pass" : "open"
}

/** The pull request a row names; none while it has no number to show. */
export function prFacts(task: Pick<TaskSummary, "pullRequest">): PrFacts | null {
  const pr = currentRequest(task.pullRequest)
  if (pr === undefined || pr.number === null) return null
  const state = stateOf(pr)
  return { number: pr.number, state, title: `Pull request #${pr.number} · ${STATE_WORDS[state]}` }
}

/** The branch the work is on: the pull request's own, else the one the build started from. */
export const branchOf = (task: Pick<TaskSummary, "branch" | "pullRequest">): string | null =>
  task.pullRequest?.branch || task.branch || null

export type RowFacts = {
  age: string
  branch: string | null
  pr: PrFacts | null
  agent: string | null
}

export const rowFacts = (task: TaskSummary, now: number): RowFacts => ({
  age: ageWords(lastChange(task), now),
  branch: branchOf(task),
  pr: prFacts(task),
  agent: agentIdOf(task),
})

/** Whether the third line has anything to say. */
export const hasMeta = (facts: RowFacts): boolean =>
  facts.branch !== null || facts.pr !== null || facts.agent !== null
