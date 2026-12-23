// The first-run screens in the demonstration: `?screen=setup` (agents signed in, projects found;
// `&state=no-licence`, `signed-out` or `done`), `no-agent` (a new computer), `first-run`, `handover` and `browser`.
// Each one renders the real component on an in-memory API, so nothing leaves the page.

import { type AgentHealth, accountShown } from "../../core/agents/health-types.ts"
import type { FoundProject } from "../../core/agents/history.ts"
import { AGENT_NAMES, BINARIES, NATIVE_AGENTS, type NativeAgent } from "../../core/agents/ids.ts"
import type { SetupMilestone } from "../../server/setup.ts"
import type { Api, Licence, SetupState } from "../api.ts"
import type { Page } from "../Handover.tsx"
import type { SetupPageApi } from "../Setup.tsx"
import { demoAgentSetup } from "./agent-setup.ts"
import { demoKeyRefusal, demoLicenceNamed, TRIAL_DAYS } from "./licence.ts"
import { DEMO_VERSION } from "./version.ts"

export const SCREENS = ["setup", "no-agent", "first-run", "handover", "browser"] as const
export type Screen = (typeof SCREENS)[number]

export function screenFrom(search: string): Screen | undefined {
  const asked = new URLSearchParams(search).get("screen")
  return SCREENS.find((screen) => screen === asked)
}

const agent = (name: NativeAgent, version: string | null): SetupState["agents"][number] => ({
  agent: name,
  label: AGENT_NAMES[name],
  path: version === null ? null : `/usr/local/bin/${BINARIES[name]}`,
  version,
  ready: version !== null,
})

/**
 * The repositories Setup finds in the demo's agents' history: three worked in this week or last, one
 * a while ago. Made-up folders; none is on any disk.
 */
function demoFoundProjects(now = Date.now()): FoundProject[] {
  const day = 86_400_000
  // The story (`?story`) finds the projects its day is in: acme/platform, acme/payments and the website.
  if (typeof location !== "undefined" && new URLSearchParams(location.search).has("story"))
    return [
      {
        path: "/Users/you/code/platform",
        sessions: 42,
        lastAt: now - 2 * day,
        agents: ["claude-code", "codex", "cursor"],
        recent: true,
      },
      {
        path: "/Users/you/code/payments",
        sessions: 23,
        lastAt: now - 3 * day,
        agents: ["claude-code", "codex"],
        recent: true,
      },
      {
        path: "/Users/you/code/website",
        sessions: 18,
        lastAt: now - 4 * day,
        agents: ["claude-code", "opencode"],
        recent: true,
      },
      {
        path: "/Users/you/code/docs-site",
        sessions: 2,
        lastAt: now - 21 * day,
        agents: ["claude-code", "pi"],
        recent: false,
      },
    ]
  return [
    {
      path: "/Users/you/code/platform",
      sessions: 42,
      lastAt: now - 2 * day,
      agents: ["claude-code", "codex", "cursor"],
      recent: true,
    },
    {
      path: "/Users/you/code/web",
      sessions: 18,
      lastAt: now - 4 * day,
      agents: ["claude-code", "grok"],
      recent: true,
    },
    {
      path: "/Users/you/code/infra",
      sessions: 9,
      lastAt: now - 6 * day,
      agents: ["codex", "antigravity", "copilot"],
      recent: true,
    },
    {
      path: "/Users/you/code/docs-site",
      sessions: 2,
      lastAt: now - 21 * day,
      agents: ["claude-code", "pi"],
      recent: false,
    },
  ]
}

/**
 * The states of `?screen=setup` a new person meets besides the default: no licence yet, a trial that
 * ended, no connection for the licence, agents installed but none signed in, and every step done.
 */
export type SetupMoment = "no-licence" | "trial-ended" | "offline" | "signed-out" | "done"

const SETUP_MOMENTS: readonly SetupMoment[] = [
  "no-licence",
  "trial-ended",
  "offline",
  "signed-out",
  "done",
]

export function setupMomentFrom(search: string): SetupMoment | undefined {
  const asked = new URLSearchParams(search).get("state")
  return SETUP_MOMENTS.find((moment) => moment === asked)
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

/** `?state=signed-out`: every installed agent reads as signed out, so none is ready yet. */
function signedOut(row: AgentHealth): AgentHealth {
  if (row.status !== "available") return row
  return {
    ...row,
    ...accountShown({
      state: "signed-out",
      checkedAt: row.checkedAt ?? Date.now(),
      source: "Illustrative sign-in",
    }),
  }
}

/** The agents Setup lists: each with the version a found install reports, none when nothing is found. */
function setupAgents(found: boolean, moment: SetupMoment | undefined): SetupState["agents"] {
  const installed = (name: NativeAgent, version: string, there = found) =>
    agent(name, there ? version : null)
  return [
    installed("claude-code", "2.1.289"),
    installed("antigravity", "1.4.4"),
    installed("codex", "0.160.0", found && moment !== "done"),
    installed("pi", "1.2.0"),
    installed("oh-my-pi", "19.4.9"),
    installed("opencode", "2.0.29"),
    installed("cursor", "2026.10.19"),
    installed("grok", "1.0.62"),
    installed("copilot", "1.0.105"),
  ]
}

const OFFLINE = "Your licence could not be checked. Check your connection, then try again."

/** A whole licence reading, as Setup's state holds it. */
const setupLicence = (licence: Licence): SetupState["licence"] => ({
  tier: null,
  email: "",
  expires: null,
  daysLeft: null,
  portal: "",
  buy: "",
  ...licence,
  state: (licence.state ?? "missing") as SetupState["licence"]["state"],
})

const NEW_TRIAL: Licence = { state: "active", tier: "trial", email: "", daysLeft: TRIAL_DAYS }

function startingLicence(found: boolean, moment: SetupMoment | undefined): Licence {
  if (moment === "no-licence") return demoLicenceNamed("missing")
  if (moment === "trial-ended") return demoLicenceNamed("trial-ended")
  if (moment === "offline") return { state: "validation_required" }
  return found ? demoLicenceNamed("bought") : NEW_TRIAL
}

/**
 * Setup as the App Model draws it: a bought licence, the agents signed in with their plans and the projects from their
 * history; `no-agent` finds no agent at all. `?state=signed-out` has Claude Code and Codex installed but signed out, and
 * `?state=done` has Claude Code ready and no Codex. Open runs the installer's real steps, paced
 * `stepMs` apart, so the page shows its three milestones filling.
 */
export function demoSetup(
  screen: Screen,
  search = "",
  /** The demo App's own config writer: a pick at Setup lands where Settings reads it. */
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
    licence: setupLicence(startingLicence(found, moment)),
    entry: "/Users/you/.qualitylayer/bin/qualitylayer",
    asksPermissions: true,
    download: { mb: 133, diskMb: 483 },
  }
  let asked = 0
  const health = async (check: boolean): Promise<AgentHealth[]> => {
    const observed = check ? await source?.checkAgents?.() : await source?.agentHealth?.()
    return NATIVE_AGENTS.map((id) => {
      if (!state.agents.some((entry) => entry.agent === id && entry.path !== null))
        return {
          agent: id,
          status: "not-found",
          checkedAt: Date.now(),
          path: null,
          version: null,
          detail: "Not installed in this illustrative setup.",
        }
      const row: AgentHealth = observed?.find((entry) => entry.agent === id) ?? {
        agent: id,
        status: "not-checked",
        checkedAt: null,
        path: null,
        version: null,
        detail: null,
      }
      return moment === "signed-out" ? signedOut(row) : row
    })
  }
  return {
    state: async () => state,
    identity: async () => {
      const [config, who] = await Promise.all([source?.config(), source?.identity()])
      return { name: config?.profile?.name ?? who?.name ?? "" }
    },
    agentHealth: () => health(false),
    checkAgents: () => health(true),
    agentSignIns: () => health(false),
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
    licence: async (key) => {
      const refusal = demoKeyRefusal(key)
      if (refusal !== null) throw new Error(refusal)
      asked += 1
      if (key === "") {
        if (moment === "trial-ended") return
        // The page asks once as it opens; the demo keeps these two on screen until the person asks.
        if (moment === "no-licence" && asked === 1) return
        if (moment === "offline" && asked === 1) throw new Error(OFFLINE)
      }
      if (state.licence.state !== "active" || key !== "")
        state.licence = setupLicence(key === "" ? NEW_TRIAL : demoLicenceNamed("bought"))
    },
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
      ? rows.map((row) => ({
          agent: row.agent,
          status: "not-found",
          checkedAt: row.checkedAt ?? Date.now(),
          path: null,
          version: null,
          detail: "Not installed in this illustrative setup.",
        }))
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
