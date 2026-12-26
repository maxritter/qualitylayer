// The first-run screens in the demonstration: `?screen=setup` (agents signed in, projects found;
// `&state=no-licence`, `signed-out` or `done`), `no-agent` (a new computer), `first-run`, `handover` and `browser`.
// Each one renders the real component on an in-memory API, so nothing leaves the page.

import type { AgentHealth } from "../../core/agents/health-types.ts"
import type { NativeAgent } from "../../core/agents/ids.ts"
import type { SetupMilestone } from "../../server/setup.ts"
import type { Api, SetupState } from "../api.ts"
import type { Page } from "../Handover.tsx"
import type { SetupPageApi } from "../Setup.tsx"
import { demoAgentSetup } from "./agent-setup.ts"
import { notInstalled, setupAgents, setupHealth, signedOut } from "./setup-agents.ts"
import { demoFoundProjects } from "./setup-found-projects.ts"
import { licenceRequest, NEW_TRIAL, openingLicence } from "./setup-licence.ts"
import { setupMomentFrom } from "./setup-moments.ts"
import { DEMO_VERSION } from "./version.ts"

export const SCREENS = ["setup", "no-agent", "first-run", "handover", "browser"] as const
export type Screen = (typeof SCREENS)[number]

export function screenFrom(search: string): Screen | undefined {
  const asked = new URLSearchParams(search).get("screen")
  return SCREENS.find((screen) => screen === asked)
}

/**
 * The installer's steps on a first start (core/install/install.ts), in the order it starts them, each
 * with the milestone the server reports for it (server/setup.ts). The page shows only the milestones.
 */
const INSTALL_STEPS: readonly (readonly [string, SetupMilestone])[] = [
  ["Preparing project memory", "checks"],
  ["Preparing code-quality checks", "checks"],
  ["Preparing Betterleaks 1.9.0 (secrets)", "checks"],
  ["Preparing OSV-Scanner 2.7.0 (dependencies)", "checks"],
  ["Preparing zizmor 1.31.1 (GitHub workflows)", "checks"],
  ["Preparing OpenGrep 1.31.0 (code)", "checks"],
  ["Placing the binary", "cli"],
  ["Adding the skills", "cli"],
  ["Registering the memory tools", "cli"],
  ["Preparing lesson search", "cli"],
  ["Checking your licence", "cli"],
  ["Setting up your agents", "agents"],
]

const pause = (ms: number) =>
  ms > 0 ? new Promise<void>((resolve) => setTimeout(resolve, ms)) : Promise.resolve()

/**
 * Setup as the App Model draws it: a bought licence, the agents signed in with their plans and the projects from their
 * history; `no-agent` finds no agent at all. `?state=signed-out` has Claude Code and Codex installed but signed out, and
 * `?state=done` has Claude Code ready and no Codex. Open runs the installer's real steps, paced
 * `stepMs` apart, so the page shows its three milestones filling. `putConfig` is the demo App's own
 * config writer: a pick at Setup lands where Settings reads it.
 */
export function demoSetup(
  screen: Screen,
  search = "",
  putConfig: (patch: unknown) => Promise<unknown> = async () => undefined,
  source?: Pick<
    Api,
    "identity" | "config" | "agentHealth" | "checkAgents" | "agentIntegration" | "repairAgent"
  >,
  { stepMs = 140 }: { stepMs?: number } = {},
): SetupPageApi {
  const found = screen !== "no-agent"
  const moment = screen === "setup" ? setupMomentFrom(search) : undefined
  const state: SetupState = {
    agents: setupAgents(found, moment),
    app: { folder: "/Applications/QualityLayer.app", installed: false },
    licence: openingLicence(found, moment),
    entry: "/Users/you/.qualitylayer/bin/qualitylayer",
    asksPermissions: true,
    download: { mb: 133, diskMb: 483 },
  }
  const health = setupHealth(state.agents, moment, source)
  return {
    state: async () => state,
    identity: async () => {
      const [config, who] = await Promise.all([source?.config(), source?.identity()])
      return { name: config?.profile?.name ?? who?.name ?? "" }
    },
    agentHealth: health.read,
    checkAgents: health.check,
    agentSignIns: health.read,
    // The same agent rows as the App's own Setup: each agent's mark, plan and one action.
    agentSetup: async () => demoAgentSetup(),
    agentIntegration: source?.agentIntegration,
    repairAgent: source?.repairAgent,
    foundProjects: async () => (found ? demoFoundProjects() : []),
    chooseProjectFolder: async (path) => ({
      project: {
        id: path,
        name: path.split("/").pop() ?? path,
        paths: [path],
        lastSeen: Date.now(),
      },
      path,
    }),
    putConfig: async (patch) => putConfig(patch),
    licence: licenceRequest(state, moment),
    finish: async (onStep) => {
      for (const [step, milestone] of INSTALL_STEPS) {
        onStep(step, milestone)
        await pause(stepMs)
      }
      return { codexHooks: "unchanged" as const }
    },
  }
}

/**
 * The App behind Setup's Open in `?state=signed-out` and `no-agent`: no task yet, so Open lands on
 * first-run Home, and the agents read as Setup left them (signed out, or none installed), so its main
 * action is Sign in to Claude Code, or Set up an agent. Null for the other screens.
 */
export function afterSetup(api: Api, screen: Screen | undefined, search: string): Api | null {
  const moment = screen === "setup" ? setupMomentFrom(search) : undefined
  if (moment !== "signed-out" && screen !== "no-agent") return null
  const shown = (rows: AgentHealth[]): AgentHealth[] =>
    screen === "no-agent"
      ? rows.map((row) => notInstalled(row.agent, row.checkedAt ?? Date.now()))
      : rows.map(signedOut)
  const base = screen === "no-agent" ? firstRun(api) : { ...api, tasks: async () => [] }
  return {
    ...base,
    agentHealth: async () => shown((await api.agentHealth?.()) ?? []),
    checkAgents: async (agent?: NativeAgent) => shown((await api.checkAgents?.(agent)) ?? []),
    agentSignIns: async () => shown((await (api.agentSignIns ?? api.agentHealth)?.call(api)) ?? []),
  }
}

/**
 * A new computer: no project and no task yet, so Home says how to
 * start and nothing on screen belongs to the illustrative team.
 */
export const firstRun = (api: Api, story = false): Api =>
  story
    ? // The story (`?story`) comes from Setup: the three projects chosen there, no task yet.
      {
        ...api,
        tasks: async () => [],
      }
    : {
        ...api,
        tasks: async () => [],
        projects: async () => [],
        identity: async () => ({ name: "Sam Rivera", version: DEMO_VERSION }),
        licence: async () => NEW_TRIAL,
      }

export const handoverPage = (screen: Screen): Page | undefined =>
  screen === "handover"
    ? { app: true, inApp: false, hash: "#/" }
    : screen === "browser"
      ? { app: false, inApp: false, hash: "" }
      : undefined
