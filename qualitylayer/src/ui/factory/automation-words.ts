// What an automation says about itself: when it runs, how its last check went, and what holds it.
import type { LocalAutomationRuntimeState } from "../../factory-contracts.ts"
import { formatTimeOnlyLocal, plural } from "./factory-format.ts"

export function humanMissedPolicy(missed: string): string {
  switch (missed) {
    case "coalesce":
      return "Runs once after sleep"
    case "skip":
      return "Skips missed runs"
    default:
      return missed
  }
}

export function humanOverlapResolution(resolution: string): string {
  switch (resolution) {
    case "keep-existing":
      return "Keeping existing"
    case "transfer-to-factory":
      return "Moved to factory"
    default:
      return resolution
  }
}

const isNumber = (field: string): boolean => /^\d+$/.test(field)
const twoDigits = (field: string): string => field.padStart(2, "0")

/** The three schedules people use in words; every other one as it is written. */
export function humanCronSchedule(cronUtc: string): string {
  const parts = cronUtc.trim().split(/\s+/)
  const [min = "", hr = "", ...days] = parts
  const everyDay = parts.length === 5 && days.every((field) => field === "*")
  if (!everyDay) return cronUtc
  const everyHour = hr === "*"
  if (everyHour && min.startsWith("*/")) return `Every ${min.slice(2)} minutes`
  if (everyHour && isNumber(min)) return `Hourly at :${twoDigits(min)} UTC`
  if (isNumber(min) && isNumber(hr)) return `Daily at ${twoDigits(hr)}:${twoDigits(min)} UTC`
  return cronUtc
}

/** Why a check failed, in a few words; the provider's own first line when no short word is known. */
const FAILURES: ReadonlyArray<readonly [RegExp, string]> = [
  [/Install the GitHub CLI|\bgh\b.*(?:not found|ENOENT)/i, "GitHub CLI not installed"],
  [/Install the Bitbucket CLI|\bbkt\b.*(?:not found|ENOENT)/i, "Bitbucket CLI not installed"],
  [/bkt auth login/i, "not signed in to Bitbucket"],
  [/gh auth login|not logged in|HTTP 401|bad credentials/i, "not signed in to GitHub"],
  [/rate limit/i, "too many requests, it tries again"],
  [/no git remotes|none of the git remotes/i, "no Git remote here"],
  [/could not resolve to a|HTTP 404/i, "repository not found or no access"],
  [
    /error connecting|could not resolve host|no such host|dial tcp|timed? ?out|ECONN|network/i,
    "no connection",
  ],
]

function automationFailure(error: string | undefined): string | null {
  const line = error
    ?.trim()
    .split("\n")[0]
    ?.replace(/^(?:\w*Error|error|fatal|gh): */i, "")
    .trim()
  if (!error || !line) return null
  const known = FAILURES.find(([pattern]) => pattern.test(error))
  if (known) return known[1]
  return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line.replace(/\.$/, "")
}

/** How the chip is coloured: green only while the last check went well. */
export function automationTone(
  state: LocalAutomationRuntimeState | undefined,
): "warn" | "ok" | undefined {
  if (state?.consentStale) return "warn"
  if (!state?.hostRunning) return undefined
  if (state.lastOutcome === "failed") return "warn"
  return state.lastOutcome === "paused" ? undefined : "ok"
}

const withReason = (words: string, state: LocalAutomationRuntimeState): string =>
  [words, automationFailure(state.lastError)].filter(Boolean).join(" · ")

/** What the last check left to say; an outcome without words here is an automation at work. */
const OUTCOME_WORDS: Partial<
  Record<LocalAutomationRuntimeState["lastOutcome"], (state: LocalAutomationRuntimeState) => string>
> = {
  paused: (state) => withReason("Paused here", state),
  "blocked-consent": () => "Needs confirmation",
  failed: (state) => withReason("Last check failed", state),
  "coalesced-sleep": (state) => `Awake · ${plural(state.missedTicksCoalesced, "tick")} combined`,
  "suppressed-overlap": () => "Overlap skipped",
}

const activeWords = ({ nextRunAt, timezone }: LocalAutomationRuntimeState): string =>
  nextRunAt
    ? `Active · next ${formatTimeOnlyLocal(nextRunAt, timezone)} ${timezone}`
    : "Active on this computer"

export function automationStatusText(state: LocalAutomationRuntimeState | undefined): string {
  if (!state) return "Not loaded"
  if (!state.enabledLocally) return "Off on this computer"
  if (state.consentStale) return "Needs confirmation"
  if (!state.hostRunning) return "Waiting for local host"
  return (OUTCOME_WORDS[state.lastOutcome] ?? activeWords)(state)
}
