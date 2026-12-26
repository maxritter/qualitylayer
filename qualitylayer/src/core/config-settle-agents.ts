// Settling what belongs to one agent: its launch defaults, its own settings, its helper models and the models added to it.

import type { NativeAgent } from "./agents/ids.ts"
import { customModelProblem, helpersTakeAliases, type StepAgent } from "./agents/model-values.ts"
import { AGENTS, agentRules, helperRoleProblem } from "./config-rules.ts"
import {
  ADDED_MODELS_MAX,
  type AgentSettings,
  type Config,
  DEFAULTS_AGENTS,
  type DefaultsAgent,
} from "./config-values.ts"

/** A defaults card's values that the file holds and may hold; the rest are the base's. */
export function settleDefaults<T extends Record<string, unknown>>(
  base: { agent: DefaultsAgent } & Record<StepAgent, T>,
  next: { agent: DefaultsAgent } & Record<StepAgent, T>,
  checks: Record<keyof T, (agent: StepAgent, v: unknown) => boolean>,
): { agent: DefaultsAgent } & Record<StepAgent, T> {
  const out = {
    agent: DEFAULTS_AGENTS.includes(next.agent) ? next.agent : base.agent,
  } as { agent: DefaultsAgent } & Record<StepAgent, T>
  for (const agent of AGENTS) {
    const values: Record<string, unknown> = {}
    for (const key of Object.keys(checks) as (keyof T & string)[])
      values[key] = checks[key](agent, next[agent][key]) ? next[agent][key] : base[agent][key]
    out[agent] = values as T
  }
  return out
}

/** One agent's settings: the file's value for each key it may hold, else the base's. */
export function settleAgent(
  agent: NativeAgent,
  base: AgentSettings,
  next: AgentSettings,
): AgentSettings {
  const rules = agentRules(agent)
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(rules) as (keyof AgentSettings)[])
    out[key] = rules[key](next[key]) === null ? next[key] : base[key]
  return out as AgentSettings
}

const HELPER_ROLES = ["helpers", "judge", "design"] as const

/**
 * The helper and review models: for an agent whose subagents take only aliases (Claude Code), one
 * they cannot run (an old setting's full or added id) reads as the base's; any other agent's stay.
 */
export function settleHelperModels(
  base: Config["models"],
  next: Config["models"],
): Config["models"] {
  const out = { ...next }
  for (const agent of AGENTS) {
    if (!helpersTakeAliases(agent)) continue
    const held = next[agent]
    out[agent] = Object.fromEntries(
      HELPER_ROLES.map((role) => [
        role,
        helperRoleProblem(agent, role, held[role], {}) === null ? held[role] : base[agent][role],
      ]),
    ) as Config["models"][StepAgent]
  }
  return out
}

/** One agent's added model ids: those it can take, once each, in order, at most `ADDED_MODELS_MAX`. */
export function settleAdded(agent: StepAgent, held: unknown): string[] {
  if (!Array.isArray(held)) return []
  const kept = held.filter(
    (id): id is string => typeof id === "string" && customModelProblem(agent, id) === null,
  )
  return [...new Set(kept)].slice(0, ADDED_MODELS_MAX)
}
