// Pages that were read and wait for the person's choice. What is opened is what was shown: the link
// is not asked a second time. A few, for a few minutes, in memory only.

import { randomUUID } from "node:crypto"
import type { Ctx } from "../ctx.ts"

const KEPT = 3
const MINUTES = 15
const readings = new Map<string, { html: string; until: number }>()

export function keepReading(ctx: Ctx, html: string): string {
  const now = ctx.clock.now()
  for (const [ticket, { until }] of readings) if (until <= now) readings.delete(ticket)
  while (readings.size >= KEPT) readings.delete(readings.keys().next().value as string)
  const ticket = randomUUID()
  readings.set(ticket, { html, until: now + MINUTES * 60_000 })
  return ticket
}

export function readingOf(ctx: Ctx, ticket: string): string | null {
  const reading = readings.get(ticket)
  return reading !== undefined && reading.until > ctx.clock.now() ? reading.html : null
}
