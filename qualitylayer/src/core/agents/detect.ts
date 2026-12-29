import type { Env } from "../../ctx.ts"
import { AGENT_CAPABILITIES } from "../run/launch-spec.ts"
import { runnableFile } from "./binary.ts"
import { type NearestAgent, nearestAgentInfo, nearestAgentProcess } from "./detect-process.ts"
import { isNativeAgent, NATIVE_AGENTS, type NativeAgent } from "./ids.ts"

export type AgentId = NativeAgent | "unknown"

/** The variables that name an agent when they are set in the commands and hooks it runs. */
const identityVariables = (agent: NativeAgent): readonly string[] =>
  AGENT_CAPABILITIES[agent].identityEnv
/**
 * Where each agent hands a command its session id (`sessionIdEnv` in `agents.json`), then the
 * variable a managed start sets as `sessionEnv`: Grok sets its own only for hooks.
 */
export const sessionVariables = (agent: NativeAgent): readonly string[] => [
  ...AGENT_CAPABILITIES[agent].sessionIdEnv,
  ...(AGENT_CAPABILITIES[agent].sessionEnv ? [AGENT_CAPABILITIES[agent].sessionEnv as string] : []),
]
/** When several agents' variables are set and no parent process settles it, the first of these wins. */
const TIE_ORDER: readonly NativeAgent[] = [
  "codex",
  "pi",
  "oh-my-pi",
  "opencode",
  "cursor",
  "grok",
  "antigravity",
  "copilot",
  "claude-code",
]

export function detectAgent(
  env: Pick<Env, "get">,
  nearest: () => Exclude<AgentId, "unknown"> | null = nearestAgentProcess,
): AgentId {
  const native = env.get("QUALITYLAYER_AGENT")
  const candidates = new Set<NativeAgent>([
    ...(isNativeAgent(native) ? [native] : []),
    ...NATIVE_AGENTS.filter((agent) =>
      identityVariables(agent).some((name) => Boolean(env.get(name)?.trim())),
    ),
  ])
  if (candidates.size > 1)
    return (nearest() ??
      (isNativeAgent(native)
        ? native
        : TIE_ORDER.find((agent) => candidates.has(agent)))) as AgentId
  if (candidates.size === 1) return [...candidates][0] as NativeAgent
  return "unknown"
}

export function sessionIdentity(
  env: Pick<Env, "get">,
  nearest?: () => NativeAgent | null,
): { agent: NativeAgent; id: string } | null {
  const agent = detectAgent(env, nearest)
  if (agent === "unknown") return null
  const id = sessionVariables(agent)
    .map((name) => env.get(name)?.trim())
    .find(Boolean)
  return id ? { agent, id } : null
}

/**
 * The id the agent running this command reports for its session, or null when it reports none:
 * its own variable, the `session_id` its hooks get (Codex's thread, Cursor's and Antigravity's
 * conversation), else a session variable that names no agent by itself (an older Codex's).
 */
export function agentSession(env: Pick<Env, "get">): string | null {
  const own = sessionIdentity(env)
  if (own) return own.id
  return env.get("CODEX_SESSION_ID")?.trim() || null
}

/**
 * The executable of the agent session that runs this command: the nearest parent process that is
 * the agent the environment names, when it is a file that can run. A wrapper launcher or guard on
 * PATH must not stand in for it (the review of a Plan starts the agent the session itself runs).
 * `QUALITYLAYER_SESSION_BINARY=off` ignores the parents, for tests that must never find a real agent.
 */
export function sessionAgentBinary(
  env: Env,
  nearest: () => NearestAgent | null = nearestAgentInfo,
): { agent: Exclude<AgentId, "unknown">; path: string } | null {
  if (env.get("QUALITYLAYER_SESSION_BINARY") === "off") return null
  const agent = detectAgent(env, () => nearest()?.agent ?? null)
  if (agent === "unknown") return null
  const found = nearest()
  if (found === null || found.agent !== agent || found.path === null) return null
  return runnableFile(found.path) ? { agent, path: found.path } : null
}
