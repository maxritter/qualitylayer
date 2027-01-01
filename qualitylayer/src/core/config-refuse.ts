// Top-level settings patch refusal (`refuseSettingsPatch`).

import { NATIVE_AGENTS } from "./agents/ids.ts"
import { refuseDefaults } from "./config-refuse-defaults.ts"
import { refuseDefaultFactory, refuseFactoryRoles } from "./config-refuse-factory.ts"
import {
  refuseModelsPatch,
  refuseSecondOpinion,
  refuseSecurityAndIndependent,
} from "./config-refuse-review.ts"
import { refuseShape, refuseTools } from "./config-refuse-tools.ts"
import {
  type Added,
  addedAfter,
  buildChecks,
  isRecord,
  planningChecks,
  RUN_CHECKS,
} from "./config-rules.ts"
import { withRoleModels } from "./config-settle-factory.ts"
import {
  AGENT_VIEWS,
  ANIMATIONS,
  ANSWERS,
  type Config,
  CURRENT_DEFAULTS_VERSION,
  DEFAULT_CONFIG,
  FACTORY_SETTINGS_VERSION,
  HERDR_PANEL,
  PLAN_HANDOVERS,
  TEXT_SIZES,
  THEMES,
  UI_FONTS,
} from "./config-values.ts"
import { GATE_MODES } from "./flow.ts"
import { isPort, PORT_PROBLEM } from "./server-port.ts"
import { validReading } from "./usage-display.ts"

const CHOICE_RULES: readonly [string, readonly unknown[], string][] = [
  ["theme", THEMES, "theme must be system, light or dark"],
  ["animations", ANIMATIONS, "animations must be system, full or reduced"],
  ["textSize", TEXT_SIZES, `textSize must be ${TEXT_SIZES.join(", ")}`],
  ["uiFont", UI_FONTS, "uiFont must be geist, system or atkinson"],
  ["herdr", HERDR_PANEL, "herdr must be on or off"],
  [
    "artifactAgent",
    ["planner", ...NATIVE_AGENTS],
    "Choose Planner or an installed artifact agent.",
  ],
  ["gateMode", GATE_MODES, "gateMode must be two-gates, verify-only or autonomous"],
  ["planHandover", PLAN_HANDOVERS, "planHandover must be continue or fresh"],
]

const PROFILE_NAME_MAX = 80

const NULLABLE_RULES: readonly [string, readonly unknown[], string][] = [
  ["approvals", ANSWERS, `approvals must be ${ANSWERS.join(" or ")}`],
  ["agentView", AGENT_VIEWS, "agentView must be conversation or terminal"],
]

function refuseTopScalars(patch: Record<string, unknown>): string | null {
  for (const key of Object.keys(RUN_CHECKS) as (keyof typeof RUN_CHECKS)[]) {
    if (key in patch && !(RUN_CHECKS[key] as readonly unknown[]).includes(patch[key]))
      return `${key} must be ${RUN_CHECKS[key].join(" or ")}`
  }
  for (const [key, allowed, message] of NULLABLE_RULES) {
    if (key in patch && patch[key] !== null && !allowed.includes(patch[key])) return message
  }
  for (const key of ["answerPlaceChosen", "permChosen", "offerWorkflow", "keepAwake"] as const) {
    if (key in patch && typeof patch[key] !== "boolean") return `${key} must be true or false`
  }
  for (const [key, allowed, message] of CHOICE_RULES) {
    if (key in patch && !allowed.includes(patch[key])) return message
  }
  return null
}

const printableLine = (value: string): boolean =>
  Array.from(value).every((char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127)

function refuseCockpitAndProfile(patch: Record<string, unknown>): string | null {
  const { cockpit, profile } = patch
  if (isRecord(cockpit) && "port" in cockpit && !isPort(cockpit.port))
    return `cockpit.port: ${PORT_PROBLEM}`
  if (
    isRecord(cockpit) &&
    "idleMinutes" in cockpit &&
    !(Number.isInteger(cockpit.idleMinutes) && (cockpit.idleMinutes as number) >= 1)
  )
    return "cockpit.idleMinutes must be a whole number of at least 1"
  const name = isRecord(profile) ? profile.name : undefined
  if (
    typeof name === "string" &&
    (Array.from(name).length > PROFILE_NAME_MAX || !printableLine(name))
  )
    return `profile.name must be one line of at most ${PROFILE_NAME_MAX} characters`
  return null
}

function refuseUsage(patch: Record<string, unknown>): string | null {
  if (!isRecord(patch.usage)) return null
  const { percent, money, readings } = patch.usage
  if (percent !== undefined && percent !== "used" && percent !== "remaining")
    return "usage.percent must be used or remaining"
  if (money !== undefined && money !== "spend" && money !== "value")
    return "usage.money must be spend or value"
  const badReadings =
    readings !== undefined &&
    (!Array.isArray(readings) || readings.length > 32 || !readings.every(validReading))
  return badReadings ? "usage.readings must contain at most 32 valid agent readings" : null
}

function refuseUnknownSectionKeys(patch: Record<string, unknown>): string | null {
  for (const [key, value] of Object.entries(patch)) {
    const known = DEFAULT_CONFIG[key as keyof Config]
    if (!isRecord(value) || !isRecord(known)) continue
    const stray = Object.keys(value).find((inner) => !Object.hasOwn(known, inner))
    if (stray !== undefined) return `${key}.${stray} is not a setting`
  }
  return null
}

const ALLOWED_OPTIONAL_TOP_KEYS = new Set(["factoryRoles", "defaultFactory"])

/**
 * Why a patch must be refused, or null: an agent that is
 * neither, a model the agent does not offer (`session` is a helpers choice only). Other keys
 * are the merge's business.
 */
export function refuseSettingsPatch(asked: unknown, held: Added = {}): string | null {
  const patch = withRoleModels(asked)
  const added = addedAfter(held, patch)
  if (!isRecord(patch)) return null
  const unknown = Object.keys(patch).find(
    (key) => !Object.hasOwn(DEFAULT_CONFIG, key) && !ALLOWED_OPTIONAL_TOP_KEYS.has(key),
  )
  if (unknown !== undefined) return `${unknown} is not a setting`
  // The defaults' version is QualityLayer's own: a lower one would re-run a migration over the
  // person's choices. A read config handed back as it is carries the current one (16 or 17).
  if (
    "defaultsVersion" in patch &&
    patch.defaultsVersion !== CURRENT_DEFAULTS_VERSION &&
    patch.defaultsVersion !== FACTORY_SETTINGS_VERSION
  )
    return "defaultsVersion is not a setting"
  const checks: (() => string | null)[] = [
    () => refuseTopScalars(patch),
    () => refuseTools(patch),
    () => refuseSecurityAndIndependent(patch),
    () => refuseFactoryRoles(patch.factoryRoles),
    () => refuseDefaultFactory(patch.defaultFactory),
    () =>
      patch.planning !== undefined
        ? refuseDefaults("planning", patch.planning, planningChecks(added))
        : null,
    () =>
      patch.implement !== undefined
        ? refuseDefaults("implement", patch.implement, buildChecks(added))
        : null,
    () => refuseModelsPatch(patch.models, added),
    () => refuseSecondOpinion(patch.secondOpinion, added),
    () => refuseCockpitAndProfile(patch),
    () => refuseUsage(patch),
    () => refuseUnknownSectionKeys(patch),
    () => refuseShape(DEFAULT_CONFIG, patch),
  ]
  for (const run of checks) {
    const why = run()
    if (why !== null) return why
  }
  return null
}
