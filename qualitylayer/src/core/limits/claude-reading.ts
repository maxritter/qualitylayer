// The last reading of Claude Code's limits as it is kept on disk, and when it is old enough to ask again.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import {
  CLAUDE_UNREPORTED,
  type ClaudeReport,
  holdsNoPlan,
  unanswered,
} from "./claude-usage-parse.ts"
import { isLimitCause } from "./window.ts"

type Json = Record<string, unknown>

const record = (value: unknown): Json | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : null

/** At the end of a Claude Code turn the report is asked for again once it is this old... */
export const CLAUDE_STALE_MS = 30 * 60_000

/** ...or this old when the last reading had a window this far used up. */
export const CLAUDE_STALE_BUSY_MS = 10 * 60_000

export const CLAUDE_BUSY_PERCENT = 80

/** The report as it was last read, and when: what the sidebar shows between asks. */
export type Reading = { at: number; report: ClaudeReport }

const readingFile = (ctx: Ctx) => join(ctx.home, "limits", "claude-reading.json")

export async function readStored(ctx: Ctx): Promise<Reading | null> {
  try {
    const value = record(JSON.parse(await ctx.fs.readFile(readingFile(ctx))))
    const report = record(value?.report)
    if (typeof value?.at !== "number" || report === null) return null
    if (report.cause === "no-plan" && report.reason === CLAUDE_UNREPORTED)
      Object.assign(report, unanswered())
    if (typeof report.reason === "string")
      return isLimitCause(report.cause)
        ? { at: value.at, report: { reason: report.reason, cause: report.cause } }
        : null
    if (typeof report.at !== "number" || !Array.isArray(report.windows)) return null
    return { at: value.at, report: report as unknown as ClaudeReport }
  } catch {
    return null
  }
}

export async function persist(ctx: Ctx, reading: Reading): Promise<void> {
  try {
    await ctx.fs.mkdir(join(ctx.home, "limits"))
    await ctx.fs.atomicWrite(readingFile(ctx), JSON.stringify(reading))
  } catch {
    // The reading is kept in memory all the same; a restart then asks again.
  }
}

const used = (reading: Reading): boolean =>
  "windows" in reading.report &&
  reading.report.windows.some((window) => window.usedPercent >= CLAUDE_BUSY_PERCENT)

/**
 * A reading old enough for the end of a turn to ask again: 30 minutes, 10 when a window is nearly used
 * up. A sign-in with no plan has nothing that a turn moves, so a turn never asks again.
 */
export const staleAfterTurn = (reading: Reading | null, now: number): boolean =>
  reading === null ||
  (!holdsNoPlan(reading.report) &&
    now - reading.at >= (used(reading) ? CLAUDE_STALE_BUSY_MS : CLAUDE_STALE_MS))
