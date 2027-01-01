// The website's short addresses into the demo task (`?flagship=implement`) and the designs its Plan rests on.

import { SCREENS } from "./pages/screens.ts"
import type { Moment } from "./task/moments.ts"

/** The designs of the demo task, by their file in the task. */
export const FLAGSHIP_ARTIFACTS: Record<string, () => string> = Object.fromEntries(
  Object.entries(SCREENS).map(([page, draw]) => [`artifacts/${page}`, draw]),
)

export type FlagshipStage = "plan" | "implement" | "verify-checking" | "verify"

export const FLAGSHIP_STAGES: readonly FlagshipStage[] = [
  "plan",
  "implement",
  "verify-checking",
  "verify",
]

export const FLAGSHIP_MOMENT: Record<FlagshipStage, Moment> = {
  plan: "plan-approve",
  implement: "now",
  "verify-checking": "verify-checking",
  verify: "verify",
}
