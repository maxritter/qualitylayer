// Shared config validation rules, field predicates and per-agent rule builders.

import { configDirVariable } from "./agents/config-dir.ts"
import {
  AGENT_NAMES,
  isNativeAgent,
  NATIVE_AGENTS,
  type NativeAgent,
  validModelId,
} from "./agents/ids.ts"
import {
  AGENT_OWN,
  addModelRule,
  builderModels,
  canSetBuildWorkers,
  customModelProblem,
  hasCustomModel,
  helperRoleModels,
  helpersTakeAliases,
  nativeModelIds,
  orchestratorModels,
  orderedModels,
  planModels,
  type StepAgent,
  stepModels,
} from "./agents/model-values.ts"
import {
  ADDED_MODELS_MAX,
  type AgentSettings,
  ANSWERS,
  type BuildDefaults,
  DEFAULTS_EFFORTS,
  DESIGN_REVIEW_INPUTS,
  type DefaultsEffort,
  IDLE_STOPS,
  type IdleStop,
  ON_QUIT,
  type PlanningDefaults,
  type PlanningLaunch,
  planningLaunchOf,
  RUN_PERMISSIONS,
  SESSION_MODEL,
  type TerminalShell,
  TYPE_FROM,
  UPDATE_CHANNELS,
  type UpdateChannel,
  validOtherAgentArgs as validArgs,
  validAbsolutePath as validPath,
} from "./config-values.ts"
import { AGENT_CAPABILITIES, bypassArgsIn, permissionModes } from "./run/launch-spec.ts"

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export const AGENTS: readonly StepAgent[] = NATIVE_AGENTS

/** The model ids the person added for each agent, as the settings hold them. */
export type Added = Partial<Record<StepAgent, readonly string[]>>

export const holds = (added: Added, agent: StepAgent, model: unknown): boolean =>
  typeof model === "string" && (added[agent] ?? []).includes(model)

/** Whether a setting may name `model` for `agent`: its own id, one the catalog lists, or one the person added. */
export const offered = (agent: StepAgent, model: unknown, added: Added): boolean => {
  if (model === SESSION_MODEL || !validModelId(agent, model)) return false
  return (
    nativeModelIds(agent) ||
    stepModels(agent).some((m) => m.id === model) ||
    holds(added, agent, model)
  )
}

/**
 * Why a helpers, judge or design setting may not name `model` for `agent`, or null: an agent whose
 * subagents take only aliases (Claude Code) takes only those; any other takes what `offered` takes.
 * `session` is a helpers choice only.
 */
export function helperRoleProblem(
  agent: StepAgent,
  role: "helpers" | "judge" | "design",
  model: unknown,
  added: Added,
): string | null {
  if (role === "helpers" && model === SESSION_MODEL) return null
  if (!helpersTakeAliases(agent))
    return offered(agent, model, added) ? null : `${String(model)} is not a model ${agent} offers`
  const aliases = orderedModels(agent, helperRoleModels(agent)).map((m) => m.id)
  return typeof model === "string" && aliases.includes(model)
    ? null
    : `models.${agent}.${role} must be ${oneOf(aliases)}: ${AGENT_NAMES[agent]}'s subagents take only these`
}

const inList = (list: { id: string }[], model: unknown): boolean =>
  typeof model === "string" && list.some((m) => m.id === model)

export const RUN_CHECKS = {
  answers: ANSWERS,
  perm: RUN_PERMISSIONS,
  onQuit: ON_QUIT,
  typeFrom: TYPE_FROM,
  designReview: DESIGN_REVIEW_INPUTS,
} as const

/**
 * The efforts a card may hold for an agent: the levels its entry in `agents.json` lists, or any
 * level for an agent whose effort is part of its model id (it has none of its own to list).
 */
export function effortsOf(agent: StepAgent): readonly string[] {
  const own = AGENT_CAPABILITIES[agent].efforts
  return own.length > 0 ? own : DEFAULTS_EFFORTS
}

/**
 * Whether a default may name `v` for `agent`: Agent’s settings (""), its own id, one listed for the
 * step, or one the person added.
 */
const modelOk = (agent: StepAgent, v: unknown, list: { id: string }[], added: Added): boolean =>
  v === AGENT_OWN ||
  (nativeModelIds(agent) ? validModelId(agent, v) : inList(list, v) || holds(added, agent, v))

/** Whether a default may name effort `v` for `agent`: Agent’s settings (""), or a level it lists. */
const effortOk = (agent: StepAgent, v: unknown): boolean =>
  v === AGENT_OWN || effortsOf(agent).includes(v as DefaultsEffort)

/** Each default a card holds, and whether a value is one it may take. */
export const planningChecks = (
  added: Added,
): Record<keyof PlanningDefaults, (agent: StepAgent, v: unknown) => boolean> => ({
  model: (agent, v) => modelOk(agent, v, planModels(agent), added),
  effort: effortOk,
})

/**
 * A last planning start, its model checked as a planning default is: one no longer offered
 * (retired from the catalog, missing from the agent's list) becomes that agent's planning default.
 */
export function usableLastStart(
  held: unknown,
  defaults: Record<StepAgent, PlanningDefaults>,
  added: Added,
): PlanningLaunch | null {
  const lastStart = planningLaunchOf(held)
  if (lastStart === null || !isNativeAgent(lastStart.agent) || lastStart.model === AGENT_OWN)
    return lastStart
  if (planningChecks(added).model(lastStart.agent, lastStart.model)) return lastStart
  return { ...lastStart, model: defaults[lastStart.agent].model }
}

export const buildChecks = (
  added: Added,
): Record<keyof BuildDefaults, (agent: StepAgent, v: unknown) => boolean> => ({
  orchestrator: (agent, v) => modelOk(agent, v, orchestratorModels(agent), added),
  builder: (agent, v) => modelOk(agent, v, builderModels(agent), added),
  subagents: (agent, v) =>
    v === AGENT_OWN || (canSetBuildWorkers(agent) && modelOk(agent, v, stepModels(agent), added)),
  effort: effortOk,
})

/** What one key may hold: null, or why a value is refused. */
export type Rule = (value: unknown) => string | null
export const must = (ok: boolean, why: string): string | null => (ok ? null : why)
export const oneOf = (values: readonly string[]): string =>
  values.length === 1 ? (values[0] ?? "") : `${values.slice(0, -1).join(", ")} or ${values.at(-1)}`
export const ABSOLUTE = "must be an absolute path or empty"
export const ARGUMENTS = "must be an array of at most 128 strings without NUL characters"

/** Every native mode may be saved as the person's default. */
const startModes = (agent: NativeAgent): string[] => [
  "own",
  ...permissionModes(agent).map((mode) => mode.id),
]

/** The keys of an agent's settings: the folder only for an agent that has a way to be moved. */
export function agentRules(agent: NativeAgent): Record<keyof AgentSettings, Rule> {
  const at = `agents.${agent}`
  return {
    enabled: (v) => must(typeof v === "boolean", `${at}.enabled must be true or false`),
    command: (v) => must(validPath(v), `${at}.command ${ABSOLUTE}`),
    args: (v) =>
      must(validArgs(v), `${at}.args ${ARGUMENTS}`) ??
      must(
        bypassArgsIn(agent, v as string[]).length === 0,
        `${at}.args may not carry the flags of Bypass mode (${bypassArgsIn(agent, v as string[]).join(", ")}); Bypass is chosen in a run, where it asks you to confirm`,
      ),
    permMode: (v) =>
      must(
        v === "" || startModes(agent).includes(v as string),
        `${at}.permMode must be ${startModes(agent).length ? `${oneOf(startModes(agent))} or empty` : "empty: it has no mode to start in"}`,
      ),
    configDir: (v) =>
      must(validPath(v), `${at}.configDir ${ABSOLUTE}`) ??
      must(
        v === "" || configDirVariable(agent) !== null,
        `${AGENT_NAMES[agent]} has no setting that moves its folder`,
      ),
  }
}

export const SHELL_RULES: Record<keyof TerminalShell, Rule> = {
  program: (v) => must(validPath(v), `terminal.shell.program ${ABSOLUTE}`),
  args: (v) => must(validArgs(v), `terminal.shell.args ${ARGUMENTS}`),
}

/** Why `value` must be refused: not an object, a key outside `rules`, or a value its rule refuses. */
export function refuseKeys(
  path: string,
  value: unknown,
  rules: Record<string, Rule>,
): string | null {
  if (!isRecord(value)) return `${path} must be an object`
  for (const [key, held] of Object.entries(value)) {
    const rule = Object.hasOwn(rules, key) ? rules[key] : undefined
    const why = rule === undefined ? `${path}.${key} is not a setting` : rule(held)
    if (why !== null) return why
  }
  return null
}

/**
 * What one agent's added ids may be: a short list of ids it can take. An agent that takes none keeps
 * the empty list the config reads back, so the settings a person saved are accepted as they were
 * read; it takes no ids.
 */
function addedRule(agent: NativeAgent): Rule {
  return (ids) => {
    if (!hasCustomModel(agent))
      return Array.isArray(ids) && ids.length === 0
        ? null
        : `${AGENT_NAMES[agent]} takes no model ids of its own`
    if (!Array.isArray(ids) || ids.length > ADDED_MODELS_MAX)
      return `addedModels.${agent} must be a list of at most ${ADDED_MODELS_MAX} model ids`
    const bad = ids.find((id) => typeof id !== "string" || customModelProblem(agent, id) !== null)
    return bad === undefined
      ? null
      : `${String(bad)} is not a model id ${AGENT_NAMES[agent]} takes: ${addModelRule(agent)}`
  }
}

/** Sections of one level whose keys are all checked here; the rest is `refuseShape`'s. */
export const SECTION_RULES: Record<string, Record<string, Rule>> = {
  addedModels: Object.fromEntries(NATIVE_AGENTS.map((agent) => [agent, addedRule(agent)])),
  terminal: { shell: (v) => refuseKeys("terminal.shell", v, SHELL_RULES) },
  sessions: {
    idleStop: (v) =>
      must(IDLE_STOPS.includes(v as IdleStop), `sessions.idleStop must be ${oneOf(IDLE_STOPS)}`),
  },
  updates: {
    channel: (v) =>
      must(
        UPDATE_CHANNELS.includes(v as UpdateChannel),
        `updates.channel must be ${oneOf(UPDATE_CHANNELS)}`,
      ),
  },
}

/** The ids the person has added once a patch is applied: those held, with the patch's own for each agent it names. */
export function addedAfter(held: Added, patch: unknown): Added {
  const own = isRecord(patch) && isRecord(patch.addedModels) ? patch.addedModels : {}
  const out: Added = { ...held }
  for (const [agent, ids] of Object.entries(own))
    if (isNativeAgent(agent) && Array.isArray(ids))
      out[agent] = ids.filter((id) => typeof id === "string")
  return out
}
