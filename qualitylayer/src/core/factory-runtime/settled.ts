// What the agent settled with a reason: which failed checks and reviews of a factory hold nothing up
// any more. `done` and the App both ask here, so a page never calls settled what still holds the change.

import { createHash } from "node:crypto"
import type {
  ComponentCheckRecord,
  FactorySuiteStep,
  ResolvedFactoryRun,
} from "../../factory-contracts.ts"
import { SCAN_OF } from "./builtin-checks.ts"
import { holdsStage } from "./stage-findings.ts"

type Left = ReadonlyMap<unknown, unknown>

/** A scan's finding keeps its id while its place in the file moves. */
export const scanFindingId = (...parts: string[]): string =>
  `finding:${createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 8)}`

/** Every finding of a failed scan or of code health was left; one it could not list stays open. */
export function settledCheck(
  step: FactorySuiteStep,
  { outcome, findings, findingsDropped }: ComponentCheckRecord,
  left: Left,
): boolean {
  if (outcome !== "failed" || findings.length === 0 || findingsDropped > 0) return false
  const kind = step.kind === "builtin" ? SCAN_OF[step.use] : undefined
  return findings.every(({ id, ruleId, file, message }) =>
    left.has(kind ? scanFindingId(kind, ruleId ?? "", file ?? "", message) : `finding:${id}`),
  )
}

/** The failed records of the run that were settled, each as `<attempt>/<step>`. */
export function settledRecords({ attempts, pinnedSpec }: ResolvedFactoryRun, left: Left): string[] {
  if (left.size === 0) return []
  const steps = Object.values(pinnedSpec.suites).flatMap((suite) => suite.steps)
  const settled = (record: ComponentCheckRecord): boolean => {
    if (record.point === "review") {
      const review = pinnedSpec.reviews[record.stepId]
      return record.outcome === "failed" && !!review?.required && !holdsStage(review, record, left)
    }
    const step = steps.find(({ id }) => id === record.stepId)
    return step !== undefined && settledCheck(step, record, left)
  }
  return attempts.flatMap(({ attemptId, checkRecords = [] }) =>
    checkRecords.filter(settled).map(({ stepId }) => `${attemptId}/${stepId}`),
  )
}
