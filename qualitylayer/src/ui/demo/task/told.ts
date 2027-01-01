// What the payments story tells right now: the moment its task was last drawn at, and whether its Plan limits how
// long an order waits for the bank. The person asks for that limit once; the page, the seven results, the code and
// every record after them say the same. A task opened past the approval has it.

import type { Moment } from "./moments.ts"

const told: { moment: Moment; waitLimit: boolean } = { moment: "verify-checking", waitLimit: true }

/** The moments before the person could ask for the wait limit. */
const BEFORE_WAIT_LIMIT: ReadonlySet<Moment> = new Set(["plan-findings", "plan-approve"])

export const toldMoment = (): Moment => told.moment
export const hasWaitLimit = (): boolean => told.waitLimit
export const setWaitLimit = (on: boolean): void => {
  told.waitLimit = on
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

/** The story is told from this moment on; `waitLimit` says what a visitor's own Plan had when they approved it. */
export function tellFrom(moment: Moment, waitLimit = !BEFORE_WAIT_LIMIT.has(moment)): void {
  told.moment = moment
  told.waitLimit = waitLimit
}
