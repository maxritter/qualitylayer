// The lossless change of a settled version 16 `Config` into version 17 settings plus the personal
// overlay of ql/standard, and its exact inverse.
import { NATIVE_AGENTS, type NativeAgent } from "../agents/ids.ts"
import { type Config, CURRENT_DEFAULTS_VERSION, DEFAULT_CONFIG } from "../config-values.ts"
import { secondOpinionModeOf } from "../review-modes.ts"
import { CARRIED_KEYS, SETTINGS_VERSION } from "./migration-keys.ts"
import type { StandardOverlayDoc } from "./standard-overlay.ts"

/** What the second opinion's mode means for the Plan and the change when neither is set. */
export const IMPLIED_SECOND_OPINION = { off: "risky", auto: "risky", always: "always" } as const

function pruneObj<T extends Record<string, unknown>>(obj: T): T | undefined {
  return Object.keys(obj).length > 0 ? obj : undefined
}

function compactObj<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>
}

export type MigratedSettingsV17 = {
  defaultsVersion: typeof SETTINGS_VERSION
  advisories: Config["securityScans"]["advisories"]
  roles: Record<
    NativeAgent,
    {
      planner: { model: string; effort: Config["planning"]["defaults"][NativeAgent]["effort"] }
      builder: { model: string; effort: Config["implement"]["defaults"][NativeAgent]["effort"] }
      reviewer: { model: string; effort: "low" | "medium" | "high" | "xhigh" | "max" }
      helpers: { model: string }
    }
  >
  leads: {
    plan: Config["planning"]["defaults"]["agent"]
    build: Config["implement"]["defaults"]["agent"]
  }
  launch: {
    lastStart: Config["planning"]["lastStart"]
    lastBuildAgent: Config["implement"]["lastAgent"]
  }
  defaultFactory: { default: string; projects: Record<string, string> }
} & Pick<Config, (typeof CARRIED_KEYS)[number]>

export type MigratedConfig = { settings: MigratedSettingsV17; overlay: StandardOverlayDoc }

function migrateSettings(config: Config): MigratedSettingsV17 {
  const settingsBase: Record<string, unknown> = { defaultsVersion: SETTINGS_VERSION }
  for (const key of CARRIED_KEYS) {
    settingsBase[key] = structuredClone(config[key])
  }
  settingsBase.advisories = config.securityScans.advisories
  settingsBase.roles = Object.fromEntries(
    NATIVE_AGENTS.map((agent) => [
      agent,
      {
        planner: { ...config.planning.defaults[agent] },
        builder: {
          model: config.implement.defaults[agent].orchestrator,
          effort: config.implement.defaults[agent].effort,
        },
        reviewer: { model: config.models[agent].judge, effort: "high" as const },
        helpers: { model: config.models[agent].helpers },
      },
    ]),
  )
  settingsBase.leads = {
    plan: config.planning.defaults.agent,
    build: config.implement.defaults.agent,
  }
  settingsBase.launch = {
    lastStart: structuredClone(config.planning.lastStart ?? null),
    lastBuildAgent: config.implement.lastAgent ?? "",
  }
  settingsBase.defaultFactory = { default: "ql/standard", projects: {} }
  return settingsBase as MigratedSettingsV17
}

/** The second-opinion choices its mode does not already imply; undefined when there are none. */
function secondOpinionOverlay(
  config: Config,
  mode: keyof typeof IMPLIED_SECOND_OPINION,
): StandardOverlayDoc["reviews"] {
  const second = config.secondOpinion
  const points = compactObj({
    plan: second.plan !== IMPLIED_SECOND_OPINION[mode] ? second.plan : undefined,
    change: second.change !== IMPLIED_SECOND_OPINION[mode] ? second.change : undefined,
  })
  const pairing = Object.fromEntries(
    NATIVE_AGENTS.filter((agent) => second.reviewers[agent].agent !== "auto").map((agent) => [
      agent,
      { ...second.reviewers[agent] },
    ]),
  )
  const kept = compactObj({
    points: pruneObj(points),
    pairing: pruneObj(pairing),
  })
  return Object.keys(kept).length > 0
    ? ({ "second-opinion": kept } as StandardOverlayDoc["reviews"])
    : undefined
}

/** Each agent's models that differ from the ones it would get anyway. */
function modelBindings(config: Config, catalog: Config) {
  return Object.fromEntries(
    NATIVE_AGENTS.map((agent) => {
      const build = config.implement.defaults[agent]
      const kept = catalog.implement.defaults[agent]
      const entry = compactObj({
        smallChange: build.builder !== kept.builder ? { model: build.builder } : undefined,
        subagents: build.subagents !== kept.subagents ? { model: build.subagents } : undefined,
        designReview:
          config.models[agent].design !== config.models[agent].judge
            ? { model: config.models[agent].design }
            : undefined,
        secondOpinion:
          config.secondOpinion.models[agent] !== catalog.secondOpinion.models[agent]
            ? { model: config.secondOpinion.models[agent] }
            : undefined,
      })
      return [agent, entry] as const
    }).filter(([, kept]) => Object.keys(kept).length > 0),
  )
}

/** Pure lossless transformation: settled v16 `Config` -> `{ settings, overlay }`. */
export function migrateConfigPure(
  config: Config,
  catalog: Config = DEFAULT_CONFIG,
  migrationStamp?: { sha256: string; at: string },
): MigratedConfig {
  const stamp = migrationStamp ?? { sha256: "0".repeat(64), at: "1970-01-01T00:00:00.000Z" }
  const mode = secondOpinionModeOf(config)
  const overlay = compactObj({
    overlay: 1 as const,
    factory: "ql/standard" as const,
    migrated: {
      from: "config.json" as const,
      defaultsVersion: config.defaultsVersion,
      sha256: stamp.sha256,
      at: stamp.at,
    },
    parameters: {
      approvalCadence: config.gateMode,
      planHandover: config.planHandover,
      independentReview: config.independentReview.mode,
      designReview: config.designReview,
      secondOpinion: mode,
      securityScans: config.securityScans.mode,
      pullRequestWatch: config.pullRequests.watch,
      // Section B keys of ql/standard, derived from the same settings (restore reads the keys above).
      planApproval: config.gateMode === "two-gates" ? "ask" : "skip",
      finalApproval: config.gateMode === "autonomous" ? "skip" : "ask",
      sessionMode: config.planHandover === "fresh" ? "fresh" : "same",
      scanSecrets: true,
      scanDependencies: true,
      scanWorkflows: true,
      scanRiskyCode: true,
      sonar: true,
      pullRequest: "ready",
    },
    reviews: secondOpinionOverlay(config, mode),
    bindings: pruneObj(modelBindings(config, catalog)),
  }) as StandardOverlayDoc

  return { settings: migrateSettings(config), overlay }
}

/** Exact inverse of `migrateConfigPure` (the retired `secondOpinion.agent` reads as default). */
export function restoreConfigPure(input: MigratedConfig, catalog: Config = DEFAULT_CONFIG): Config {
  const { settings, overlay } = input
  const p = overlay.parameters ?? {}
  const approvalCadence = (p.approvalCadence ?? catalog.gateMode) as Config["gateMode"]
  const planHandover = (p.planHandover ?? catalog.planHandover) as Config["planHandover"]
  const independentReviewMode = (p.independentReview ??
    catalog.independentReview.mode) as Config["independentReview"]["mode"]
  const securityScansMode = (p.securityScans ??
    catalog.securityScans.mode) as Config["securityScans"]["mode"]
  const designReview = (p.designReview ?? catalog.designReview) as Config["designReview"]
  const secondOpinionMode = (p.secondOpinion ?? "off") as "off" | "auto" | "always"
  const pullRequestWatch = Boolean(p.pullRequestWatch ?? catalog.pullRequests.watch)

  const second = overlay.reviews?.["second-opinion"] ?? {}
  const bound = (agent: NativeAgent) => overlay.bindings?.[agent] ?? {}

  const base: Record<string, unknown> = {
    defaultsVersion: overlay.migrated?.defaultsVersion ?? CURRENT_DEFAULTS_VERSION,
  }
  for (const key of CARRIED_KEYS) {
    base[key] = structuredClone(settings[key])
  }

  return {
    ...(base as Pick<Config, "defaultsVersion" | (typeof CARRIED_KEYS)[number]>),
    pullRequests: { watch: pullRequestWatch },
    gateMode: approvalCadence,
    planHandover,
    models: Object.fromEntries(
      NATIVE_AGENTS.map((agent) => {
        const roles = settings.roles[agent]
        return [
          agent,
          {
            helpers: roles.helpers.model,
            judge: roles.reviewer.model,
            design: bound(agent).designReview?.model ?? roles.reviewer.model,
          },
        ]
      }),
    ) as Config["models"],
    independentReview: {
      enabled: independentReviewMode !== "off",
      mode: independentReviewMode,
    },
    securityScans: {
      enabled: securityScansMode !== "off",
      mode: securityScansMode,
      advisories: settings.advisories,
    },
    designReview,
    secondOpinion: {
      enabled: secondOpinionMode !== "off",
      plan: second.points?.plan ?? IMPLIED_SECOND_OPINION[secondOpinionMode],
      change: second.points?.change ?? IMPLIED_SECOND_OPINION[secondOpinionMode],
      models: Object.fromEntries(
        NATIVE_AGENTS.map((agent) => [
          agent,
          bound(agent).secondOpinion?.model ?? catalog.secondOpinion.models[agent],
        ]),
      ) as Config["secondOpinion"]["models"],
      agent: catalog.secondOpinion.agent,
      reviewers: Object.fromEntries(
        NATIVE_AGENTS.map((agent) => {
          const pair = second.pairing?.[agent]
          return [
            agent,
            pair
              ? {
                  agent: pair.agent as NativeAgent,
                  model: pair.model ?? "",
                }
              : { agent: "auto" as const, model: "" },
          ]
        }),
      ) as Config["secondOpinion"]["reviewers"],
    },
    planning: {
      lastStart: structuredClone(settings.launch.lastStart ?? null),
      defaults: {
        agent: settings.leads.plan,
        ...Object.fromEntries(
          NATIVE_AGENTS.map((agent) => [agent, { ...settings.roles[agent].planner }]),
        ),
      } as Config["planning"]["defaults"],
    },
    implement: {
      lastAgent: settings.launch.lastBuildAgent ?? "",
      defaults: {
        agent: settings.leads.build,
        ...Object.fromEntries(
          NATIVE_AGENTS.map((agent) => [
            agent,
            {
              orchestrator: settings.roles[agent].builder.model,
              builder: bound(agent).smallChange?.model ?? catalog.implement.defaults[agent].builder,
              subagents:
                bound(agent).subagents?.model ?? catalog.implement.defaults[agent].subagents,
              effort: settings.roles[agent].builder.effort,
            },
          ]),
        ),
      } as Config["implement"]["defaults"],
    },
  }
}
