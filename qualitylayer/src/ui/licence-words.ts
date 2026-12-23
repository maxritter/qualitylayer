// What the App says about the licence, in one place: the plan's name, when it renews, until when new
// versions are included, and why work cannot start. The reason decides, never the message's text.

import type { LicenceReason } from "../core/licensing-client/contract.ts"
import type { Licence } from "./api.ts"
import { ApiError } from "./http.ts"

/** From this many days on, the sidebar says how long the trial still runs. */
export const TRIAL_ENDING_DAYS = 3

const STATE_WORDS: Record<string, string> = {
  missing: "No licence",
  trial_expired: "Trial ended",
  deactivated: "Licence not active here",
  activation_pending: "Licence not active here",
  invalid: "Licence no longer active",
  validation_required: "Licence not checked",
}

export const daysWords = (days: number): string => `${days} ${days === 1 ? "day" : "days"} left`

/** The plan's name, the trial's days, or why there is no licence. */
export function planLine(licence: Licence | null): string {
  if (licence === null) return "Reading the licence…"
  if (licence.state !== "active") return STATE_WORDS[licence.state ?? "missing"] ?? "No licence"
  if (licence.tier === "trial") return `Trial · ${daysWords(licence.daysLeft ?? 0)}`
  if (licence.product === "pilot-shell") return "Pilot Shell licence"
  return licence.tier === "team" || licence.product === "business"
    ? "Business licence"
    : "Individual licence"
}

/** The names planLine gives, for the search. */
export const PLAN_LABELS: readonly string[] = [
  "Business licence",
  "Individual licence",
  "Pilot Shell licence",
  "Trial",
  ...new Set(Object.values(STATE_WORDS)),
]

/** The day updates end, as the licence counts it (UTC): "Dec 22, 2027". */
export const untilWords = (until: number): string =>
  new Date(until).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  })

/**
 * "renews monthly on Nov 11", "renews yearly on Mar 3, 2027", or "renews monthly" when the date is not
 * known; the year is said only when it is not this one. Null for a licence that carries no renewal.
 */
export function renewsWords(renews: Licence["renews"], now: number = Date.now()): string | null {
  if (renews === undefined || renews === null) return null
  const every = renews.every === "year" ? "yearly" : "monthly"
  if (renews.at === null) return `renews ${every}`
  const at = new Date(renews.at)
  const date = at.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(at.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }),
  })
  return `renews ${every} on ${date}`
}

/** Why work cannot start here, and what the page needs to say about it. */
export type LicenceNeed = {
  /** `unchecked`: the check itself failed on this computer, and its message says how to mend it. */
  reason: LicenceReason | "missing" | "unchecked"
  message?: string
  url?: string
  until?: number
  coveredVersion?: string
}

const REASON_OF_STATE: Record<string, LicenceNeed["reason"]> = {
  missing: "missing",
  trial_expired: "trial_ended",
  validation_required: "offline",
}

/** What the licence itself says: null while work may start, or nothing is known yet. */
export function needOfLicence(licence: Licence | null): LicenceNeed | null {
  if (licence?.state === undefined) return null
  const url = licence.buy ? { url: licence.buy } : {}
  if (licence.updates?.covered === false)
    return {
      reason: "updates_ended",
      until: licence.updates.until,
      coveredVersion: licence.coveredVersion,
    }
  if (licence.state === "active") return null
  return { reason: REASON_OF_STATE[licence.state] ?? "inactive", ...url }
}

/** What a refused request says (402): null for any other error. */
export function needOfError(error: Error | null | undefined): LicenceNeed | null {
  if (!(error instanceof ApiError) || error.status !== 402) return null
  const said = (error.detail ?? {}) as Partial<LicenceNeed>
  const unchecked = error.code === "licence_unchecked"
  return {
    reason: unchecked ? "unchecked" : (said.reason ?? "inactive"),
    message: error.message,
    ...(error.url ? { url: error.url } : {}),
    ...(typeof said.until === "number" ? { until: said.until } : {}),
    ...(said.coveredVersion ? { coveredVersion: said.coveredVersion } : {}),
  }
}
