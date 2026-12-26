// The licence of the demo's Setup: what it starts with, and what a key or a trial makes of it.

import type { Licence, SetupState } from "../api.ts"
import { demoKeyRefusal, demoLicenceNamed, TRIAL_DAYS } from "./licence.ts"
import type { SetupMoment } from "./setup-moments.ts"

const OFFLINE = "Your licence could not be checked. Check your connection, then try again."

/** A whole licence reading, as Setup's state holds it. */
const setupLicence = (licence: Licence): SetupState["licence"] => ({
  tier: null,
  email: "",
  expires: null,
  daysLeft: null,
  portal: "",
  buy: "",
  ...licence,
  state: (licence.state ?? "missing") as SetupState["licence"]["state"],
})

export const NEW_TRIAL: Licence = {
  state: "active",
  tier: "trial",
  email: "",
  daysLeft: TRIAL_DAYS,
}

function startingLicence(found: boolean, moment: SetupMoment | undefined): Licence {
  if (moment === "no-licence") return demoLicenceNamed("missing")
  if (moment === "trial-ended") return demoLicenceNamed("trial-ended")
  if (moment === "offline") return { state: "validation_required" }
  return found ? demoLicenceNamed("bought") : NEW_TRIAL
}

/** The licence Setup opens with. */
export const openingLicence = (found: boolean, moment: SetupMoment | undefined) =>
  setupLicence(startingLicence(found, moment))

/** What Setup answers when it asks for a licence without a key; "stays" keeps the row as it is. */
function answerWithoutKey(moment: SetupMoment | undefined, firstAsk: boolean): "stays" | "trial" {
  if (moment === "trial-ended") return "stays"
  // The page asks once as it opens; the demo keeps these two on screen until the person asks.
  if (moment === "no-licence" && firstAsk) return "stays"
  if (moment === "offline" && firstAsk) throw new Error(OFFLINE)
  return "trial"
}

/** Setup's licence request: a key buys, no key starts a trial, and `state` holds the answer. */
export function licenceRequest(state: SetupState, moment: SetupMoment | undefined) {
  let asked = 0
  return async (key: string) => {
    const refusal = demoKeyRefusal(key)
    if (refusal !== null) throw new Error(refusal)
    asked += 1
    if (key !== "") {
      state.licence = setupLicence(demoLicenceNamed("bought"))
      return
    }
    if (answerWithoutKey(moment, asked === 1) === "stays") return
    if (state.licence.state !== "active") state.licence = setupLicence(NEW_TRIAL)
  }
}
