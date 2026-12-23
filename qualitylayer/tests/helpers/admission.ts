// Licence answers for tests that are about something else. Work needs a licence, and a copy without
// the licence part always refuses, so a test that runs work says explicitly that it may.

import type { Admission, LicenceStatus } from "../../src/core/licensing-client/contract.ts"
import { type Ctx, ok } from "../../src/ctx.ts"

export const ADMITTED: Admission = { check: async () => ok(null), invalidate: () => {} }

/** The same machine, allowed to run work. */
export const admitted = (ctx: Ctx): Ctx => ({ ...ctx, admission: ADMITTED })

/** What the App's pages read of a licence in good order. */
export const LICENSED: LicenceStatus = {
  state: "active",
  tier: "solo",
  email: "",
  expires: null,
  daysLeft: null,
  portal: "",
  buy: "",
}
