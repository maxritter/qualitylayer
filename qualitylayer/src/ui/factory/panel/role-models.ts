// The models a role can run on in one agent, as Settings › Models offers them.
import type { NativeAgent } from "../../../core/agents/ids.ts"
import {
  builderModels,
  helperRoleModels,
  offeredModels,
  orchestratorModels,
  planModels,
} from "../../../core/agents/model-values.ts"
import { DEFAULT_CONFIG } from "../../../core/config-values.ts"
import { roleModel } from "../../../core/factory/role-agent.ts"
import type { FactoryRoleId } from "../../../factory-contracts.ts"
import type { PickOption } from "../../ModelPick.tsx"
import { launchModelOptions, modelOptions } from "../../settings/Defaults.tsx"

const LISTS = {
  "ql/planner": planModels,
  "ql/builder": orchestratorModels,
  "ql/reviewer": helperRoleModels,
  "ql/fast": builderModels,
} as const

export function roleModels(agent: NativeAgent, role: FactoryRoleId, model: string): PickOption[] {
  const models = offeredModels(agent, LISTS[role](agent), [model])
  const usual = roleModel(DEFAULT_CONFIG, agent, role).model
  // A review names its model: only the other roles can leave it to the agent's own settings.
  return role === "ql/reviewer"
    ? modelOptions(agent, models, usual)
    : launchModelOptions(agent, models, usual)
}
