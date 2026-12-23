// Which agent takes a factory role on this computer: the one the person chose for it, else one that is
// installed and turned on, their default agent first. Settings › Models and the readiness check of a
// factory both read it here, so they name the same agent.
import type { FactoryRoleId } from "../../factory-contracts.ts"
import { isNativeAgent, NATIVE_AGENTS, type NativeAgent } from "../agents/ids.ts"
import type { Config, EffortChoice } from "../config-values.ts"

export type RoleAgent = {
  /** null when nobody chose one and no agent can start here. */
  agent: NativeAgent | null
  /** The person chose this agent for the role; it stays until they choose another. */
  chosen: boolean
  /** The chosen agent is not installed or is turned off. */
  missing: boolean
}

export function roleAgent(
  config: Pick<Config, "agents" | "factoryRoles" | "planning" | "implement">,
  role: FactoryRoleId,
  installed: Iterable<NativeAgent>,
): RoleAgent {
  const here = new Set([...installed].filter((agent) => config.agents[agent].enabled))
  const chosen = config.factoryRoles?.[role]?.agent
  if (chosen) return { agent: chosen, chosen: true, missing: !here.has(chosen) }
  const plan = config.planning.defaults.agent
  const build = config.implement.defaults.agent
  const wanted = role === "ql/planner" ? [plan, build] : [build, plan]
  const agent = [...wanted, ...NATIVE_AGENTS].find((id) => isNativeAgent(id) && here.has(id))
  return { agent: isNativeAgent(agent) ? agent : null, chosen: false, missing: false }
}

/**
 * The model and effort a role runs on in one agent, for Settings › Models and every factory. Fast is the
 * small-change model with the build's effort, so a small change, Settings and a factory agree. Only an
 * effort for Reviewer or Fast, which have no field of their own, is kept with the role's agent.
 */
export function roleModel(
  config: Pick<Config, "factoryRoles" | "planning" | "implement" | "models">,
  agent: NativeAgent,
  role: FactoryRoleId,
): { model: string; effort: EffortChoice } {
  const plan = config.planning.defaults[agent]
  if (role === "ql/planner") return { model: plan.model, effort: plan.effort }
  const build = config.implement.defaults[agent]
  if (role === "ql/builder") return { model: build.orchestrator, effort: build.effort }
  const chosen = config.factoryRoles?.[role]
  const effort = chosen?.agent === agent ? chosen.effort : undefined
  return role === "ql/reviewer"
    ? { model: config.models[agent].judge, effort: effort ?? "high" }
    : { model: build.builder, effort: effort ?? build.effort }
}
