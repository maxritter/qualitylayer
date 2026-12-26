// The agents of the demo's Setup: which ones it lists, and how each reads when Setup checks them.

import { type AgentHealth, accountShown } from "../../core/agents/health-types.ts"
import { AGENT_NAMES, BINARIES, NATIVE_AGENTS, type NativeAgent } from "../../core/agents/ids.ts"
import type { Api, SetupState } from "../api.ts"
import type { SetupMoment } from "./setup-moments.ts"

const agent = (name: NativeAgent, version: string | null): SetupState["agents"][number] => ({
  agent: name,
  label: AGENT_NAMES[name],
  path: version === null ? null : `/usr/local/bin/${BINARIES[name]}`,
  version,
  ready: version !== null,
})

/** `?state=signed-out`: every installed agent reads as signed out, so none is ready yet. */
export function signedOut(row: AgentHealth): AgentHealth {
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

/** An agent this illustrative computer does not have. */
export const notInstalled = (agent: NativeAgent, checkedAt = Date.now()): AgentHealth => ({
  agent,
  status: "not-found",
  checkedAt,
  path: null,
  version: null,
  detail: "Not installed in this illustrative setup.",
})

const notChecked = (agent: NativeAgent): AgentHealth => ({
  agent,
  status: "not-checked",
  checkedAt: null,
  path: null,
  version: null,
  detail: null,
})

/** The agents Setup lists: each with the version a found install reports, none when nothing is found. */
export function setupAgents(found: boolean, moment: SetupMoment | undefined): SetupState["agents"] {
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

/** Every agent as Setup reads it: the demo App's own readings, for the agents this Setup found. */
export function setupHealth(
  listed: SetupState["agents"],
  moment: SetupMoment | undefined,
  source: Pick<Api, "agentHealth" | "checkAgents"> | undefined,
) {
  const found = new Set(listed.filter((entry) => entry.path !== null).map((entry) => entry.agent))
  const shown = moment === "signed-out" ? signedOut : (row: AgentHealth) => row
  const rows = (observed: AgentHealth[] | undefined): AgentHealth[] =>
    NATIVE_AGENTS.map((id) =>
      found.has(id)
        ? shown(observed?.find((entry) => entry.agent === id) ?? notChecked(id))
        : notInstalled(id),
    )
  return {
    read: async () => rows(await source?.agentHealth?.()),
    check: async () => rows(await source?.checkAgents?.()),
  }
}
