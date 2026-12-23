// The website's short addresses into the demo task (`?flagship=implement`) and the designs its Plan rests on.

import {
  FLAGSHIP_ARTIFACTS,
  OCTOBER_AVERAGE,
  OCTOBER_REQUESTS,
  planLimits,
} from "./flagship-mockups.ts"
import type { Moment } from "./task/moments.ts"

export { FLAGSHIP_ARTIFACTS, OCTOBER_AVERAGE, OCTOBER_REQUESTS, planLimits }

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
