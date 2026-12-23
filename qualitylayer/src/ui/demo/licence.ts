// The demonstration's licence, in memory: a licence bought once, unless `?licence=` asks for another
// state. A key with "bad" in it is refused, one with "full" meets the limit of five computers, and any
// other one activates. Checking again finds the licence the second time. Nothing leaves the page.

import type { Api, Licence } from "../api.ts"
import { ME } from "./person.ts"

const DAY = 86_400_000
/** How long a new computer may try QualityLayer. */
export const TRIAL_DAYS = 14

const FREE_OF_KEY = { key: null, email: "" }
const BOUGHT: Licence = {
  state: "active",
  tier: "solo",
  product: "individual",
  email: ME.email,
  key: "QL-••••-••••-4F2A",
}

const STATES = {
  trial: () => ({ state: "active", tier: "trial", daysLeft: 9, ...FREE_OF_KEY }),
  "trial-ending": () => ({ state: "active", tier: "trial", daysLeft: 2, ...FREE_OF_KEY }),
  "trial-ended": () => ({ state: "trial_expired", tier: "trial", daysLeft: 0, ...FREE_OF_KEY }),
  bought: () => ({ ...BOUGHT, updates: { until: Date.now() + 300 * DAY, covered: true } }),
  "updates-ended": () => ({ ...BOUGHT, updates: { until: Date.now() - 20 * DAY, covered: true } }),
  "not-covered": () => ({
    ...BOUGHT,
    updates: { until: Date.now() - 20 * DAY, covered: false },
    coveredVersion: "16.0.0",
  }),
  individual: () => ({ ...BOUGHT, renews: { every: "month", at: Date.now() + 20 * DAY } }),
  business: () => ({
    ...BOUGHT,
    tier: "team",
    product: "business",
    renews: { every: "year", at: Date.now() + 200 * DAY },
  }),
  "pilot-shell": () => ({
    ...BOUGHT,
    product: "pilot-shell",
    renews: { every: "month", at: Date.now() + 20 * DAY },
  }),
  inactive: () => ({ ...BOUGHT, state: "invalid" }),
  offline: () => ({ ...BOUGHT, state: "validation_required" }),
  missing: () => ({ state: "missing", tier: null, daysLeft: null, ...FREE_OF_KEY }),
} satisfies Record<string, () => Licence>

type DemoLicence = keyof typeof STATES

export const demoLicenceNamed = (name: DemoLicence): Licence => STATES[name]()

function askedFor(search: string): DemoLicence {
  const query = new URLSearchParams(search)
  const asked = query.get("licence")
  if (asked !== null && Object.hasOwn(STATES, asked)) return asked as DemoLicence
  return query.get("update") === "withheld" ? "updates-ended" : "bought"
}

/** Why the demo refuses a key, or null when it takes it. */
export function demoKeyRefusal(key: string): string | null {
  if (/bad/i.test(key)) return "This key was not accepted. Check it and try again."
  if (/full/i.test(key))
    return "All 5 computers of this licence are in use. Release one in your billing account, then activate again."
  return null
}

export function demoLicence(
  search: string,
  onChange: () => void,
): Pick<Api, "licence" | "activateLicence" | "refreshLicence"> {
  let shown = askedFor(search)
  let checks = 0
  return {
    licence: async () => demoLicenceNamed(shown),
    activateLicence: async (key) => {
      const refusal = demoKeyRefusal(key)
      if (refusal !== null) throw new Error(refusal)
      shown = "bought"
      onChange()
    },
    refreshLicence: async () => {
      checks += 1
      if (checks > 1) shown = "bought"
      onChange()
    },
  }
}
