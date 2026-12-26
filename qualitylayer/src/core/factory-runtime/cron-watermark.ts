// What a persisted UTC watermark says after sleep or downtime: whether an automation fires now.

import {
  MINUTE_MS,
  matchesCronMinute,
  nextUtcOccurrence,
  type ParsedUtcCron,
  parseUtcCron,
} from "./utc-cron.ts"

export type WatermarkResult = {
  shouldFire: boolean
  dueSlotUtcMs: number | null
  coalescedCount: number
  expiredSkipped: number
  clockRollback: boolean
  nextRunAt: number | null
}

function noFire(
  nextRunAt: number | null,
  overrides: Partial<WatermarkResult> = {},
): WatermarkResult {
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

function scanCronSlots(cron: ParsedUtcCron, lastWatermarkUtcMs: number, nowMs: number): number[] {
  // Cap scan window to 7 days of missed minutes so long sleeps stay O(10k) fast.
  const scanStart = Math.max(lastWatermarkUtcMs, nowMs - 7 * 24 * 60 * MINUTE_MS)
  const firstMinute = Math.floor(scanStart / MINUTE_MS) * MINUTE_MS + MINUTE_MS
  const endMinute = Math.floor(nowMs / MINUTE_MS) * MINUTE_MS
  const matched: number[] = []
  for (let t = firstMinute; t <= endMinute; t += MINUTE_MS) {
    if (matchesCronMinute(cron, new Date(t))) matched.push(t)
  }
  return matched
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
  WatermarkResult,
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
 * Evaluate persisted UTC watermark across sleep/downtime:
 * - Ignores backwards clock rollbacks (`nowMs < watermarkUtcMs`) without duplicate fire.
 * - Drops slots older than `maxLatenessSeconds`.
 * - Coalesces missed valid slots to at most 1 catch-up when `missed === "coalesce"`.
 */
export function evaluateUtcWatermark(input: {
  cronExpr: string
  lastWatermarkUtcMs: number
  nowMs: number
  missed: "coalesce" | "skip"
  maxLatenessSeconds?: number
}): WatermarkResult {
  if (input.nowMs < input.lastWatermarkUtcMs) {
    return noFire(nextUtcOccurrence(input.cronExpr, input.lastWatermarkUtcMs), {
      clockRollback: true,
    })
  }
  const cron = parseUtcCron(input.cronExpr)
  if (!cron) return noFire(null)
  const matchedSlots = scanCronSlots(cron, input.lastWatermarkUtcMs, input.nowMs)
  const nextRunAt = nextUtcOccurrence(input.cronExpr, input.nowMs)
  if (matchedSlots.length === 0) return noFire(nextRunAt)

  const { freshSlots, expiredSkipped } = filterFreshSlots(
    matchedSlots,
    input.nowMs,
    input.maxLatenessSeconds,
  )
  if (freshSlots.length === 0) return noFire(nextRunAt, { expiredSkipped })

  const fired =
    input.missed === "skip" ? currentSlotOnly(freshSlots, input.nowMs) : oneCatchUp(freshSlots)
  return {
    ...fired,
    expiredSkipped: expiredSkipped + fired.expiredSkipped,
    clockRollback: false,
    nextRunAt,
  }
}
