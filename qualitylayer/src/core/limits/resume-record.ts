// Stored resume-after-reset records, timer contract, and settled-sequence calculation.

import type { Ctx } from "../../ctx.ts"
import type { NativeAgent } from "../agents/ids.ts"
import type { RunRecord } from "../run/contracts.ts"
import { informationalRunEvent } from "../run/quiet-events.ts"
import { runDir } from "../run/registry.ts"

/** The resume goes this long after the window resets, so the first request meets a window that is open. */
export const RESUME_AFTER_RESET_MS = 60_000
/** A run is looked at once its events have been quiet this long; a stopped agent writes none. */
export const QUIET_MS = 20_000
/** A reset that passed longer ago than this is left alone: the person has moved on. */
export const LATE_MS = 6 * 60 * 60_000
/** What the agent is told. */
export const CONTINUE_MESSAGE = "Your plan limit has reset. Continue where you stopped."
/** The longest a single timer waits; the plan windows are shorter. */
const MAX_TIMER_MS = 2 ** 31 - 1

export type ResumeEntry = {
  version: 1
  run: string
  generation: number
  task: string | null
  agent: NativeAgent
  /** The window that ran out ("5 hours", "This week"), when the record says. */
  window: string | null
  /** The record row of the stop: the same row is never planned twice. */
  stopKey: string
  /** When the plan resets; null when the agent did not say. */
  resetsAt: number | null
  /** When the agent is told to go on; null while it is only held (nothing will be sent). */
  resumeAt: number | null
  /** When the stop happened, when the record says. */
  stoppedAt?: number | null
  /** The run's last settled event when the stop was seen: nothing may have happened since. */
  sequence: number
  /** `held`: stopped on the limit, with no resume planned (off in Settings, or no reset time). */
  state: "scheduled" | "held" | "sent" | "cancelled" | "skipped"
  /** Why it was not sent, in words for the person. */
  reason?: string
  settledAt?: number
}

export type Timers = {
  set(ms: number, action: () => void): unknown
  clear(handle: unknown): void
}

export const realTimers: Timers = {
  set: (ms, action) => {
    const handle = setTimeout(action, Math.min(ms, MAX_TIMER_MS))
    handle.unref()
    return handle
  },
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

export type ResumeDeps = {
  readRun(id: string): RunRecord | null
  listRuns(): RunRecord[]
  /** The agent's session record of the run; null when it is not there. */
  transcript(run: RunRecord): string | null
  /** Put the message into the run's session as the App's own messages are put. */
  send(run: RunRecord, message: string): Promise<void>
  /** Whether the person's setting allows it, read when it matters. */
  enabled(): Promise<boolean>
  timers?: Timers
  /** Tell whoever shows runs that a plan or its outcome changed. */
  changed?(): void
}

/** The run's last event, ignoring what a quiet session adds by itself: what the person or the agent did last. */
export function settledSequence(run: RunRecord): number {
  const rows = (run.runEvents ?? []).filter((row) => row.generation === run.generation)
  const last = rows.findLast((row, at) => !informationalRunEvent(row, rows.slice(0, at)))
  return last?.sequence ?? 0
}

export const resumeEntryPath = (ctx: Ctx, run: string) =>
  `${runDir(ctx.home, run)}/limit-resume.json`

const ENTRY_TEXT = ["run", "stopKey", "agent", "state"] as const
const ENTRY_NUMBERS = ["generation", "sequence"] as const
const ENTRY_TIMES = ["resetsAt", "resumeAt"] as const

/** Every field of the right kind; a scheduled resume names when it goes. */
function wholeEntry(value: Record<string, unknown>): boolean {
  const typed =
    ENTRY_TEXT.every((key) => typeof value[key] === "string") &&
    ENTRY_NUMBERS.every((key) => typeof value[key] === "number")
  const times = ENTRY_TIMES.every((key) => typeof value[key] === "number" || value[key] === null)
  return typed && times && (value.state !== "scheduled" || typeof value.resumeAt === "number")
}

export function parseResumeEntry(text: string): ResumeEntry | null {
  let value: Record<string, unknown> | null
  try {
    value = JSON.parse(text) as Record<string, unknown> | null
  } catch {
    return null
  }
  return value?.version === 1 && wholeEntry(value) ? (value as ResumeEntry) : null
}
