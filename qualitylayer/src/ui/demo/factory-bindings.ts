// Who works in a factory on the demo computer: each role as this session's settings give it, so a
// choice made in the panel or in Settings shows in both.
import { type Config, DEFAULT_CONFIG } from "../../core/config-values.ts"
import { roleAgent, roleModel } from "../../core/factory/role-agent.ts"
import { FACTORY_ROLES, type FactorySpec, type LocalRoleBinding } from "../../factory-contracts.ts"
import { availableLaunchAgents } from "../run/launch-agents.ts"
import { demoSubagents } from "./api-config.ts"

let settings: Config = DEFAULT_CONFIG
/** The demo's settings, told with every change of them. */
export const tellDemoFactories = (config: Config): void => {
  settings = config
}

const SECOND = { agent: "codex", model: "gpt-6.3-astra", effort: "high" } as const

/** Every worker takes its role's agent; a second opinion takes another maker's. */
function bindingOf({ id, uses, workerRole }: FactorySpec["workers"][string]): LocalRoleBinding {
  const second = id.includes("opinion")
  const role = FACTORY_ROLES.find((each) => each === uses) ?? "ql/builder"
  const chosen = roleAgent(settings, role, availableLaunchAgents(demoSubagents())).agent
  const { agent, model, effort } =
    second || !chosen ? SECOND : { agent: chosen, ...roleModel(settings, chosen, role) }
  return {
    workerId: id,
    workerRole,
    role,
    resolvedAgent: agent,
    resolvedModel: model,
    resolvedEffort: effort,
    modelFamily: null,
    permissionCeiling: workerRole === "review" ? "fewer" : "own",
    requiresPerRunBypassConfirm: false,
    status: "ready",
    source: "settings",
  }
}

export const demoBindings = ({ workers }: FactorySpec): LocalRoleBinding[] =>
  Object.values(workers).map(bindingOf)
