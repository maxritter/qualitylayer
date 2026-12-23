import { expect, test } from "bun:test"
import type { AgentHealth } from "../../src/core/agents/health-types.ts"
import { NATIVE_AGENTS, type NativeAgent } from "../../src/core/agents/ids.ts"
import {
  agentSetupCapabilities,
  agentSetupMethod,
  NEW_TASK_AGENTS,
  setupAgentRows,
  setupReadyAgent,
  usableSetupAgent,
} from "../../src/core/agents/setup.ts"
import { CONFIG_AGENTS } from "../../src/core/agents/subagent-model-read.ts"
import { isTerminalContext } from "../../src/core/run/contracts.ts"

test("setup offers every supported agent in catalog order, with only documented native operations", () => {
  const capabilities = agentSetupCapabilities("linux", (agent) => agent === "codex")
  expect(capabilities.map(({ agent }) => agent)).toEqual([...NATIVE_AGENTS])
  expect(capabilities.filter(({ enabled }) => enabled).map(({ agent }) => agent)).toEqual(["codex"])
  expect(capabilities.find(({ agent }) => agent === "opencode")).toMatchObject({
    install: false,
    signIn: true,
    guide: "https://opencode.ai/docs/",
  })
  for (const agent of NATIVE_AGENTS) {
    expect(agentSetupMethod(agent, "install", "unsupported")).toBeNull()
    expect(agentSetupMethod(agent, "sign-in", "unsupported")).toBeNull()
  }
})

test("setup uses each platform's vendor method and never turns an unknown login into a prompt", () => {
  expect(agentSetupMethod("claude-code", "install", "darwin")).toMatchObject({
    kind: "installer",
    script: "curl -fsSL https://claude.ai/install.sh | bash",
  })
  expect(agentSetupMethod("codex", "install", "win32")).toMatchObject({
    kind: "installer",
    script: "npm install -g @openai/codex",
  })
  expect(agentSetupMethod("codex", "sign-in", "linux")).toEqual({
    kind: "login",
    args: ["login", "--device-auth"],
  })
  expect(agentSetupMethod("cursor", "sign-in", "linux")).toEqual({
    kind: "login",
    args: ["login"],
    env: { NO_OPEN_BROWSER: "1" },
  })
  for (const agent of ["pi", "grok", "antigravity", "copilot"] as const)
    expect(agentSetupMethod(agent, "sign-in", "darwin")).toBeNull()
})

test("an agent is ready only when its sign-in is known good, or the person picked it", () => {
  const available: AgentHealth = {
    agent: "codex",
    status: "available",
    path: "/tools/codex",
    checkedAt: 1,
    version: "codex-cli 0.169.0",
    detail: null,
  }
  const unknown = {
    ...available,
    accountCheck: { state: "unknown", checkedAt: 1, source: "status" } as const,
  }
  const signedIn = {
    ...available,
    accountCheck: {
      state: "signed-in",
      plan: "ChatGPT Pro",
      checkedAt: 1,
      source: "status",
    } as const,
  }
  // Installed but never read, or read as unknown: not ready until the person picks it.
  expect(usableSetupAgent(available)).toBe(false)
  expect(usableSetupAgent(unknown)).toBe(false)
  expect(usableSetupAgent(available, true)).toBe(true)
  expect(usableSetupAgent(unknown, true)).toBe(true)
  expect(usableSetupAgent(signedIn)).toBe(true)
  expect(usableSetupAgent({ ...signedIn, account: "Checking sign-in…" })).toBe(false)
  for (const accountCheck of [
    { state: "signed-out", checkedAt: 1, source: "status" },
    { state: "signed-in", providers: 0, checkedAt: 1, source: "status" },
  ] as const) {
    expect(usableSetupAgent({ ...available, accountCheck })).toBe(false)
    expect(usableSetupAgent({ ...available, accountCheck }, true)).toBe(false)
  }
  expect(usableSetupAgent({ ...signedIn, status: "not-found", path: null })).toBe(false)
  expect(usableSetupAgent(undefined, true)).toBe(false)
})

test("only an agent New task can start counts as ready, so Setup never hands on one it can't use", () => {
  // The agents the App's New task lists (`/api/subagents`): Claude Code, Codex and the config agents.
  expect([...NEW_TASK_AGENTS].sort()).toEqual(
    (["claude-code", "codex", ...CONFIG_AGENTS] as NativeAgent[]).sort(),
  )
  const signedIn = (agent: NativeAgent): AgentHealth => ({
    agent,
    status: "available",
    path: `/tools/${agent}`,
    checkedAt: 1,
    version: "1.0.0",
    detail: null,
    accountCheck: { state: "signed-in", providers: 1, checkedAt: 1, source: "status" },
  })
  expect(usableSetupAgent(signedIn("oh-my-pi"))).toBe(false)
  expect(usableSetupAgent(signedIn("oh-my-pi"), true)).toBe(false)
  for (const agent of NEW_TASK_AGENTS) expect(usableSetupAgent(signedIn(agent))).toBe(true)
})

test("Claude Code and Codex come first, and a ready agent is never folded away", () => {
  const all = [...NATIVE_AGENTS]
  expect(setupReadyAgent(all, () => false)).toBeNull()
  expect(setupReadyAgent(all, (agent) => agent === "oh-my-pi" || agent === "codex")).toBe("codex")
  expect(setupReadyAgent(all, () => true)).toBe("claude-code")
  expect(setupReadyAgent(all, (agent) => agent === "cursor")).toBe("cursor")
  const quiet = setupAgentRows(all, () => false)
  expect(quiet.visible).toEqual(["claude-code", "codex"])
  expect(quiet.folded).toHaveLength(NATIVE_AGENTS.length - 2)
  expect(quiet.folded).not.toContain("codex")
  const cursor = setupAgentRows(all, (agent) => agent === "cursor")
  expect(cursor.visible).toEqual(["claude-code", "codex", "cursor"])
  expect(cursor.folded).not.toContain("cursor")
  // With every agent signed in only four rows stand; one being set up is always among them.
  const every = setupAgentRows(all, () => true)
  expect(every.visible).toHaveLength(4)
  const last = every.folded.at(-1) as (typeof all)[number]
  expect(
    setupAgentRows(
      all,
      () => true,
      (agent) => agent === last,
    ).visible,
  ).toContain(last)
  expect(setupAgentRows(["pi", "codex"], () => false)).toEqual({
    visible: ["codex"],
    folded: ["pi"],
  })
})

test("the setup terminal accepts only a native agent and operation, with no browser command or home", () => {
  const context = { kind: "agent-setup", agent: "codex", operation: "install" }
  expect(isTerminalContext(context)).toBe(true)
  expect(isTerminalContext({ ...context, operation: "sign-in" })).toBe(true)
  for (const wrong of [
    { ...context, agent: "other" },
    { ...context, operation: "exec" },
    { ...context, command: "echo unsafe" },
    { ...context, home: "/another/user" },
    { ...context, platform: "win32" },
    { ...context, agent: "codex\n" },
  ])
    expect(isTerminalContext(wrong)).toBe(false)
})
