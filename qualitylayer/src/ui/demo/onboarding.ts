// The first-run screens in the demonstration: `?screen=setup` (Codex has one step left),
// `no-agent` (a new computer), `trial-ended`, `licence-unchecked`, `first-run`, `handover`
// and `browser`.
// Each one renders the real component on an in-memory API, so nothing leaves the page.

import type { AgentHealth } from "../../core/agents/health-types.ts"
import type { FoundProject } from "../../core/agents/history.ts"
import { AGENT_NAMES, BINARIES, NATIVE_AGENTS, type NativeAgent } from "../../core/agents/ids.ts"
import { type Api, ApiError, type SetupState } from "../api.ts"
import type { Page } from "../Handover.tsx"
import type { SetupPageApi } from "../Setup.tsx"
import { DEMO_VERSION } from "./version.ts"

export const SCREENS = [
  "setup",
  "no-agent",
  "trial-ended",
  "licence-unchecked",
  "first-run",
  "handover",
  "browser",
] as const
export type Screen = (typeof SCREENS)[number]

export function screenFrom(search: string): Screen | undefined {
  const asked = new URLSearchParams(search).get("screen")
  return SCREENS.find((screen) => screen === asked)
}

const licence = (trial: boolean): SetupState["licence"] => ({
  state: "active",
  tier: trial ? "trial" : "team",
  email: trial ? "" : "sam@example.com",
  expires: null,
  daysLeft: trial ? 7 : null,
  portal: "",
  buy: "",
})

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

/** The states of `?screen=setup` a new customer meets besides the default: no licence yet, and every step done. */
export type SetupMoment = "no-licence" | "done" | "hooks-pending"

export function setupMomentFrom(search: string): SetupMoment | undefined {
  const asked = new URLSearchParams(search).get("state")
  return asked === "no-licence" || asked === "done" || asked === "hooks-pending" ? asked : undefined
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

/**
 * Setup as the artifact draws it: the licence and command line done; Codex has one step left, or no
 * agent is found. `?state=no-licence` leaves the licence to start (Codex still waiting);
 * `?state=done` has a licence, Claude Code ready, and no Codex to allow.
 */
export function demoSetup(
  screen: Screen,
  search = "",
  /** The demo App's own config writer: a pick at Setup lands where Settings reads it. */
  putConfig: (patch: unknown) => Promise<unknown> = async () => undefined,
  source?: Pick<
    Api,
    "licence" | "config" | "agentHealth" | "checkAgents" | "agentIntegration" | "repairAgent"
  >,
): SetupPageApi {
  const found = screen !== "no-agent"
  const moment = screen === "setup" ? setupMomentFrom(search) : undefined
  const state: SetupState = {
    licence:
      moment === "no-licence"
        ? {
            state: "missing",
            tier: null,
            email: "",
            expires: null,
            daysLeft: null,
            portal: "",
            buy: "",
          }
        : licence(!found),
    agents: setupAgents(found, moment),
    app: { folder: "/Applications/QualityLayer.app", installed: false },
    entry: "/Users/you/.qualitylayer/bin/qualitylayer",
  }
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
      return (
        observed?.find((entry) => entry.agent === id) ?? {
          agent: id,
          status: "not-checked",
          checkedAt: null,
          path: null,
          version: null,
          detail: null,
        }
      )
    })
  }
  return {
    state: async () => state,
    identity: async () => {
      const [config, who] = await Promise.all([source?.config(), source?.licence()])
      return {
        name: config?.profile?.name ?? who?.name ?? "",
        email: who?.email ?? state.licence.email,
      }
    },
    agentHealth: () => health(false),
    checkAgents: () => health(true),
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
    licence: async () => undefined,
    finish: async (onStep) => {
      onStep("Placing the command line")
      onStep("Adding the skills")
      if (moment === "hooks-pending") return { codexHooks: "pending" as const }
      return { codexHooks: "ready" as const }
    },
  }
}

/** The App's calls refused the way a finished trial is: the page shows what to do next. */
export function trialEnded(api: Api): Api {
  const refused = async (): Promise<never> => {
    throw new ApiError(
      "The 7-day trial has ended. Get a licence to continue.",
      402,
      "licence_required",
      "https://qualitylayer.dev/pricing",
    )
  }
  return { ...api, tasks: refused, projects: refused }
}

/** The App's calls refused the way a licence check that could not run is: why, and how to mend it. */
export function licenceUnchecked(api: Api): Api {
  const refused = async (): Promise<never> => {
    throw new ApiError(
      "QualityLayer cannot read or change its own files in ~/.qualitylayer: they belong to another " +
        'account, most often after a command was run with sudo. Give them back in Terminal with: sudo chown -R "$USER" ~/.qualitylayer',
      402,
      "licence_unchecked",
    )
  }
  return { ...api, tasks: refused, projects: refused }
}

/**
 * A new account: a trial on its own, with no project, no task and no team yet, so Home says how to
 * start and nothing on screen belongs to the illustrative team.
 */
export const firstRun = (api: Api, story = false): Api =>
  story
    ? // The story (`?story`) comes from Setup: the Team licence and the three projects chosen there, no task yet.
      {
        ...api,
        tasks: async () => [],
      }
    : {
        ...api,
        tasks: async () => [],
        projects: async () => [],
        licence: async () => ({
          state: "active",
          tier: "trial",
          email: "",
          name: "Sam Rivera",
          daysLeft: 7,
          version: DEMO_VERSION,
        }),
      }

export const handoverPage = (screen: Screen): Page | undefined =>
  screen === "handover"
    ? { app: true, inApp: false, hash: "#/" }
    : screen === "browser"
      ? { app: false, inApp: false, hash: "" }
      : undefined
