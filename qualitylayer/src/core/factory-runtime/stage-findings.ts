// The findings of a factory's reviewers that the agent settles with a reason instead of a fix. Such a
// finding holds the stage no longer; the person reads it with the reason at the final review.

import { createHash } from "node:crypto"
import {
  type ComponentCheckRecord,
  type FactoryReviewDef,
  type FindingSeverity,
  type QlCheckFinding,
  type ResolvedFactoryRun,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import { severityMeetsThreshold } from "../factory/components/result.ts"

/** One that names another line or is rated otherwise is another finding: a reason covers what was read. */
export const stageFindingId = (
  reviewId: string,
  { file, startLine, severity, message }: QlCheckFinding,
): string =>
  `finding:${createHash("sha256")
    .update([reviewId, file, startLine, severity, message].join("\n"))
    .digest("hex")
    .slice(0, 8)}`

/** How a finding is settled without a fix, said wherever findings that hold a stage are named. */
export const leaveFinding = ({ pinnedSpec }: Pick<ResolvedFactoryRun, "pinnedSpec">): string =>
  `Fix them. One that is wrong or has to wait: \`qualitylayer done --leave "<its finding: id>" --why "<why>"\`. It then holds nothing up, and ${pinnedSpec.background ? "stands in the run's record" : "the person reads it with your reason before they approve"}.`

const lowest = (severities: readonly FindingSeverity[]): FindingSeverity =>
  (["info", "low", "medium", "high", "critical"] as const).find((s) => severities.includes(s)) ??
  "high"

/** The findings that make a review fail: those from its own severity up. */
export function blockingFindings(
  review: Pick<FactoryReviewDef, "blockingSeverities">,
  findings: readonly QlCheckFinding[],
): QlCheckFinding[] {
  const threshold = lowest(review.blockingSeverities ?? ["high"])
  return findings.filter((found) => severityMeetsThreshold(found.severity, threshold))
}

/** The findings of a failed review nobody settled; one it could not list stays open with the rest. */
export function holdsStage(
  review: Pick<FactoryReviewDef, "id" | "blockingSeverities">,
  record: ComponentCheckRecord,
  left: ReadonlyMap<unknown, unknown>,
): boolean {
  if (record.outcome !== "failed") return false
  const blocking = blockingFindings(review, record.findings)
  // A command that judges by a severity of its own: whatever it named counts.
  const named = blocking.length > 0 ? blocking : record.findings
  if (named.length === 0 || record.findingsDropped > 0) return true
  return named.some((found) => !left.has(stageFindingId(review.id, found)))
}

export type StageFinding = {
  id: string
  review: FactoryReviewDef
  record: ComponentCheckRecord
  found: QlCheckFinding
}

/** What each of a factory's reviewers found when it last read the change. */
export function stageFindings(run: ResolvedFactoryRun | null): StageFinding[] {
  if (run === null || run.factoryId === STANDARD_FACTORY_ID) return []
  const last = new Map<string, ComponentCheckRecord>()
  for (const { checkRecords = [] } of run.attempts)
    for (const record of checkRecords)
      if (record.point === "review" && (record.outcome === "passed" || record.outcome === "failed"))
        last.set(record.stepId, record)
  return [...last].flatMap(([reviewId, record]) => {
    const review = run.pinnedSpec.reviews[reviewId]
    return review === undefined
      ? []
      : record.findings.map((found) => ({
          id: stageFindingId(reviewId, found),
          review,
          record,
          found,
        }))
  })
}
