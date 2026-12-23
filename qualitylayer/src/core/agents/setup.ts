import { AGENT_SETUP, type AgentHealth, SIGNING_IN } from "./health-types.ts"
import { NATIVE_AGENTS, type NativeAgent } from "./ids.ts"

export type AgentSetupOperation = "install" | "sign-in"
export type AgentSetupMethod =
  | { kind: "installer"; script: string; needs: readonly string[] }
  | { kind: "login"; args: readonly string[]; env?: Readonly<Record<string, string>> }

export type AgentSetupCapability = {
  agent: NativeAgent
  enabled: boolean
  install: boolean
  signIn: boolean
  guide: string
}
export type AgentSetupState = {
  machine: string
  platform: string
  agents: AgentSetupCapability[]
}

// Vendor-documented native methods. An absent method keeps the existing setup guide rather than
// guessing an argument that a CLI could interpret as a model prompt.
const INSTALL: Partial<Record<NativeAgent, Record<"posix" | "win32", AgentSetupMethod>>> = {
  "claude-code": {
    posix: {
      kind: "installer",
      script: "curl -fsSL https://claude.ai/install.sh | bash",
      needs: ["curl", "bash"],
    },
    win32: { kind: "installer", script: "irm https://claude.ai/install.ps1 | iex", needs: [] },
  },
  codex: {
    posix: {
      kind: "installer",
      script: "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
      needs: ["curl", "sh"],
    },
    win32: { kind: "installer", script: "npm install -g @openai/codex", needs: ["npm"] },
  },
  cursor: {
    posix: {
      kind: "installer",
      script: "curl -fsS https://cursor.com/install | bash",
      needs: ["curl", "bash"],
    },
    win32: {
      kind: "installer",
      script: "irm 'https://cursor.com/install?win32=true' | iex",
      needs: [],
    },
  },
}
const LOGIN: Partial<Record<NativeAgent, AgentSetupMethod>> = {
  "claude-code": { kind: "login", args: ["auth", "login"] },
  codex: { kind: "login", args: ["login", "--device-auth"] },
  cursor: { kind: "login", args: ["login"], env: { NO_OPEN_BROWSER: "1" } },
  opencode: { kind: "login", args: ["auth", "login"] },
}

export function agentSetupMethod(
  agent: NativeAgent,
  operation: AgentSetupOperation,
  platform: string,
): AgentSetupMethod | null {
  if (!["darwin", "linux", "win32"].includes(platform)) return null
  return operation === "sign-in"
    ? (LOGIN[agent] ?? null)
    : (INSTALL[agent]?.[platform === "win32" ? "win32" : "posix"] ?? null)
}

export const agentSetupCapabilities = (
  platform: string,
  enabled: (agent: NativeAgent) => boolean,
): AgentSetupCapability[] =>
  NATIVE_AGENTS.map((agent) => ({
    agent,
    enabled: enabled(agent),
    install: agentSetupMethod(agent, "install", platform) !== null,
    signIn: agentSetupMethod(agent, "sign-in", platform) !== null,
    guide: AGENT_SETUP[agent],
  }))

/** The agents Setup lists first; the others fold under one line until one of them is ready. */
export const SETUP_FIRST_AGENTS: readonly NativeAgent[] = ["claude-code", "codex"]

/**
 * The agents New task can start in the App: the ones `/api/subagents` lists (Claude Code, Codex and
 * `CONFIG_AGENTS` in subagent-model-read.ts; a test keeps the two lists the same).
 */
export const NEW_TASK_AGENTS: readonly NativeAgent[] = [
  "claude-code",
  "codex",
  "pi",
  "opencode",
  "cursor",
  "grok",
  "antigravity",
  "copilot",
]

/**
 * Whether Setup may hand this agent to New task: one New task can start, installed, and its sign-in
 * known to be good. An agent whose sign-in can't be read counts only once the person picked it (signed
 * in to it here); a signed-out agent, or one with no provider, never does.
 */
export function usableSetupAgent(health: AgentHealth | undefined, picked = false): boolean {
  if (health?.status !== "available" || health.path === null) return false
  if (!NEW_TASK_AGENTS.includes(health.agent)) return false
  if (health.account === SIGNING_IN) return false
  const check = health.accountCheck
  if (check?.state === "signed-out" || check?.providers === 0) return false
  return check?.state === "signed-in" || picked
}

/** The first agents in Setup's order, then the rest as given. */
const setupOrder = (agents: readonly NativeAgent[]): NativeAgent[] => [
  ...SETUP_FIRST_AGENTS.filter((agent) => agents.includes(agent)),
  ...agents.filter((agent) => !SETUP_FIRST_AGENTS.includes(agent)),
]

/** The agent Setup hands to New task: the first usable one, Claude Code and Codex before the rest. */
export function setupReadyAgent(
  agents: readonly NativeAgent[],
  usable: (agent: NativeAgent) => boolean,
): NativeAgent | null {
  return setupOrder(agents).find(usable) ?? null
}

/** The rows Setup shows before it folds the rest, so its questions stay in view with many agents. */
const SETUP_ROWS = 4

/**
 * Setup's agent rows: Claude Code and Codex, any agent being set up, and the ready ones up to four
 * rows; the others fold under one line, which says how many of them are signed in.
 */
export function setupAgentRows(
  agents: readonly NativeAgent[],
  ready: (agent: NativeAgent) => boolean,
  busy: (agent: NativeAgent) => boolean = () => false,
): { visible: NativeAgent[]; folded: NativeAgent[] } {
  const ordered = setupOrder(agents)
  const kept = ordered.filter((agent) => SETUP_FIRST_AGENTS.includes(agent) || busy(agent))
  const more = ordered.filter((agent) => !kept.includes(agent) && ready(agent))
  const extra = more.slice(0, Math.max(0, SETUP_ROWS - kept.length))
  const visible = ordered.filter((agent) => kept.includes(agent) || extra.includes(agent))
  return { visible, folded: ordered.filter((agent) => !visible.includes(agent)) }
}
