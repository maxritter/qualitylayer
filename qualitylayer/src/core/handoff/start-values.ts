// How a build starts, as plain values: the setup the Implement start opens with (your Build
// defaults) and the model and effort the build's helpers run at. No file access, so the App page
// imports it; start.ts records the choice on the task.

import { isNativeAgent, type NativeAgent } from "../agents/ids.ts"
import {
  AGENT_OWN,
  canSetBuildWorkers,
  customModelProblem,
  hasCustomModel,
  orchestratorModels,
} from "../agents/model-values.ts"
import {
  type Config,
  DEFAULTS_EFFORTS,
  type DefaultsEffort,
  type EffortChoice,
  SESSION_MODEL,
} from "../config-values.ts"
import type { HelperRole } from "../scaling.ts"

export type StartAgent = NativeAgent | "other"
export type StartEffort = EffortChoice
export type StartWhere = "here" | "new" | "worktree"

export const START_EFFORTS: DefaultsEffort[] = DEFAULTS_EFFORTS
export const START_WHERE: StartWhere[] = ["here", "new"]

/**
 * The agent a build starts on, for Start the build and the fresh handover alike: the planner's
 * agent, then Build defaults' agent, then the agent the last build used; the first one `usable`
 * accepts. Null when none is.
 */
export function buildAgentOf(
  planner: string | undefined,
  config: Pick<Config, "implement">,
  usable: (agent: StartAgent) => boolean,
): StartAgent | null {
  const order = [planner, config.implement.defaults.agent, config.implement.lastAgent]
  return (
    order.find(
      (agent): agent is StartAgent => (agent === "other" || isNativeAgent(agent)) && usable(agent),
    ) ?? null
  )
}

/** What the person chose: where the build runs and how. */
export type StartChoice = {
  answers?: "app" | "terminal"
  agent: StartAgent
  /** The build session's model. */
  model: string
  /** Native subagent default for this build; "" keeps the agent's setting. */
  workers: string
  /** One effort for the session and its subagents; independent review keeps its own. */
  effort: StartEffort
  fastMode?: boolean
  where: StartWhere
}

/** The start the person copied, as recorded on the task. */
export type StartRecord = {
  answers?: "app" | "terminal"
  agent: StartAgent
  /** The session's model; null for another agent, which picks its own. */
  orchestrator: string | null
  /** Native subagent default for this build; "" keeps the agent's setting. */
  workers: string | null
  /** Null for another agent: its helpers keep the defaults. */
  effort: StartEffort | null
  where: StartWhere
  /** The planner session the person chose in the App (`keyOf`), for a build here; with `gate`. */
  session?: string
  /** The Plan gate this choice belongs to: a route from an earlier gate starts nothing. */
  gate?: string
  /** The person chose Compact first: the planner ends its turn with the compact advice. */
  compact?: boolean
  at: number
}

/** The models offered for the build session, the most capable first. */
export function sessionModels(agent: StartAgent): { id: string; name: string }[] {
  return agent === "other" ? [] : orchestratorModels(agent)
}

/**
 * Whether the session may run on `model`: one of the models offered, or, for an agent that takes
 * ids of its own, one the person typed in an Add a model field.
 */
export function acceptsModel(agent: StartAgent, offered: { id: string }[], model: string): boolean {
  if (agent !== "other" && model === AGENT_OWN) return true
  if (offered.some((m) => m.id === model)) return true
  return agent !== "other" && hasCustomModel(agent) && customModelProblem(agent, model) === null
}

/**
 * The start a config's Build defaults make for one agent: the build session's model (the
 * small-change one for a small change); the native subagent default from Build defaults unless
 * `workers` names another. A build the App starts always runs in a new session.
 */
export function startDefaults(
  config: Pick<Config, "implement" | "models">,
  agent: StartAgent,
  small: boolean,
  workers?: string,
): StartChoice {
  if (agent === "other") return { agent, model: "", workers: "", effort: "high", where: "new" }
  const defaults = config.implement.defaults[agent]
  const picked = workers ?? defaults.subagents
  const crew = canSetBuildWorkers(agent) && picked !== SESSION_MODEL ? picked : AGENT_OWN
  return {
    agent,
    model: small ? defaults.builder : defaults.orchestrator,
    workers: crew,
    effort: defaults.effort,
    where: "new",
  }
}

const REVIEW_ROLES: ReadonlySet<HelperRole> = new Set([
  "judge",
  "plan-review",
  "security",
  "stage-review",
  "artifact-check",
])

/** High for a review, Medium for bounded work including acceptance shares. */
export function helperEffort(role: HelperRole, acceptanceShare = false): "high" | "medium" {
  if (acceptanceShare) return "medium"
  return REVIEW_ROLES.has(role) ? "high" : "medium"
}
