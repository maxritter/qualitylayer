// Proof that a migrated config still behaves as before, dimension by dimension.
import type { MigrationEquivalenceDiff } from "../../factory-contracts.ts"
import { byCode } from "../code-order.ts"
import { settleConfig } from "../config-settle.ts"
import { type Config, DEFAULT_CONFIG } from "../config-values.ts"
import { gateModeOf } from "../flow.ts"
import {
  designReviewOf,
  independentReviewModeOf,
  secondOpinionModeOf,
  securityScansModeOf,
} from "../review-modes.ts"
import {
  IMPLIED_SECOND_OPINION,
  type MigratedConfig,
  restoreConfigPure,
} from "./migration-transform.ts"

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort(byCode)
        .map((k) => [k, sortKeys((value as Record<string, unknown>)[k])]),
    )
  }
  return value
}

const canonicalEqual = (a: unknown, b: unknown): boolean =>
  JSON.stringify(sortKeys(JSON.parse(JSON.stringify(a)))) ===
  JSON.stringify(sortKeys(JSON.parse(JSON.stringify(b))))

type Comparison = {
  before: Config
  migrated: MigratedConfig
  /** The migrated settings read back as a version 16 config. */
  restored: Config
  parameters: NonNullable<MigratedConfig["overlay"]["parameters"]>
  catalog: Config
}

/** What one dimension held before and holds now, and why the migration stops when they differ. */
type DimensionCheck = {
  dimension: MigrationEquivalenceDiff["dimension"]
  reason: string
  read: (comparison: Comparison) => { before: unknown; after: unknown; same: boolean }
}

const compared = (before: unknown, after: unknown) => ({ before, after, same: before === after })

/** Two flat records that hold the same value under every key. */
function comparedFields<Fields extends Record<string, unknown>>(
  before: Fields,
  after: { [Key in keyof Fields]: unknown },
) {
  const same = Object.keys(before).every((key) => before[key] === after[key])
  return { before, after, same }
}

function reviewsBefore(before: Config) {
  const second = before.secondOpinion
  return {
    independent: independentReviewModeOf(before),
    design: designReviewOf(before.designReview),
    secondOpinion: secondOpinionModeOf(before),
    plan: second.enabled ? second.plan : "off",
    change: second.enabled ? second.change : "off",
  }
}

function reviewsAfter({ migrated, parameters }: Comparison) {
  const points = migrated.overlay.reviews?.["second-opinion"]?.points ?? {}
  const mode = (parameters.secondOpinion ?? "off") as "off" | "auto" | "always"
  const effective = (point: "plan" | "change") =>
    mode === "off" ? "off" : (points[point] ?? IMPLIED_SECOND_OPINION[mode])
  return {
    independent: parameters.independentReview,
    design: parameters.designReview,
    secondOpinion: mode,
    plan: effective("plan"),
    change: effective("change"),
  }
}

const modelChoices = (config: Config) => [
  config.models,
  config.planning.defaults,
  config.implement.defaults,
  config.addedModels,
]

/**
 * Next-edit equivalence: apply a realistic post-migration Settings edit to the v15 shadow config
 * and verify all unrelated migrated settings remain preserved.
 */
function readNextEdit({ before, restored, catalog }: Comparison) {
  const withoutRetired: Config = {
    ...structuredClone(before),
    secondOpinion: { ...structuredClone(before.secondOpinion), agent: catalog.secondOpinion.agent },
  }
  const nextTheme = before.theme === "dark" ? "light" : "dark"
  const afterEditBefore = settleConfig(withoutRetired, { theme: nextTheme })
  const afterEditRestored = settleConfig(restored, { theme: nextTheme })
  return {
    before: afterEditBefore,
    after: afterEditRestored,
    same: canonicalEqual(afterEditBefore, afterEditRestored),
  }
}

const DIMENSION_CHECKS: readonly DimensionCheck[] = [
  {
    dimension: "gates",
    reason: "approvalCadence differs from gateMode",
    read: ({ before, parameters }) =>
      compared(gateModeOf(before.gateMode), parameters.approvalCadence),
  },
  {
    dimension: "handover",
    reason: "planHandover differs after migration",
    read: ({ before, parameters }) => compared(before.planHandover, parameters.planHandover),
  },
  {
    dimension: "reviews",
    reason: "Review mode projection diverged",
    read: (comparison) =>
      comparedFields(reviewsBefore(comparison.before), reviewsAfter(comparison)),
  },
  {
    dimension: "scans",
    reason: "Security scan mode or advisories diverged",
    read: ({ before, migrated, parameters }) =>
      comparedFields(
        { mode: securityScansModeOf(before), advisories: before.securityScans.advisories },
        { mode: parameters.securityScans, advisories: migrated.settings.advisories },
      ),
  },
  {
    dimension: "models",
    reason: "Model/role bindings did not round-trip losslessly",
    read: ({ before, restored }) => ({
      before: { models: before.models, planning: before.planning.defaults },
      after: { models: restored.models, planning: restored.planning.defaults },
      same: canonicalEqual(modelChoices(restored), modelChoices(before)),
    }),
  },
  {
    dimension: "pr-watch",
    reason: "pullRequests.watch diverged",
    read: ({ before, parameters }) =>
      compared(before.pullRequests.watch, parameters.pullRequestWatch),
  },
  {
    dimension: "answers-approvals",
    reason: "answers/approvals inheritance changed",
    read: ({ before, restored }) =>
      comparedFields(
        { answers: before.answers, approvals: before.approvals, chosen: before.answerPlaceChosen },
        {
          answers: restored.answers,
          approvals: restored.approvals,
          chosen: restored.answerPlaceChosen,
        },
      ),
  },
  {
    dimension: "launch-memory",
    reason: "Remembered launch state diverged",
    read: ({ before, restored }) => {
      const was = { lastStart: before.planning.lastStart, lastAgent: before.implement.lastAgent }
      const is = { lastStart: restored.planning.lastStart, lastAgent: restored.implement.lastAgent }
      const sameStart = canonicalEqual(is.lastStart ?? null, was.lastStart ?? null)
      return {
        before: was,
        after: is,
        same: sameStart && (is.lastAgent ?? "") === (was.lastAgent ?? ""),
      }
    },
  },
  {
    dimension: "next-edit",
    reason: "Next-edit settling produced a different config after migration",
    read: readNextEdit,
  },
]

/** Verifies behavioral, round-trip, and next-edit equivalence across all 9 migration dimensions. */
export function verifyMigrationEquivalence(
  before: Config,
  migrated: MigratedConfig,
  catalog: Config = DEFAULT_CONFIG,
): MigrationEquivalenceDiff[] {
  const restored = restoreConfigPure(
    JSON.parse(JSON.stringify(migrated)) as MigratedConfig,
    catalog,
  )
  const parameters = migrated.overlay.parameters ?? {}
  const comparison: Comparison = { before, migrated, restored, parameters, catalog }
  return DIMENSION_CHECKS.flatMap(({ dimension, reason, read }) => {
    const { same, ...values } = read(comparison)
    return same ? [] : [{ dimension, ...values, reason }]
  })
}
