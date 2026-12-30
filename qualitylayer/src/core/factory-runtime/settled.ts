// What the agent settled with a reason: which failed checks and reviews of a factory hold nothing up
// any more. `done`, every stage's checks and the App ask here, so none calls settled what still holds.

import {
  type ComponentCheckRecord,
  type QlCheckFinding,
  type ResolvedFactoryRun,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import { SCAN_OF } from "./builtin-checks.ts"
import { holdsStage, stageFindingId } from "./stage-findings.ts"

type Left = ReadonlyMap<unknown, unknown>

/** QualityLayer's own scans and code health: a tool can be wrong, and the agent may say why. */
const LEAVABLE: ReadonlySet<string | null> = new Set(
  [...Object.keys(SCAN_OF), "qlty"].map((use) => `ql/check/${use}`),
)

/** The id a finding of this record is settled by; null for a check that has to pass. */
export function openId(
  { point, stepId, component }: ComponentCheckRecord,
  found: QlCheckFinding,
): string | null {
  if (point === "review") return stageFindingId(stepId, found)
  return LEAVABLE.has(component) ? `finding:${found.id}` : null
}

/** Every finding of a failed scan or of code health was left; one it could not list stays open. */
export function settledCheck(record: ComponentCheckRecord, left: Left): boolean {
  if (record.point === "review" || record.outcome !== "failed") return false
  if (record.findings.length === 0 || record.findingsDropped > 0) return false
  return record.findings.every((found) => left.has(openId(record, found)))
}

const stepsOf = ({ pinnedSpec }: Pick<ResolvedFactoryRun, "pinnedSpec">) =>
  Object.values(pinnedSpec.suites).flatMap((suite) => suite.steps)

/** The factory runs code health and requires it nowhere: its hints are shown, and nothing waits for them. */
export function healthOnlyShown(run: ResolvedFactoryRun | null): boolean {
  // Standard's Verify keeps its own rule: there a hint is fixed or left with a reason.
  if (run === null || run.factoryId === STANDARD_FACTORY_ID) return false
  const steps = stepsOf(run).filter((step) => "use" in step && step.use === "qlty")
  return steps.length > 0 && steps.every(({ required }) => !required)
}

/** Whether a failed check or review that the factory requires still holds the work up. */
export function holdsWork(
  run: Pick<ResolvedFactoryRun, "pinnedSpec">,
  record: ComponentCheckRecord,
  left: Left,
): boolean {
  if (record.outcome !== "failed") return false
  if (record.point === "review") {
    const review = run.pinnedSpec.reviews[record.stepId]
    return review?.required === true && holdsStage(review, record, left)
  }
  return (
    stepsOf(run).some(({ id, required }) => id === record.stepId && required) &&
    !settledCheck(record, left)
  )
}

/** The failed records of the run that were settled, each as `<attempt>/<step>`. */
export function settledRecords(run: ResolvedFactoryRun, left: Left): string[] {
  if (left.size === 0) return []
  const settled = (record: ComponentCheckRecord): boolean =>
    record.point === "review"
      ? holdsWork(run, record, new Map()) && !holdsWork(run, record, left)
      : settledCheck(record, left)
  return run.attempts.flatMap(({ attemptId, checkRecords = [] }) =>
    checkRecords.filter(settled).map(({ stepId }) => `${attemptId}/${stepId}`),
  )
}

export type OpenFinding = { id: string; record: ComponentCheckRecord; found: QlCheckFinding }

/** What each of the factory's scans and reviewers found when it last read the change, by the id it is settled by. */
export function openFindings(run: ResolvedFactoryRun | null): OpenFinding[] {
  if (run === null || run.factoryId === STANDARD_FACTORY_ID) return []
  const last = new Map<string, ComponentCheckRecord>()
  for (const { checkRecords = [] } of run.attempts)
    for (const record of checkRecords)
      if (record.outcome === "passed" || record.outcome === "failed")
        last.set(`${record.point === "review"}/${record.stepId}`, record)
  return [...last.values()].flatMap((record) =>
    record.findings.flatMap((found) => {
      const id = openId(record, found)
      return id === null ? [] : [{ id, record, found }]
    }),
  )
}
