// Machine role defaults (`ql/planner`, `ql/builder`, `ql/reviewer`, `ql/fast`) and preserved
// compatibility helpers (`MODEL_ROLES`, `modelRolesOf`, `modelRolesPatch`).

import { CodeXmlIcon, type LucideIcon, NetworkIcon, ScaleIcon, ZapIcon } from "lucide-react"
import { AGENT_NAMES, type NativeAgent } from "../../core/agents/ids.ts"
import { modelKind, modelName } from "../../core/agents/model-values.ts"
import {
  type Config,
  DEFAULT_CONFIG,
  DEFAULTS_EFFORTS,
  type DefaultsEffort,
  type EffortChoice,
  SESSION_MODEL,
} from "../../core/config-values.ts"
import {
  FACTORY_ROLES,
  type FactoryRoleId,
  type WorkerBindingSpec,
} from "../../factory-contracts.ts"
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

type RoleSlot = { model: string; effort: EffortChoice }

const readSlot = (config: Config, agent: NativeAgent, roleId: FactoryRoleId): RoleSlot => {
  switch (roleId) {
    case "ql/planner":
      return {
        model: config.planning.defaults[agent].model,
        effort: config.planning.defaults[agent].effort,
      }
    case "ql/builder":
      return {
        model: config.implement.defaults[agent].orchestrator,
        effort: config.implement.defaults[agent].effort,
      }
    case "ql/reviewer":
      return { model: config.models[agent].judge, effort: "" }
    case "ql/fast":
      return { model: config.implement.defaults[agent].builder, effort: "" }
  }
}

const isDefaultsEffort = (value: string | undefined): value is DefaultsEffort =>
  value !== undefined && (DEFAULTS_EFFORTS as readonly string[]).includes(value)

function factoryRoleEntry(
  agent: NativeAgent,
  model: string,
  effort: EffortChoice,
): WorkerBindingSpec {
  return {
    agent,
    model,
    ...(isDefaultsEffort(effort) ? { effort } : {}),
  }
}

export function machineRoleBinding(
  config: Config,
  agent: NativeAgent,
  roleId: FactoryRoleId,
): MachineRoleBinding {
  const cur = readSlot(config, agent, roleId)
  const def = readSlot(DEFAULT_CONFIG, agent, roleId)
  const override = config.factoryRoles?.[roleId]
  const useOverride = override?.agent === agent
  const model = useOverride && override.model !== undefined ? override.model : cur.model
  const effort = useOverride && override.effort !== undefined ? override.effort : cur.effort
  return {
    model,
    effort,
    recommendedModel: def.model,
    recommendedEffort: def.effort,
    changed: model !== def.model || effort !== def.effort,
  }
}

function legacyRolePatch(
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

/**
 * Writes edits to both the legacy slot AND `factoryRoles[roleId]` when that role currently binds
 * this agent, keeping reader and writer strictly synchronized so saved edits never snap back.
 */
export function machineRolePatch(
  config: Config,
  agent: NativeAgent,
  roleId: FactoryRoleId,
  patch: { model?: string; effort?: EffortChoice },
) {
  const base = legacyRolePatch(agent, roleId, patch)
  const override = config.factoryRoles?.[roleId]
  if (override?.agent !== agent) return base
  const cur = machineRoleBinding(config, agent, roleId)
  const nextModel = patch.model ?? cur.model
  const nextEffort = patch.effort ?? cur.effort
  return {
    ...base,
    factoryRoles: {
      [roleId]: factoryRoleEntry(agent, nextModel, nextEffort),
    },
  }
}

export function resetMachineRolesPatch(config: Config, agent: NativeAgent) {
  const factoryRoles: Partial<Record<FactoryRoleId, WorkerBindingSpec>> = {}
  for (const roleId of FACTORY_ROLES) {
    if (config.factoryRoles?.[roleId]?.agent === agent) {
      const def = readSlot(DEFAULT_CONFIG, agent, roleId)
      factoryRoles[roleId] = factoryRoleEntry(agent, def.model, def.effort)
    }
  }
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
    ...(Object.keys(factoryRoles).length > 0 ? { factoryRoles } : {}),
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
      where: "Factories › Standard",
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
