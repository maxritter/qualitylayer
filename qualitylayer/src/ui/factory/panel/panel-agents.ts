// Who works in a stage: the agent this computer gives each role, and the few workers a factory or
// QualityLayer picks another one for.
import { AGENT_NAMES, type NativeAgent } from "../../../core/agents/ids.ts"
import { AGENT_OWN_NAME, modelName } from "../../../core/agents/model-values.ts"
import type { Config, EffortChoice } from "../../../core/config-values.ts"
import { roleAgent, roleModel } from "../../../core/factory/role-agent.ts"
import { AGENT_CAPABILITIES } from "../../../core/run/launch-spec.ts"
import type {
  FactoryRoleId,
  FactorySpec,
  FactoryStageDef,
  LocalRoleBinding,
} from "../../../factory-contracts.ts"
import { FACTORY_ROLES } from "../../../factory-contracts.ts"
import { effortName } from "../../settings/Defaults.tsx"
import { bindingAgent, bindingProblem, roleName, runsWithoutAgent } from "../factory-words.ts"
import { reviewsOn, stagesOf } from "./panel-rows.ts"

export type AgentLine = {
  name: string
  role: FactoryRoleId | null
  agent: NativeAgent | null
  model: string
  effort: EffortChoice
  /** Why the agent cannot take the role, in words. */
  problem: string | null
  notes: readonly string[]
  /** The person can give the role to another agent here. */
  changes: boolean
}

const asRole = (id: string | undefined): FactoryRoleId | null =>
  FACTORY_ROLES.find((role) => role === id) ?? null

type Computer = {
  config: Config | null
  installed: readonly NativeAgent[]
  bindings: readonly LocalRoleBinding[]
}

const FIXED: Readonly<Record<LocalRoleBinding["source"], string>> = {
  pin: "Set by this factory",
  "local-override": "Set for this factory on this computer",
  fallback: "Stands in, as this factory says",
  launch: "Chosen when the task started",
  settings: "Another model maker than the Builder's",
}

function notesOf(binding: LocalRoleBinding | undefined): string[] {
  if (!binding) return []
  const { standsInFor, status } = binding
  return [
    ...(standsInFor ? [`Standing in for ${AGENT_NAMES[standsInFor]}`] : []),
    ...(status === "degraded-same-family" ? ["Same model maker as the Builder"] : []),
  ]
}

/** What the settings give a role; null before they are read. */
function chosenFor({ config, installed }: Computer, role: FactoryRoleId) {
  if (!config) return null
  const { agent } = roleAgent(config, role, installed)
  return agent ? { agent, ...roleModel(config, agent, role) } : null
}

/** The line of a role, read from the settings so a choice shows at once. */
function roleLine(computer: Computer, role: FactoryRoleId, binding?: LocalRoleBinding): AgentLine {
  const chosen = chosenFor(computer, role)
  const problem = binding ? bindingProblem(binding) : null
  const said = binding && problem ? `${bindingAgent(binding) ?? "No agent"} is ${problem}` : null
  return {
    name: roleName(role),
    role,
    agent: chosen?.agent ?? binding?.resolvedAgent ?? null,
    model: chosen?.model ?? binding?.resolvedModel ?? "",
    effort: chosen?.effort ?? binding?.resolvedEffort ?? "high",
    problem: said ?? (chosen || binding?.resolvedAgent ? null : "No agent on this computer"),
    notes: notesOf(binding),
    changes: computer.config !== null,
  }
}

/** A review that must not come from the Builder's model maker: QualityLayer picks its agent. */
const needsOtherMaker = ({ reviews }: FactorySpec, worker: string): boolean =>
  Object.values(reviews).some(
    (review) => review.worker === worker && review.familyConstraint === "different-family",
  )

function workerLine(computer: Computer, spec: FactorySpec, binding: LocalRoleBinding): AgentLine {
  const { role = null, source, workerId, standsInFor } = binding
  const { resolvedAgent, resolvedModel, resolvedEffort } = binding
  const chosen = role ? chosenFor(computer, role)?.agent : undefined
  const picked = needsOtherMaker(spec, workerId) && !standsInFor
  const other = picked && resolvedAgent !== null && chosen !== resolvedAgent
  if (role && source === "settings" && !other) return roleLine(computer, role, binding)
  const notes = notesOf(binding)
  return {
    name: roleName(workerId),
    role: null,
    agent: resolvedAgent,
    model: resolvedModel,
    effort: resolvedEffort,
    problem: bindingProblem(binding),
    notes: notes.length > 0 ? notes : [FIXED[source]],
    changes: false,
  }
}

const lineOf = (computer: Computer, spec: FactorySpec, worker: string): AgentLine | null => {
  const binding = computer.bindings.find(({ workerId }) => workerId === worker)
  if (binding) return workerLine(computer, spec, binding)
  const role = asRole(worker) ?? asRole(spec.workers?.[worker]?.uses)
  return role ? roleLine(computer, role) : null
}

/** One line a role: a role with the same agent twice stands once. */
function once(lines: readonly (AgentLine | null)[]): AgentLine[] {
  const seen = new Map<string, AgentLine>()
  for (const line of lines) if (line && !seen.has(line.name)) seen.set(line.name, line)
  const rank = ({ role }: AgentLine) => (role ? FACTORY_ROLES.indexOf(role) : FACTORY_ROLES.length)
  return [...seen.values()].sort((a, b) => rank(a) - rank(b))
}

const workersOf = (spec: FactorySpec, stage: FactoryStageDef): string[] => [
  ...(runsWithoutAgent(stage) ? [] : [stage.usesOverride ?? stage.worker]),
  ...reviewsOn(spec, stage).flatMap((id) => spec.reviews[id]?.worker ?? []),
]

export function agentLines(
  computer: Computer,
  spec: FactorySpec,
  stage: FactoryStageDef | null,
): AgentLine[] {
  const stages = stage ? [stage] : stagesOf(spec)
  const workers = new Set(stages.flatMap((each) => workersOf(spec, each)))
  return once([...workers].map((worker) => lineOf(computer, spec, worker)))
}

/** The agent, its model and its effort; an effort that is part of the model's name is not said twice. */
export function agentWords({ agent, model, effort }: AgentLine): string {
  if (!agent) return ""
  const inModel = AGENT_CAPABILITIES[agent].effort === "in-model"
  return [
    ...new Set([
      AGENT_NAMES[agent],
      model ? modelName(agent, model) : AGENT_OWN_NAME,
      ...(inModel ? [] : [effortName(effort)]),
    ]),
  ].join(" · ")
}
