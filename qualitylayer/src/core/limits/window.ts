// The shapes plan limits are reported in, and the arithmetic on one window: its name, how much is
// left and where an even pace stands. Pure; every reader (usage command, session record, account
// call) returns these.

import { AGENT_NAMES, type NativeAgent } from "../agents/ids.ts"

/** Where a reading came from. */
export type LimitSource = "usage-command" | "session-record" | "app-server"

/** One window of a plan, as an agent reported it. Times are epoch milliseconds. */
export type ReportedWindow = {
  minutes: number
  usedPercent: number
  /** When the window resets; null when the agent did not say. */
  resetsAt: number | null
  /** The agent's own name for it, when it has one; else it is named from its length. */
  label?: string
}

/** A reported window with the figures the App shows next to it. */
export type LimitWindow = {
  minutes: number
  /** "5 hours", "This week", or the length in minutes (`windowLabel`). */
  label: string
  /** Null once the window has reset and no newer reading says how much of the new one is used. */
  usedPercent: number | null
  resetsAt: number | null
  /** How much of the window has passed: the used share an even pace would have reached. */
  pacePercent: number | null
  /** The agent said this window ran out and it has not reset yet: nothing is left, the share is not known. */
  reached: boolean
}

/**
 * Why an agent shows no windows. `unreported`: it has no limits to report. `no-plan`: it is signed in
 * with something that has no plan to limit, an API key. `failed`: its answer could not be read this
 * time. `not-read`: nothing has been read on this computer yet. `not-installed`: its command is not on
 * this computer, so there is nothing to read and nothing to say about it.
 */
export const LIMIT_CAUSES = [
  "unreported",
  "no-plan",
  "failed",
  "not-read",
  "not-installed",
] as const
export type LimitCause = (typeof LIMIT_CAUSES)[number]

export const notInstalled = (agent: NativeAgent): { reason: string; cause: LimitCause } => ({
  reason: `${AGENT_NAMES[agent]} is not installed`,
  cause: "not-installed",
})

/** Whether a stored word is a cause this version knows. */
export const isLimitCause = (value: unknown): value is LimitCause =>
  (LIMIT_CAUSES as readonly unknown[]).includes(value)

export type AgentLimits = {
  agent: NativeAgent
  name: string
  state: "reported" | "unavailable"
  /** Why nothing is reported; null while the agent reports. */
  cause: LimitCause | null
  source: LimitSource | null
  /** When the numbers were read (epoch milliseconds). */
  at: number | null
  plan: string | null
  windows: LimitWindow[]
  /** Why nothing is reported, or what a partial answer lacks. */
  reason: string | null
  /** The plan's paid credits, when the account has some: work past a used-up window is billed to them. */
  credits?: { balance: string | null }
}

const HOUR = 60
const DAY = 24 * HOUR
export const WEEK_MINUTES = 7 * DAY

const counted = (count: number, unit: string): string => `${count} ${unit}${count === 1 ? "" : "s"}`

/**
 * A window's name from its length, the one source of every name the App shows: "5 hours", "This
 * week". The plan's own position (first or second) names nothing.
 */
export function windowLabel(minutes: number): string {
  if (minutes === WEEK_MINUTES) return "This week"
  if (minutes % DAY === 0) return counted(minutes / DAY, "day")
  if (minutes % HOUR === 0) return counted(minutes / HOUR, "hour")
  return `${minutes} min`
}

/** The share of a window that has passed at `now`, 0 to 100; null when its reset time is unknown. */
export function pacePercent(window: ReportedWindow, now: number): number | null {
  if (window.resetsAt === null) return null
  const length = window.minutes * 60_000
  const passed = now - (window.resetsAt - length)
  return Math.min(100, Math.max(0, Math.round((passed / length) * 100)))
}

/** A reading's window as it stands at `now`: one whose reset time has passed no longer says how much is used. */
export function shownWindow(window: ReportedWindow, now: number): LimitWindow {
  const reset = window.resetsAt !== null && window.resetsAt <= now
  return {
    minutes: window.minutes,
    label: window.label ?? windowLabel(window.minutes),
    usedPercent: reset ? null : window.usedPercent,
    resetsAt: window.resetsAt,
    pacePercent: reset ? null : pacePercent(window, now),
    reached: false,
  }
}

/** A window an agent said it ran out of, as long as its reset has not come. */
export function reachedWindow(minutes: number, resetsAt: number): LimitWindow {
  return {
    minutes,
    label: windowLabel(minutes),
    usedPercent: null,
    resetsAt,
    pacePercent: null,
    reached: true,
  }
}

/** The percent left in the window with the least left (none in a window that ran out); null when no window says. */
export function tightestLeft(windows: readonly LimitWindow[]): number | null {
  let left: number | null = null
  for (const window of windows) {
    if (window.usedPercent === null && !window.reached) continue
    const now = window.reached ? 0 : Math.max(0, 100 - (window.usedPercent ?? 0))
    if (left === null || now < left) left = now
  }
  return left
}

/** A used share as the input gave it: a finite number from 0 to 100, else nothing. */
export function usedShare(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.min(100, value)
    : null
}

/** An epoch time in seconds as milliseconds; null for anything else. */
export function secondsToMs(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.round(value * 1000)
    : null
}
