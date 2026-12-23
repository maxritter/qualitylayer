// What a factory's run recorded, each result with the check it is of. Two suites may hold a step of the
// same name (Qlty for structure in one, for copied code in the other), so a step's name alone does not
// say which check it is.

import type { ComponentCheckRecord, ResolvedFactoryRun } from "../../factory-contracts.ts"

export type RecordedCheck = {
  record: ComponentCheckRecord
  stageId: string
  /** The same for every run of one check, in whichever stage and round it ran. */
  check: string
  /** The name the factory gives it. */
  label: string | undefined
}

/** Every result of the run, the oldest first. */
export function recordedChecks({ attempts, pinnedSpec }: ResolvedFactoryRun): RecordedCheck[] {
  return attempts.flatMap(({ stageId, checkRecords = [] }) => {
    const suite = pinnedSpec.blueprint.stages[stageId]?.suite ?? ""
    return checkRecords.map((record) => {
      const { point, stepId } = record
      const review = point === "review"
      return {
        record,
        stageId,
        check: JSON.stringify([point, review ? "" : suite, stepId]),
        label: review
          ? pinnedSpec.reviews[stepId]?.label
          : pinnedSpec.suites[suite]?.steps.find((step) => step.id === stepId)?.label,
      }
    })
  })
}
