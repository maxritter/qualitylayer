// `x-qualitylayer.reviews`: every review pass with the defaults its kind brings.
import type {
  ComponentRef,
  FactoryReviewDef,
  FactoryRoleId,
  FindingSeverity,
  WhenCondition,
} from "../../../factory-contracts.ts"
import { parseDurationSeconds } from "../components/manifest.ts"
import {
  type Fields,
  flagOf,
  given,
  oneOf,
  paramRefOf,
  recordOf,
  textOf,
} from "../document-values.ts"
import { isRecord, recordOrEmpty } from "../plain-record.ts"
import { normalizeMode } from "./conditions.ts"

type ReviewKind = FactoryReviewDef["kind"]
type ReviewPoint = "off" | "risky" | "always"

const kindOf = (raw: Fields): ReviewKind =>
  (textOf(raw.kind) ?? (typeof raw.component === "string" ? "command" : "code")) as ReviewKind

function pointsOf(raw: unknown): FactoryReviewDef["points"] {
  if (!isRecord(raw)) return undefined
  return given({
    plan: textOf(raw.plan) as ReviewPoint | undefined,
    change: textOf(raw.change) as ReviewPoint | undefined,
  })
}

function familyConstraintOf(raw: Fields, kind: ReviewKind): FactoryReviewDef["familyConstraint"] {
  const byKind = raw.familyConstraint === undefined && kind === "second-opinion"
  return byKind || raw.familyConstraint === "different-family" ? "different-family" : "any"
}

function writesOf(raw: Fields, kind: ReviewKind): FactoryReviewDef["writes"] {
  const byKind = raw.writes === undefined && kind === "independent"
  return byKind || raw.writes === "tests-and-docs" ? "tests-and-docs" : "none"
}

function blockingSeveritiesOf(raw: unknown): FindingSeverity[] | undefined {
  const { severities } = recordOrEmpty(raw)
  return Array.isArray(severities) ? (severities as FindingSeverity[]) : undefined
}

function buildReview(id: string, raw: Fields): FactoryReviewDef {
  const kind = kindOf(raw)
  const timeout = textOf(raw.timeout)
  return {
    id,
    kind,
    ...given({
      component: textOf(raw.component) as ComponentRef | undefined,
      label: textOf(raw.label),
      mode: normalizeMode(raw.mode),
      when: recordOf(raw.when) as WhenCondition | undefined,
      point: oneOf(raw.point, ["plan", "change"] as const),
      points: pointsOf(raw.points),
      worker: textOf(raw.worker),
      uses: (textOf(raw.uses) as FactoryRoleId | undefined) ?? paramRefOf(raw.uses),
      briefFile: textOf(recordOrEmpty(raw.brief).file) || undefined,
    }),
    isolation: oneOf(raw.isolation, ["read-only-worktree", "read-only-copy"] as const) ?? "auto",
    familyConstraint: familyConstraintOf(raw, kind),
    fallbackOtherwise:
      oneOf(recordOrEmpty(raw.fallback).otherwise, ["not-run", "block"] as const) ??
      "fresh-session",
    required: flagOf(raw.required) ?? (kind === "independent" || kind === "security"),
    writes: writesOf(raw, kind),
    ...given({ blockingSeverities: blockingSeveritiesOf(raw.blocking) }),
    recheck: raw.recheck === "full" ? "full" : "failed-only",
    ...given({
      timeoutSeconds: timeout === undefined ? undefined : parseDurationSeconds(timeout),
      needs: oneOf(raw.needs, ["environment"] as const),
    }),
  }
}

export function buildReviews(root: Fields): Record<string, FactoryReviewDef> {
  const reviews: Record<string, FactoryReviewDef> = {}
  for (const [id, raw] of Object.entries(recordOrEmpty(root.reviews))) {
    if (isRecord(raw)) reviews[id] = buildReview(id, raw)
  }
  return reviews
}
