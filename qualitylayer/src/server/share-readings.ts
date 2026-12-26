// Pages that were read and wait for the person's choice. What is opened is what was shown: the link
// is not asked a second time. A few, for a few minutes, in memory only.

import { randomUUID } from "node:crypto"
import type { OpenedShare } from "../core/share/types.ts"
import type { Ctx, Result } from "../ctx.ts"

const KEPT = 3
const MINUTES = 15
/** `opened`: what each choice made of it, so a second click finds the first one's result. */
type Reading = { html: string; until: number; opened: Map<string, Promise<Result<OpenedShare>>> }
const readings = new Map<string, Reading>()

export function keepReading(ctx: Ctx, html: string): string {
  const now = ctx.clock.now()
  for (const [ticket, { until }] of readings) if (until <= now) readings.delete(ticket)
  while (readings.size >= KEPT) readings.delete(readings.keys().next().value as string)
  const ticket = randomUUID()
  readings.set(ticket, { html, until: now + MINUTES * 60_000, opened: new Map() })
  return ticket
}

export function readingOf(ctx: Ctx, ticket: string): string | null {
  const reading = readings.get(ticket)
  return reading !== undefined && reading.until > ctx.clock.now() ? reading.html : null
}

/** Opens a page once for each choice. One that did not work can be tried again. */
export async function openedOnce(
  ticket: string,
  choice: unknown,
  open: () => Promise<Result<OpenedShare>>,
): Promise<Result<OpenedShare>> {
  const opened = readings.get(ticket)?.opened
  const key = JSON.stringify(choice)
  const before = opened?.get(key)
  if (before) return before
  const now = open()
  opened?.set(key, now)
  try {
    const result = await now
    if (!result.ok) opened?.delete(key)
    return result
  } catch (cause) {
    opened?.delete(key)
    throw cause
  }
}
