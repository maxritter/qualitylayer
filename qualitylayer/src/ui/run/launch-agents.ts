// The agents a launch can start on this computer. Data only, no components: the demo reads it too.
import { NATIVE_AGENTS, type NativeAgent } from "../../core/agents/ids.ts"
import type { SubagentModels } from "../api.ts"

export type LaunchAgentDiscovery = readonly (NativeAgent | SubagentModels)[]
export const availableLaunchAgents = (installed: LaunchAgentDiscovery | null | undefined) =>
  NATIVE_AGENTS.filter((agent) =>
    installed?.some((entry) =>
      typeof entry === "string" ? entry === agent : entry.agent === agent && entry.runnable,
    ),
  )
