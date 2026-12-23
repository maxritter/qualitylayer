// What a check or review record must hold before it is kept. The App draws these records as they
// are, so one with a field missing is refused on the way in and dropped when an older pin holds it.

import type {
  CheckOutcome,
  ComponentCheckRecord,
  QlCheckFinding,
  ResolvedFactoryRun,
} from "../../factory-contracts.ts"

const OUTCOMES = new Set<CheckOutcome>([
  "passed",
  "failed",
  "not-needed",
  "unavailable",
  "unverified",
])
const SEVERITIES = new Set<QlCheckFinding["severity"]>([
  "critical",
  "high",
  "medium",
  "low",
  "info",
])

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

function wellFormedFinding(value: unknown): boolean {
  return (
    isObject(value) &&
    typeof value.id === "string" &&
    typeof value.message === "string" &&
    SEVERITIES.has(value.severity as QlCheckFinding["severity"]) &&
    (value.classification === "unambiguous" || value.classification === "ambiguous") &&
    (value.file === null || typeof value.file === "string")
  )
}

const wellFormedGap = (value: unknown): boolean =>
  isObject(value) && typeof value.reason === "string"

/** The first field of a record that is missing or malformed; null when the record is whole. */
function badField(value: unknown): string | null {
  if (!isObject(value)) return "record"
  if (typeof value.stepId !== "string" || value.stepId === "") return "stepId"
  if (!OUTCOMES.has(value.outcome as CheckOutcome)) return "outcome"
  if (typeof value.summary !== "string") return "summary"
  if (typeof value.candidateDigest !== "string") return "candidateDigest"
  if (typeof value.durationMs !== "number") return "durationMs"
  if (!["slice", "suite", "review"].includes(value.point as string)) return "point"
  if (!Array.isArray(value.findings) || !value.findings.every(wellFormedFinding)) return "findings"
  if (!Array.isArray(value.notChecked) || !value.notChecked.every(wellFormedGap))
    return "notChecked"
  return null
}

/** Why these records cannot be kept, or null. */
export function recordsProblem(records: unknown): string | null {
  if (!Array.isArray(records)) return "Check records must be a list."
  for (const [index, record] of records.entries()) {
    const field = badField(record)
    if (field !== null) return `Check record ${index + 1} has no valid ${field}.`
  }
  return null
}

/** Newer records in place of the ones for the same check or review; the rest stay. */
export function mergeCheckRecords(
  kept: readonly ComponentCheckRecord[] | undefined,
  fresh: readonly ComponentCheckRecord[],
): ComponentCheckRecord[] {
  const key = (record: ComponentCheckRecord) => `${record.point}:${record.stepId}`
  const replaced = new Set(fresh.map(key))
  return [...(kept ?? []).filter((record) => !replaced.has(key(record))), ...fresh]
}

/** A stored run without the malformed records an earlier version accepted. */
export function withWholeRecords(run: ResolvedFactoryRun): ResolvedFactoryRun {
  const broken = run.attempts.some((attempt) => recordsProblem(attempt.checkRecords ?? []) !== null)
  if (!broken) return run
  return {
    ...run,
    attempts: run.attempts.map((attempt) => ({
      ...attempt,
      checkRecords: (Array.isArray(attempt.checkRecords) ? attempt.checkRecords : []).filter(
        (record) => badField(record) === null,
      ),
    })),
  }
}
