// What the usage-billing story tells right now: the moment its task was last drawn at, and whether its Plan has the
// cap on the extra. The person asks for that cap once; the page, the six results, the built screens and every record
// after them say the same. A task opened past the approval has it.

import type { Moment } from "./moments.ts"

const told: { moment: Moment; cap: boolean } = { moment: "verify-checking", cap: true }

/** The moments before the person could ask for the cap. */
const BEFORE_CAP: ReadonlySet<Moment> = new Set(["plan-findings", "plan-approve"])

export const toldMoment = (): Moment => told.moment
export const hasCap = (): boolean => told.cap
export const setCap = (on: boolean): void => {
  told.cap = on
}

/** Draws a task that tells another story, and leaves this one where it is. */
export function aside<T>(draw: () => T): T {
  const kept = { ...told }
  try {
    return draw()
  } finally {
    Object.assign(told, kept)
  }
}

/** The story is told from this moment on; `cap` says what a visitor's own Plan had when they approved it. */
export function tellFrom(moment: Moment, cap = !BEFORE_CAP.has(moment)): void {
  told.moment = moment
  told.cap = cap
}
