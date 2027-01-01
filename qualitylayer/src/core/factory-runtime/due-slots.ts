// What the times of an automation's schedules come to after sleep or downtime: whether it starts now.

import { nextOccurrence, occurrences, parseCron } from "./cron.ts"
import { MINUTE_MS } from "./zone-clock.ts"

export type DueSlots = {
  shouldFire: boolean
  dueSlotUtcMs: number | null
  coalescedCount: number
  expiredSkipped: number
  clockRollback: boolean
  nextRunAt: number | null
}

function noFire(nextRunAt: number | null, overrides: Partial<DueSlots> = {}): DueSlots {
  return {
    shouldFire: false,
    dueSlotUtcMs: null,
    coalescedCount: 0,
    expiredSkipped: 0,
    clockRollback: false,
    nextRunAt,
    ...overrides,
  }
}

/** The schedules of one automation, in the time zone they are written in. */
export type Schedules = { crons: readonly string[]; timezone: string }

/** However long the computer slept: no slot older than this is looked at. */
const OLDEST_MS = 7 * 24 * 60 * MINUTE_MS

/** Every slot of any schedule since then, oldest first; two that fall together are one. */
function slotsSince({ crons, timezone }: Schedules, last: number, nowMs: number): number[] {
  const since = Math.max(last, nowMs - OLDEST_MS)
  const found = new Set<number>()
  for (const expr of crons) {
    const cron = parseCron(expr)
    if (!cron) continue
    for (const slot of occurrences(cron, timezone, since)) {
      if (slot > nowMs) break
      found.add(slot)
    }
  }
  return [...found].sort((a, b) => a - b)
}

/** The next time any of them is due; null when none ever is. */
export function nextSlot({ crons, timezone }: Schedules, after: number): number | null {
  const next = crons.flatMap((expr) => nextOccurrence(expr, timezone, after) ?? [])
  return next.length > 0 ? Math.min(...next) : null
}

function filterFreshSlots(
  matchedSlots: readonly number[],
  nowMs: number,
  maxLatenessSeconds?: number,
): { freshSlots: number[]; expiredSkipped: number } {
  const maxLateMs =
    maxLatenessSeconds !== undefined && maxLatenessSeconds > 0 ? maxLatenessSeconds * 1000 : null
  const freshSlots: number[] = []
  let expiredSkipped = 0
  for (const slot of matchedSlots) {
    if (maxLateMs !== null && nowMs - slot > maxLateMs) expiredSkipped++
    else freshSlots.push(slot)
  }
  return { freshSlots, expiredSkipped }
}

type FiredSlots = Pick<
  DueSlots,
  "shouldFire" | "dueSlotUtcMs" | "coalescedCount" | "expiredSkipped"
>

/** Missed slots are skipped: only one due in this very minute fires, the others count as expired. */
function currentSlotOnly(freshSlots: readonly number[], nowMs: number): FiredSlots {
  const latestSlot = freshSlots.at(-1) ?? null
  const isCurrentMinute = latestSlot !== null && nowMs - latestSlot < MINUTE_MS
  return {
    shouldFire: isCurrentMinute,
    dueSlotUtcMs: isCurrentMinute ? latestSlot : null,
    coalescedCount: 0,
    expiredSkipped: isCurrentMinute ? freshSlots.length - 1 : freshSlots.length,
  }
}

/** Missed slots fire once, together with the latest. */
function oneCatchUp(freshSlots: readonly number[]): FiredSlots {
  return {
    shouldFire: true,
    dueSlotUtcMs: freshSlots.at(-1) ?? null,
    coalescedCount: Math.max(0, freshSlots.length - 1),
    expiredSkipped: 0,
  }
}

/**
 * What is due since the last look, across sleep and downtime:
 * - A clock that went back starts nothing a second time.
 * - Slots older than `maxLatenessSeconds` are dropped.
 * - Of several missed ones at most one starts when `missed === "coalesce"`.
 */
export function dueSlots(input: {
  schedules: Schedules
  lastWatermarkUtcMs: number
  nowMs: number
  missed: "coalesce" | "skip"
  maxLatenessSeconds?: number
}): DueSlots {
  const { schedules, lastWatermarkUtcMs, nowMs } = input
  if (nowMs < lastWatermarkUtcMs)
    return noFire(nextSlot(schedules, lastWatermarkUtcMs), { clockRollback: true })
  const nextRunAt = nextSlot(schedules, nowMs)
  const { freshSlots, expiredSkipped } = filterFreshSlots(
    slotsSince(schedules, lastWatermarkUtcMs, nowMs),
    nowMs,
    input.maxLatenessSeconds,
  )
  if (freshSlots.length === 0) return noFire(nextRunAt, { expiredSkipped })

  const fired =
    input.missed === "skip" ? currentSlotOnly(freshSlots, nowMs) : oneCatchUp(freshSlots)
  return {
    ...fired,
    expiredSkipped: expiredSkipped + fired.expiredSkipped,
    clockRollback: false,
    nextRunAt,
  }
}
