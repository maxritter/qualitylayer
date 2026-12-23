// What the step pages say of a task's required lines (core/required-lines.ts): the words for the Plan's
// header line. Pure, so the wording reads as it is.

import { FLOW_STEPS } from "../../../core/flow.ts"
import type { RequiredStatus } from "../../../core/required-lines.ts"
import { stepLabel } from "../../../core/required-parse.ts"

export type RequiredLines = readonly RequiredStatus[]

/** "Implement 1, Verify 2": the steps that hold lines, in the order of the three steps. */
export function stepCounts(lines: RequiredLines): string {
  return FLOW_STEPS.map(
    (step) => [step.id, lines.filter((line) => line.step === step.id).length] as const,
  )
    .filter(([, n]) => n > 0)
    .map(([id, n]) => `${stepLabel(id)} ${n}`)
    .join(", ")
}

/** The first Project-check command new or changed since the previous task on this computer. */
export const firstChanged = (lines: RequiredLines): RequiredStatus | undefined =>
  lines.find((line) => line.changed === true && line.run !== undefined)
