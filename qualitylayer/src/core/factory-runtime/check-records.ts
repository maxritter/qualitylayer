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

const isText = (value: unknown): boolean => typeof value === "string"

/** Each field a stored object must hold, with what makes it well-formed, in the order they are named. */
type FieldRules = ReadonlyArray<readonly [field: string, holds: (value: unknown) => boolean]>

const firstBadField = (value: Record<string, unknown>, rules: FieldRules): string | null =>
  rules.find(([field, holds]) => !holds(value[field]))?.[0] ?? null

const listOf = (rules: FieldRules) => (value: unknown) =>
  Array.isArray(value) && value.every((each) => isObject(each) && !firstBadField(each, rules))

const FINDING_RULES: FieldRules = [
  ["id", isText],
  ["message", isText],
  ["severity", (value) => SEVERITIES.has(value as QlCheckFinding["severity"])],
  ["classification", (value) => value === "unambiguous" || value === "ambiguous"],
  ["file", (value) => value === null || isText(value)],
]

const INPUTS = listOf([
  ["path", isText],
  ["sha256", isText],
])

const RECORD_RULES: FieldRules = [
  ["stepId", (value) => isText(value) && value !== ""],
  ["outcome", (value) => OUTCOMES.has(value as CheckOutcome)],
  ["summary", isText],
  ["candidateDigest", isText],
  ["durationMs", (value) => typeof value === "number"],
  ["point", (value) => ["slice", "suite", "review"].includes(value as string)],
  ["findings", listOf(FINDING_RULES)],
  ["notChecked", listOf([["reason", isText]])],
  ["inputs", (value) => value === undefined || INPUTS(value)],
]

/** The first field of a record that is missing or malformed; null when the record is whole. */
const badField = (value: unknown): string | null =>
  isObject(value) ? firstBadField(value, RECORD_RULES) : "record"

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
