// Where a check or a review of a factory was switched off, in the words its record and its row carry.

import type {
  ComponentCheckRecord,
  FactorySuiteStep,
  ResolvedFactoryRun,
} from "../../factory-contracts.ts"
import { STANDARD_FACTORY_ID } from "../../factory-contracts.ts"

/** The factory a task runs, and where each of its choices was made. */
export type ChoiceOrigins = Pick<ResolvedFactoryRun, "factoryId" | "parameters">

/** Where the value `input` names was chosen. Standard has no file a person writes: its choices are in Settings. */
export function offWhere({ factoryId, parameters }: ChoiceOrigins, input: unknown): string {
  const origin =
    typeof input === "object" && input !== null && "param" in input
      ? parameters[String(input.param)]?.origin
      : undefined
  if (origin === "launch") return "off for this task"
  return origin === "overlay" || factoryId === STANDARD_FACTORY_ID
    ? "off in Settings"
    : "off in the factory's own file"
}

function chosenValue(input: unknown, params: Readonly<Record<string, unknown>>): unknown {
  return typeof input === "object" && input !== null && "param" in input
    ? params[String(input.param)]
    : input
}

/** Where a check of a suite is switched off, or null when it is on. */
export function stepOff(
  origins: ChoiceOrigins,
  params: Readonly<Record<string, unknown>>,
  step: FactorySuiteStep,
): string | null {
  if (chosenValue(step.enabled, params) === false) return offWhere(origins, step.enabled)
  const mode = step.kind === "builtin" ? step.mode : undefined
  return chosenValue(mode, params) === "off" ? offWhere(origins, mode) : null
}

/** The result of what is switched off: it holds nothing up, and it says it did not run. */
export const switchedOff = (
  reason: string,
): Pick<ComponentCheckRecord, "outcome" | "summary"> & { reason: string } => ({
  outcome: "not-needed",
  summary: "Not run",
  reason,
})
