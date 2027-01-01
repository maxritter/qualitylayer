// Whether what a review of a factory said still stands on changed code. Who passed is not asked again, who
// failed looks once more, and then the agent proves its fixes itself.

import type {
  ComponentCheckRecord,
  FactoryReviewAssignment,
  FactoryReviewDef,
  QlCheckFinding,
  ResolvedFactoryRun,
  StageAttemptRecord,
} from "../../factory-contracts.ts"
import { largeOrSensitive } from "../done/risk.ts"
import { blockingFindings } from "./blocking-findings.ts"
import { holdsStage, stageFindingId } from "./stage-findings.ts"

/** What happened since the reviews were read. */
export type Since = {
  /** The files that changed since this one was; null where nobody knows. */
  moved: (reviewId: string) => readonly string[] | null
  /** The assignments a reviewer answered, by their id. */
  answered: ReadonlySet<string>
  /** What the agent settled with a reason, and what it says it fixed, with when. */
  left: ReadonlyMap<unknown, unknown>
  fixed: ReadonlyMap<unknown, number>
}

/** A review is read once, and once more where it failed. After that the agent proves its fixes itself. */
const READINGS = 2

/** The last record of this review, whether the person asked for changes since, and when it was handed the change. */
export function lastReading(run: ResolvedFactoryRun, reviewId: string) {
  let asked = false
  let last: { record: ComponentCheckRecord; attempt: StageAttemptRecord } | null = null
  const handed: FactoryReviewAssignment[] = []
  for (const attempt of run.attempts.toReversed()) {
    if (attempt.transitionTaken?.fact === "gate.changes-requested") {
      if (last !== null) break
      asked = true
    }
    const record = attempt.checkRecords?.find((r) => r.point === "review" && r.stepId === reviewId)
    if (record && record.outcome !== "not-needed") last ??= { record, attempt }
    handed.push(...(attempt.reviewAssignments ?? []).filter((each) => each.reviewId === reviewId))
  }
  return last && { ...last, asked, handed }
}

type Reading = NonNullable<ReturnType<typeof lastReading>>

/** Whether what a review said stands although code moved: a pass, its second look, and what was settled. */
export function staysRead(
  { record, asked, handed }: Reading,
  review: FactoryReviewDef,
  since: Since,
) {
  const answered = record.outcome === "passed" || record.outcome === "failed"
  if (!answered || review.recheck === "full") return false
  // A large or sensitive piece of work the person asked for since is read like a new change.
  const moved = asked ? since.moved(review.id) : []
  if (moved === null || (asked && largeOrSensitive(moved))) return false
  const read = handed.filter(({ id }) => since.answered.has(id))
  const times = new Set(read.map(({ candidateDigest }) => candidateDigest)).size
  return times >= READINGS || !holdsStage(review, record, since.left)
}

/** What of a failed record still stands after its last look: not what the agent fixed since. */
export function stillFound({ record, handed }: Reading, review: FactoryReviewDef, since: Since) {
  const moved = since.moved(review.id) ?? []
  const readAt = Math.max(0, ...handed.map(({ at }) => at))
  const gone = (found: QlCheckFinding) => {
    const id = stageFindingId(review.id, found)
    if (since.left.has(id)) return false
    const changed = found.file === null ? moved.length > 0 : moved.includes(found.file)
    return changed || (since.fixed.get(id) ?? 0) > readAt
  }
  const findings = record.findings.filter((found) => !gone(found))
  if (blockingFindings(review, findings).length > 0 || record.findingsDropped > 0)
    return { ...record, findings }
  return {
    ...record,
    ...{ findings, outcome: "passed" as const },
    summary: "Fixed since, not read again",
    reason: "The agent fixed what its last look found, and nobody read the fix again.",
  }
}
