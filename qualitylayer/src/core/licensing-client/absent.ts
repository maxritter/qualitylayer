// `#licence` in a copy built from the readable source. It has no licence part, so it refuses to run
// work, always: there is no key here and no setting that changes the answer. Looking things up,
// settings, factories and artifacts keep working.

import { err } from "../../ctx.ts"
import type { LicenceAccess } from "./contract.ts"
import { BUY_URL, PORTAL_URL } from "./links.ts"

export const NO_LICENCE_PART =
  "This copy was built from source without the licence check and the workflow engine. The released App has both."

const refuse = async () =>
  err({
    code: "licence_required",
    message: NO_LICENCE_PART,
    url: "https://qualitylayer.dev/download",
  })

const access: LicenceAccess = {
  verify: refuse,
  activate: refuse,
  deactivate: refuse,
  status: async () => ({
    state: "missing",
    tier: null,
    email: "",
    expires: null,
    daysLeft: null,
    key: null,
    renews: null,
    portal: PORTAL_URL,
    buy: BUY_URL,
  }),
  heldIdentity: async () => ({ state: null, pending: null }),
  stampPaths: () => [],
  restoreUpdatesHint: async () => {},
  uncheckedMessage: () => NO_LICENCE_PART,
}

export const {
  verify,
  status,
  activate,
  deactivate,
  heldIdentity,
  stampPaths,
  restoreUpdatesHint,
  uncheckedMessage,
} = access
