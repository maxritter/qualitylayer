// Settings, agent health, tools, usage, sessions, and updates routes for the demo API (api.ts).

import { isRecord } from "../../core/config-rules.ts"
import { settleFactoryRoles } from "../../core/config-settle-factory.ts"
import type { Config, InstructionsText } from "../api.ts"
import { createDemoIntegration, demoAgentSetup } from "./agent-setup.ts"
import type { DemoRunAdapter } from "./agent-window.ts"
import {
  clone,
  demoAgentHealth,
  demoSubagents,
  initDemoConfig,
  keepSettings,
  mergeConfig,
} from "./api-config.ts"
import { tellDemoFactories } from "./factory-bindings.ts"
import { demoLicence } from "./licence.ts"
import { ME } from "./person.ts"
import { createDemoServerPort } from "./server-port.ts"
import type { createDemoSessions } from "./sessions.ts"
import { createDemoTools } from "./tools.ts"
import { demoUpdates } from "./updates.ts"
import { demoUsage, demoUsageFails, demoUsageScenario } from "./usage.ts"
import { DEMO_VERSION } from "./version.ts"

export type DemoSettingsDeps = {
  storyDemo: boolean
  onChange: () => void
  runs: DemoRunAdapter
  demoSessions: ReturnType<typeof createDemoSessions>
}

/** New tasks' defaults as the server keeps them: a pin per repository, null removes it. */
function applyDefaultFactory(current: Config, patch: unknown): Config["defaultFactory"] {
  const incoming =
    typeof patch === "object" && patch !== null && "defaultFactory" in patch
      ? (patch as { defaultFactory?: { default?: unknown; projects?: unknown } }).defaultFactory
      : undefined
  if (incoming === undefined || incoming === null) return current.defaultFactory
  const base = current.defaultFactory ?? { default: "ql/standard", projects: {} }
  const projects = { ...base.projects }
  if (typeof incoming.projects === "object" && incoming.projects !== null)
    for (const [id, value] of Object.entries(incoming.projects as Record<string, unknown>)) {
      if (typeof value === "string" && value.trim() !== "") projects[id] = value.trim()
      else if (value === null || value === "") delete projects[id]
    }
  const def =
    typeof incoming.default === "string" && incoming.default.trim() !== ""
      ? incoming.default.trim()
      : base.default
  return { default: def, projects }
}

function applyConfigPatch(current: Config, patch: unknown): Config {
  const defaultFactory = applyDefaultFactory(current, patch)
  const factoryRoles = settleFactoryRoles(current.factoryRoles, isRecord(patch) ? patch : null)
  let next = mergeConfig(current, patch)
  if (factoryRoles !== undefined) next = { ...next, factoryRoles }
  if (defaultFactory !== undefined) next = { ...next, defaultFactory }
  if (typeof patch === "object" && patch !== null && ("answers" in patch || "approvals" in patch)) {
    const approvals = (patch as { approvals?: unknown }).approvals
    next = {
      ...next,
      answerPlaceChosen: true,
      ...(approvals === "app" || approvals === "terminal" ? { approvals } : {}),
      ...(approvals === null ? { approvals: undefined } : {}),
    }
  }
  return next
}

export function buildSettingsRoutes(deps: DemoSettingsDeps) {
  const { storyDemo, onChange, runs, demoSessions } = deps
  const search = typeof location === "undefined" ? "" : location.search
  const demoServer = createDemoServerPort(search)
  const demoTools = createDemoTools()
  const subagents = demoSubagents()
  let config = initDemoConfig(storyDemo)
  tellDemoFactories(config)
  let instructions: InstructionsText = { text: "", updated: 0 }

  return {
    config: async () => clone(config),
    putConfig: async (patch: unknown) => {
      config = applyConfigPatch(config, patch)
      keepSettings(config)
      tellDemoFactories(config)
      onChange()
      return clone(config)
    },
    rememberBrowser: async (): Promise<undefined> => undefined,
    instructions: async () => clone(instructions),
    putInstructions: async (text: string, base: number) => {
      if (base !== instructions.updated) return { conflict: clone(instructions) }
      instructions = { text, updated: text === "" ? 0 : Date.now() }
      return { saved: clone(instructions) }
    },
    identity: async () => ({ name: ME.name, version: DEMO_VERSION }),
    subagents: async () => clone(subagents),
    agentHealth: async () => demoAgentHealth(),
    agentSetup: async () => demoAgentSetup(),
    checkAgents: async () => demoAgentHealth(),
    tools: async () => demoTools.read(),
    checkTools: async () => demoTools.check(),
    usage: async (period: Parameters<typeof demoUsage>[0]) => {
      const currentSearch = typeof location === "undefined" ? "" : location.search
      if (demoUsageFails(currentSearch)) throw new Error("The usage could not be read")
      return demoUsage(period, demoUsageScenario(currentSearch))
    },
    agentSessions: async () => demoSessions.view(await runs.list()),
    stopIdle: async () => {
      const outcomes = demoSessions.stopIdle()
      onChange()
      return outcomes
    },
    diskUse: async () => ({
      ok: true as const,
      bytes: 412 * 1024 * 1024,
      partial: false,
      path: "~/.qualitylayer",
    }),
    revealHome: async () => undefined,
    serverPort: async () => demoServer.view(config.cockpit.port),
    restartServer: () => demoServer.restart(config.cockpit.port),
    ...createDemoIntegration(onChange),
    ...demoUpdates(search, onChange),
    ...demoLicence(search, onChange),
  }
}
