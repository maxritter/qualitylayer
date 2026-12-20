// Machine role defaults (`ql/planner`, `ql/builder`, `ql/reviewer`, `ql/fast`) and preserved
// compatibility helpers (`MODEL_ROLES`, `modelRolesOf`, `modelRolesPatch`).

import { CodeXmlIcon, type LucideIcon, NetworkIcon, ScaleIcon, ZapIcon } from "lucide-react"
import { AGENT_NAMES, type NativeAgent } from "../../core/agents/ids.ts"
import { modelKind, modelName } from "../../core/agents/model-values.ts"
import {
  type Config,
  DEFAULT_CONFIG,
  type EffortChoice,
  SESSION_MODEL,
} from "../../core/config-values.ts"
import { FACTORY_ROLES, type FactoryRoleId } from "../../factory-contracts.ts"
import { secondOpinionOf } from "./second-opinion.ts"

export const MODEL_ROLES = [
  { id: "planning", label: "Plan" },
  { id: "full", label: "Implement · full task" },
  { id: "small", label: "Implement · small change" },
  { id: "helpers", label: "QualityLayer helpers" },
  { id: "subagents", label: "Implement subagents" },
] as const
export type ModelRole = (typeof MODEL_ROLES)[number]["id"]
export type ModelRoles = Record<ModelRole, string>

export function modelRolesOf(config: Config, agent: NativeAgent): ModelRoles {
  const build = config.implement.defaults[agent]
  return {
    planning: config.planning.defaults[agent].model,
    full: build.orchestrator,
    small: build.builder,
    helpers: config.models[agent].helpers,
    subagents: build.subagents,
  }
}

/** A role save changes only the fields the person edited. */
export function modelRolesPatch(agent: NativeAgent, roles: Partial<ModelRoles>) {
  const build = Object.fromEntries(
    (
      [
        ["full", "orchestrator"],
        ["small", "builder"],
        ["subagents", "subagents"],
      ] as const
    )
      .filter(([role]) => roles[role] !== undefined)
      .map(([role, field]) => [field, roles[role]]),
  )
  return {
    ...(roles.planning !== undefined
      ? { planning: { defaults: { [agent]: { model: roles.planning } } } }
      : {}),
    ...(Object.keys(build).length ? { implement: { defaults: { [agent]: build } } } : {}),
    ...(roles.helpers !== undefined ? { models: { [agent]: { helpers: roles.helpers } } } : {}),
  }
}

// ---------------------------------------------------------------------------
// v16 Machine Role Defaults
// ---------------------------------------------------------------------------

export type MachineRoleMeta = {
  id: FactoryRoleId
  label: string
  hint: string
  icon: LucideIcon
  hasEffort: boolean
}

export const MACHINE_ROLES: readonly MachineRoleMeta[] = [
  {
    id: "ql/planner",
    label: "Planner",
    hint: "Reads the request and drafts Plans.",
    icon: NetworkIcon,
    hasEffort: true,
  },
  {
    id: "ql/builder",
    label: "Builder",
    hint: "Leads full task builds and fixes.",
    icon: CodeXmlIcon,
    hasEffort: true,
  },
  {
    id: "ql/reviewer",
    label: "Reviewer",
    hint: "Runs independent and security reviews.",
    icon: ScaleIcon,
    hasEffort: false,
  },
  {
    id: "ql/fast",
    label: "Fast",
    hint: "Handles small changes and quick checks.",
    icon: ZapIcon,
    hasEffort: false,
  },
] as const

export { FACTORY_ROLES }

export type MachineRoleBinding = {
  model: string
  effort: EffortChoice
  recommendedModel: string
  recommendedEffort: EffortChoice
  changed: boolean
}

export function machineRoleBinding(
  config: Config,
  agent: NativeAgent,
  roleId: FactoryRoleId,
): MachineRoleBinding {
  const override = config.factoryRoles?.[roleId]
  const matchesOverride = override?.agent === agent
  if (roleId === "ql/planner") {
    const cur = config.planning.defaults[agent]
    const def = DEFAULT_CONFIG.planning.defaults[agent]
    const model = matchesOverride && override.model !== undefined ? override.model : cur.model
    const effort = matchesOverride && override.effort !== undefined ? override.effort : cur.effort
    return {
      model,
      effort,
      recommendedModel: def.model,
      recommendedEffort: def.effort,
      changed: model !== def.model || effort !== def.effort,
    }
  }
  if (roleId === "ql/builder") {
    const cur = config.implement.defaults[agent]
    const def = DEFAULT_CONFIG.implement.defaults[agent]
    const model =
      matchesOverride && override.model !== undefined ? override.model : cur.orchestrator
    const effort = matchesOverride && override.effort !== undefined ? override.effort : cur.effort
    return {
      model,
      effort,
      recommendedModel: def.orchestrator,
      recommendedEffort: def.effort,
      changed: model !== def.orchestrator || effort !== def.effort,
    }
  }
  if (roleId === "ql/reviewer") {
    const model =
      matchesOverride && override.model !== undefined ? override.model : config.models[agent].judge
    const def = DEFAULT_CONFIG.models[agent].judge
    return {
      model,
      effort: "",
      recommendedModel: def,
      recommendedEffort: "",
      changed: model !== def,
    }
  }
  // ql/fast
  const model =
    matchesOverride && override.model !== undefined
      ? override.model
      : config.implement.defaults[agent].builder
  const def = DEFAULT_CONFIG.implement.defaults[agent].builder
  return {
    model,
    effort: "",
    recommendedModel: def,
    recommendedEffort: "",
    changed: model !== def,
  }
}

export function machineRolePatch(
  agent: NativeAgent,
  roleId: FactoryRoleId,
  patch: { model?: string; effort?: EffortChoice },
) {
  if (roleId === "ql/planner") {
    return {
      planning: {
        defaults: {
          [agent]: {
            ...(patch.model !== undefined ? { model: patch.model } : {}),
            ...(patch.effort !== undefined ? { effort: patch.effort } : {}),
          },
        },
      },
    }
  }
  if (roleId === "ql/builder") {
    return {
      implement: {
        defaults: {
          [agent]: {
            ...(patch.model !== undefined ? { orchestrator: patch.model } : {}),
            ...(patch.effort !== undefined ? { effort: patch.effort } : {}),
          },
        },
      },
    }
  }
  if (roleId === "ql/reviewer") {
    return { models: { [agent]: { judge: patch.model } } }
  }
  return { implement: { defaults: { [agent]: { builder: patch.model } } } }
}

export function resetMachineRolesPatch(agent: NativeAgent) {
  return {
    planning: {
      defaults: {
        [agent]: {
          model: DEFAULT_CONFIG.planning.defaults[agent].model,
          effort: DEFAULT_CONFIG.planning.defaults[agent].effort,
        },
      },
    },
    implement: {
      defaults: {
        [agent]: {
          orchestrator: DEFAULT_CONFIG.implement.defaults[agent].orchestrator,
          builder: DEFAULT_CONFIG.implement.defaults[agent].builder,
          effort: DEFAULT_CONFIG.implement.defaults[agent].effort,
        },
      },
    },
    models: {
      [agent]: {
        judge: DEFAULT_CONFIG.models[agent].judge,
      },
    },
  }
}

export type CustomRoleException = {
  id: string
  label: string
  detail: string
  where: string
}

/**
 * Surfaces legacy per-agent pairings and secondary overrides that cannot flatten into the 4
 * machine roles without losing user intent. Read-only here; move them into a factory when ready.
 */
export function customPairingExceptions(
  config: Config,
  agent: NativeAgent,
  here: readonly NativeAgent[],
): CustomRoleException[] {
  const out: CustomRoleException[] = []
  const second = secondOpinionOf(config, agent, here)
  if (second?.changed) {
    out.push({
      id: `second-opinion:${agent}`,
      label: "Second opinion pairing",
      detail: `${AGENT_NAMES[agent]} → ${AGENT_NAMES[second.agent]} (${second.label})`,
      where: "Factories › ql/standard",
    })
  }
  const design = config.models[agent].design
  if (design !== DEFAULT_CONFIG.models[agent].design) {
    out.push({
      id: `design:${agent}`,
      label: "Design review model",
      detail: `${AGENT_NAMES[agent]} · ${modelName(agent, design)}`,
      where: "standard.override.yaml",
    })
  }
  const helpers = config.models[agent].helpers
  if (helpers !== DEFAULT_CONFIG.models[agent].helpers) {
    out.push({
      id: `helpers:${agent}`,
      label: "Helper model",
      detail:
        helpers === SESSION_MODEL
          ? "This session (no subagents)"
          : `${AGENT_NAMES[agent]} · ${modelName(agent, helpers)}`,
      where: "standard.override.yaml",
    })
  }
  const subagents = config.implement.defaults[agent].subagents
  if (subagents !== DEFAULT_CONFIG.implement.defaults[agent].subagents) {
    out.push({
      id: `subagents:${agent}`,
      label: "Build subagents model",
      detail: `${AGENT_NAMES[agent]} · ${modelName(agent, subagents)}`,
      where: "standard.override.yaml",
    })
  }
  if (modelKind(agent, config.models[agent].judge) === "added") {
    out.push({
      id: `custom-judge:${agent}`,
      label: "Custom reviewer model",
      detail: config.models[agent].judge,
      where: "Added by you",
    })
  }
  return out
}
