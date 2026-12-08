import { AGENT_NAMES, NATIVE_AGENTS, type NativeAgent } from "../../core/agents/ids.ts"
import type { AgentLimits } from "../../core/limits/index.ts"
import type { LimitCause } from "../../core/limits/window.ts"
import { demoBilling } from "./usage.ts"

/**
 * Every agent's plan limits, as the server lists them: Claude Code, Codex and Copilot report (Codex's
 * week is the one running low; Copilot's is one monthly window), the others say they report none. `?limits=none` is the state where no agent
 * reports any; `credits` is Codex with its week used up on an account that holds paid credits; `api-key`
 * and `failed` give Claude Code a row with no windows; `stress` gives long
 * values: a full window, an empty one, a long label and a Codex that was never read.
 */
export function demoLimits(search = ""): AgentLimits[] {
  const now = Date.now()
  const window = (label: string, minutes: number, left: number, resetMinutes: number) => ({
    minutes,
    label,
    usedPercent: 100 - left,
    resetsAt: now + resetMinutes * 60_000,
    pacePercent: Math.round(100 - (resetMinutes / minutes) * 100),
    reached: false,
  })
  const week = 7 * 24 * 60
  const month = 30 * 24 * 60
  const report = (agent: NativeAgent, windows: ReturnType<typeof window>[]): AgentLimits => ({
    agent,
    name: AGENT_NAMES[agent],
    state: "reported" as const,
    cause: null,
    source:
      agent === "codex" || agent === "copilot"
        ? ("session-record" as const)
        : ("usage-command" as const),
    at: now - 60_000,
    plan: agent === "codex" ? "Pro" : null,
    windows,
    reason: null,
  })
  const without = (agent: NativeAgent, cause: LimitCause, reason: string): AgentLimits => ({
    agent,
    name: AGENT_NAMES[agent],
    state: "unavailable",
    cause,
    source: null,
    at: null,
    plan: null,
    windows: [],
    reason,
  })
  const silent = (agent: NativeAgent) =>
    without(agent, "unreported", `Not reported by ${AGENT_NAMES[agent]}`)
  const reporting: Partial<Record<NativeAgent, AgentLimits>> = {
    "claude-code": report("claude-code", [
      window("5 hours", 300, 64, 114),
      window("This week", week, 42, 5_100),
    ]),
    antigravity: report("antigravity", [
      window("5 hours", 300, 72, 165),
      window("This week", week, 59, 6_400),
    ]),
    codex: report("codex", [window("5 hours", 300, 97, 210), window("This week", week, 18, 4_200)]),
    copilot: report("copilot", [window("This month", month, 62, 24_480)]),
  }
  const antigravity = reporting.antigravity as AgentLimits
  const codex = reporting.codex as AgentLimits
  const copilot = reporting.copilot as AgentLimits
  const scenarios: Record<string, Partial<Record<NativeAgent, AgentLimits>>> = {
    weekly: {
      "claude-code": report("claude-code", [
        window("This week", week, 93, 5100),
        window("This week · Fable", week, 99, 5100),
      ]),
      antigravity,
      codex,
      copilot,
    },
    none: {},
    "api-key": {
      "claude-code": without(
        "claude-code",
        "no-plan",
        "Claude Code is signed in with an API key, which has no plan limits",
      ),
      antigravity,
      codex,
      copilot,
    },
    failed: {
      "claude-code": without(
        "claude-code",
        "failed",
        "Claude Code didn't answer its /usage command",
      ),
      antigravity,
      codex,
      copilot,
    },
    credits: {
      "claude-code": reporting["claude-code"] as AgentLimits,
      antigravity,
      codex: {
        ...report("codex", [window("5 hours", 300, 97, 210), window("This week", week, 0, 4_200)]),
        credits: { balance: "12999.67" },
      },
      copilot,
    },
    stress: {
      "claude-code": report("claude-code", [
        window("5 hours", 300, 100, 299),
        window("This week", week, 0, 4_100),
        window("This week · Claude Fable Preview", week, 100, 4_100),
      ]),
      antigravity,
      codex: without("codex", "not-read", "No Codex session has reported plan limits yet."),
      copilot,
    },
  }
  const shown = scenarios[new URLSearchParams(search).get("limits") ?? ""] ?? reporting
  // An agent the usage scenario bills by use (an API key, a gateway) has no plan to limit.
  const billing = demoBilling(search)
  const billed = (agent: NativeAgent) => billing[agent] === "key" || billing[agent] === "gateway"
  return NATIVE_AGENTS.map((agent) =>
    billed(agent)
      ? without(
          agent,
          "no-plan",
          `${AGENT_NAMES[agent]} is billed by use, which has no plan limits`,
        )
      : (agent === "copilot" || agent === "antigravity") && billing[agent] === undefined
        ? silent(agent)
        : (shown[agent] ?? silent(agent)),
  )
}
