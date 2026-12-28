// The two approvals as one choice: a change that finishes without the person cannot stop at its Plan
// either (core/factory/harmonized-values.ts), so the panel never shows an approval the next task skips.
import { harmonize } from "../../../core/factory/harmonized-values.ts"
import type { ParamValue } from "../standard-config.ts"
import { APPROVALS } from "./panel-rows.ts"

type Values = Readonly<Record<string, ParamValue>>
const isApproval = (id: string) => APPROVALS.some((approval) => approval === id)

/** Both are skipped, one because of the other. */
export const skippedTogether = (values: Values): boolean =>
  values.finalApproval === "skip" && values.planApproval === "skip"

/** Standard's values as a new task gets them; any other factory's are taken as they stand. */
export const asTasksGet = (values: Values): Record<string, ParamValue> => harmonize({ ...values })

/** One choice, with the other approval where the two would contradict each other. */
export function choose(values: Values, id: string, value: ParamValue): Record<string, ParamValue> {
  if (!isApproval(id) || values.planApproval === undefined || values.finalApproval === undefined)
    return { [id]: value }
  if (id === "finalApproval" && value === "skip")
    return { finalApproval: value, planApproval: value }
  if (value === "ask" && skippedTogether(values))
    return { planApproval: value, finalApproval: value }
  return { [id]: value }
}

/** The keys a Reset takes back: both approvals where they were skipped together. */
export const resets = (values: Values, ids: readonly string[]): string[] =>
  ids.some(isApproval) && skippedTogether(values) ? [...new Set([...ids, ...APPROVALS])] : [...ids]
