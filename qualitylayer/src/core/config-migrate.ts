// What a settings file of an earlier version becomes: older shapes read as today's, and each one-time change of the defaults.

import { isNativeAgent } from "./agents/ids.ts"
import { AGENTS, isRecord } from "./config-rules.ts"
import { type Config, CURRENT_DEFAULTS_VERSION, DEFAULT_CONFIG } from "./config-values.ts"

function hasLegacySecondOpinionOptIn(second: Record<string, unknown>): boolean {
  if ("enabled" in second) return false
  const hasAgent = second.agent === "auto" || isNativeAgent(second.agent)
  const hasPlan = second.plan === "risky" || second.plan === "always"
  const hasChange = second.change === "risky" || second.change === "always"
  return hasAgent || hasPlan || hasChange
}

// Until version 17: settings with one second-opinion model per agent or no `answerPlaceChosen`.
export function migrateStoredPatch(parsed: unknown): unknown {
  // A file from before the place question: someone who set answers to terminal chose it.
  const saved =
    isRecord(parsed) && !("answerPlaceChosen" in parsed)
      ? { ...parsed, answerPlaceChosen: parsed.answers === "terminal" }
      : parsed
  // Before None was the default, partial reviewer/scope choices inherited enabled: true.
  // Keep that explicit opt-in, without enabling a new, empty or models-only preference.
  if (!isRecord(saved) || !isRecord(saved.secondOpinion)) return saved
  const second = saved.secondOpinion
  const legacy = Object.fromEntries(
    AGENTS.flatMap((agent) => (typeof second[agent] === "string" ? [[agent, second[agent]]] : [])),
  )
  return {
    ...saved,
    secondOpinion: {
      ...second,
      ...(hasLegacySecondOpinionOptIn(second) ? { enabled: true } : {}),
      models: { ...legacy, ...(isRecord(second.models) ? second.models : {}) },
    },
  }
}

const V15_DEFAULTS_VERSION = 15

const DEPRECATED_ANTIGRAVITY_MODELS: ReadonlySet<string> = new Set([
  "claude-opus-4-6-thinking",
  "claude-sonnet-4-6",
  "gemini-3.8-flash-high",
])

const upgradeAntigravityModel = (value: string, fallback: string): string =>
  DEPRECATED_ANTIGRAVITY_MODELS.has(value) ? fallback : value

// Until version 17: settings of 14.x, whose defaults 15.x reset once.
/**
 * One-time V14 → V15 defaults migration: resets V14-era speed/token defaults once.
 * Never re-runs once `defaultsVersion >= 15`.
 */
export function migrateV14ToV15(config: Config): Config {
  const implementDefaults = { ...config.implement.defaults }
  for (const agent of AGENTS) {
    const entry = implementDefaults[agent]
    if (entry.effort === "high") implementDefaults[agent] = { ...entry, effort: "medium" }
  }
  return {
    ...config,
    defaultsVersion: V15_DEFAULTS_VERSION,
    securityScans: { ...config.securityScans, enabled: true, mode: "auto" },
    independentReview: { enabled: true, mode: "auto" },
    designReview: "off",
    secondOpinion: { ...config.secondOpinion, enabled: false },
    implement: { ...config.implement, defaults: implementDefaults },
  }
}

function hasDeprecatedAntigravityModels(config: Config): boolean {
  const { helpers, judge, design } = config.models.antigravity
  const { orchestrator, builder, subagents } = config.implement.defaults.antigravity
  const lastStart = config.planning.lastStart
  const values = [
    helpers,
    judge,
    design,
    config.secondOpinion.models.antigravity,
    config.planning.defaults.antigravity.model,
    orchestrator,
    builder,
    subagents,
    ...(lastStart?.agent === "antigravity" ? [lastStart.model] : []),
    ...AGENTS.flatMap((agent) => {
      const rev = config.secondOpinion.reviewers[agent]
      return rev.agent === "antigravity" ? [rev.model] : []
    }),
  ]
  return values.some((value) => DEPRECATED_ANTIGRAVITY_MODELS.has(value))
}

// Until version 17: settings of 15.x that name retired Antigravity models.
/**
 * One-time V15 → V16 Antigravity defaults migration: upgrades deprecated Antigravity default IDs
 * to current models while preserving any user-customized current model IDs and V15 settings.
 */
export function migrateAntigravityDefaults(config: Config): Config {
  const agModels = config.models.antigravity
  const defModels = DEFAULT_CONFIG.models.antigravity
  const agPlan = config.planning.defaults.antigravity
  const defPlan = DEFAULT_CONFIG.planning.defaults.antigravity
  const agBuild = config.implement.defaults.antigravity
  const defBuild = DEFAULT_CONFIG.implement.defaults.antigravity
  const lastStart = config.planning.lastStart
  const reviewers = Object.fromEntries(
    AGENTS.map((agent) => {
      const rev = config.secondOpinion.reviewers[agent]
      return [
        agent,
        rev.agent === "antigravity" && DEPRECATED_ANTIGRAVITY_MODELS.has(rev.model)
          ? { ...rev, model: "" }
          : rev,
      ]
    }),
  ) as Config["secondOpinion"]["reviewers"]
  return {
    ...config,
    defaultsVersion: CURRENT_DEFAULTS_VERSION,
    models: {
      ...config.models,
      antigravity: {
        helpers: upgradeAntigravityModel(agModels.helpers, defModels.helpers),
        judge: upgradeAntigravityModel(agModels.judge, defModels.judge),
        design: upgradeAntigravityModel(agModels.design, defModels.design),
      },
    },
    secondOpinion: {
      ...config.secondOpinion,
      models: {
        ...config.secondOpinion.models,
        antigravity: upgradeAntigravityModel(
          config.secondOpinion.models.antigravity,
          DEFAULT_CONFIG.secondOpinion.models.antigravity,
        ),
      },
      reviewers,
    },
    planning: {
      ...config.planning,
      ...(lastStart?.agent === "antigravity" && DEPRECATED_ANTIGRAVITY_MODELS.has(lastStart.model)
        ? { lastStart: { ...lastStart, model: defPlan.model } }
        : {}),
      defaults: {
        ...config.planning.defaults,
        antigravity: {
          ...agPlan,
          model: upgradeAntigravityModel(agPlan.model, defPlan.model),
        },
      },
    },
    implement: {
      ...config.implement,
      defaults: {
        ...config.implement.defaults,
        antigravity: {
          ...agBuild,
          orchestrator: upgradeAntigravityModel(agBuild.orchestrator, defBuild.orchestrator),
          builder: upgradeAntigravityModel(agBuild.builder, defBuild.builder),
          subagents: upgradeAntigravityModel(agBuild.subagents, defBuild.subagents),
        },
      },
    },
  }
}

function storedDefaultsVersion(parsed: Record<string, unknown>): number | null {
  return typeof parsed.defaultsVersion === "number" && Number.isFinite(parsed.defaultsVersion)
    ? parsed.defaultsVersion
    : null
}

export function needsV15Migration(parsed: Record<string, unknown>): boolean {
  const version = storedDefaultsVersion(parsed)
  if (version !== null) return version < V15_DEFAULTS_VERSION
  return "planning" in parsed && "implement" in parsed
}

export function needsAntigravityMigration(
  parsed: Record<string, unknown>,
  settled: Config,
): boolean {
  const version = storedDefaultsVersion(parsed)
  if (version !== null) return version < CURRENT_DEFAULTS_VERSION
  return hasDeprecatedAntigravityModels(settled)
}
