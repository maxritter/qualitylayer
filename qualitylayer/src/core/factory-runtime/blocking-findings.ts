// Which of a reviewer's findings make its review fail. The App counts with it too, so nothing here needs a disk.
import type { FactoryReviewDef, FindingSeverity, QlCheckFinding } from "../../factory-contracts.ts"
import { severityMeetsThreshold } from "../factory/components/check-record.ts"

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
