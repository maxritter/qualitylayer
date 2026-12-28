import { describe, expect, test } from "bun:test"
import agents from "../../src/core/agents/agents.json"
import { NATIVE_AGENTS } from "../../src/core/agents/ids.ts"
import { PROTECTED_SETTINGS } from "../../src/core/run/contracts.ts"
import {
  AGENT_CAPABILITIES,
  launchSpec,
  ownPermissionNote,
  permissionModes,
  resolvePermission,
  supportsPermission,
} from "../../src/core/run/launch-spec.ts"

const task = { kind: "task" as const, task: "demo" }
const session = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa"
/** What a plain start appends last: the prompt, behind its flag when the agent has one. */
const promptArgs = (spec: ReturnType<typeof launchSpec>) => [
  ...(spec.capabilities.promptFlag ? [spec.capabilities.promptFlag] : []),
  spec.prompt,
]

/** The labels, in footer order, each agent's modes carry. */
const LABELS = {
  "claude-code": ["Auto", "Ask first", "Accept edits", "Bypass"],
  grok: ["Auto", "Ask first", "Accept edits", "Bypass"],
  codex: ["On request", "Ask first", "Auto review", "Full access"],
  cursor: ["Ask first", "Auto-review", "Run everything"],
  antigravity: ["Ask first", "Auto", "Accept edits", "Bypass"],
  copilot: ["Manual Approval", "Assisted Permissions", "Allow All"],
  opencode: ["Agent settings", "Auto-approve", "Bypass"],
  pi: [],
  "oh-my-pi": ["Ask first", "Accept edits", "Bypass"],
} as const

/** The exact arguments the A3 spike measured, with the level each mode belongs to. */
const MODES = {
  "claude-code": [
    ["auto", ["--permission-mode", "auto"], "fewer"],
    ["ask", ["--permission-mode", "manual"], "own"],
    ["accept-edits", ["--permission-mode", "acceptEdits"], "fewer"],
    ["bypass", ["--permission-mode", "bypassPermissions"], "bypass"],
  ],
  grok: [
    ["auto", ["--permission-mode", "auto"], "fewer"],
    ["ask", ["--permission-mode", "default"], "own"],
    ["accept-edits", ["--permission-mode", "acceptEdits"], "fewer"],
    ["bypass", ["--permission-mode", "bypassPermissions"], "bypass"],
  ],
  codex: [
    [
      "on-request",
      [
        ...["-c", 'approvals_reviewer="user"'],
        ...["--sandbox", "workspace-write", "--ask-for-approval", "on-request"],
      ],
      "own",
    ],
    ["ask", ["-c", 'approvals_reviewer="user"', "-s", "read-only", "-a", "on-request"], "own"],
    ["auto-review", ["--approve-for-me"], "fewer"],
    ["full-access", ["--dangerously-bypass-approvals-and-sandbox"], "bypass"],
  ],
  cursor: [
    ["ask", [], "own"],
    ["auto-review", ["--auto-review"], "fewer"],
    ["run-everything", ["--force"], "bypass"],
  ],
  antigravity: [
    ["ask", [], "own"],
    ["auto", ["--mode", "auto"], "fewer"],
    ["accept-edits", ["--mode", "accept-edits"], "fewer"],
    ["bypass", ["--dangerously-skip-permissions"], "bypass"],
  ],
  copilot: [
    ["ask", [], "own"],
    // Copilot's own names; Assisted Permissions is set through its settings file, not an argument
    // (launch-hooks.ts writes defaultPermissionMode).
    ["allow-tools", [], "fewer"],
    ["bypass", ["--allow-all"], "bypass"],
  ],
  opencode: [
    ["agent-settings", [], "own"],
    ["auto-approve", ["--auto"], "fewer"],
    // OpenCode's --auto approves every request; its explicit denies still apply (79087735e).
    ["bypass", ["--auto"], "bypass"],
  ],
  pi: [],
  "oh-my-pi": [
    ["ask", ["--approval-mode", "always-ask"], "own"],
    ["write", ["--approval-mode", "write"], "fewer"],
    ["yolo", ["--approval-mode", "yolo"], "bypass"],
  ],
} as const

describe("permission modes in the catalog", () => {
  test("every agent lists its real modes, with the labels the footer shows", () => {
    for (const agent of NATIVE_AGENTS)
      expect({ agent, labels: permissionModes(agent).map((mode) => mode.label) }).toEqual({
        agent,
        labels: [...LABELS[agent]],
      })
  })

  test("each mode has a label and a one-sentence hint for the footer's list", () => {
    for (const agent of NATIVE_AGENTS)
      for (const mode of permissionModes(agent)) {
        expect(mode.label.trim(), `${agent} ${mode.id} label`).not.toBe("")
        expect(mode.hint.trim(), `${agent} ${mode.id} hint`).not.toBe("")
        expect(mode.hint, `${agent} ${mode.id} hint`).not.toMatch(/\.$/)
      }
  })

  test("each mode carries its measured arguments and level, in order", () => {
    for (const agent of NATIVE_AGENTS)
      expect(
        permissionModes(agent).map((mode) => [mode.id, [...mode.args], mode.level] as const),
      ).toEqual(MODES[agent].map(([id, args, level]) => [id, [...args], level]))
  })

  test("mode ids are unique per agent and every catalog entry lists its modes", () => {
    for (const agent of NATIVE_AGENTS) {
      const ids = permissionModes(agent).map((mode) => mode.id)
      expect(new Set(ids).size).toBe(ids.length)
    }
    for (const entry of Object.values(agents))
      if (typeof entry === "object" && "capabilities" in entry)
        expect(Object.keys(entry.capabilities)).toContain("permissionModes")
    expect(permissionModes("other")).toEqual([])
  })

  test("supportsPermission is a lookup over the modes", () => {
    for (const agent of NATIVE_AGENTS)
      for (const level of ["own", "fewer", "bypass"] as const)
        expect({ agent, level, ok: supportsPermission(agent, level) }).toEqual({
          agent,
          level,
          ok:
            level === "own" ||
            // Pi asks nothing of its own, so its one way to run is Bypass (launch-spec.ts).
            (agent === "pi" && level === "bypass") ||
            permissionModes(agent).some((mode) => mode.level === level),
        })
    expect(supportsPermission("pi", "fewer")).toBe(false)
    expect(supportsPermission("opencode", "bypass")).toBe(true)
    expect(supportsPermission("claude-code", "bypass")).toBe(true)
    expect(supportsPermission("other", "fewer")).toBe(false)
  })

  test("the default row names where the agent's own setting comes from", () => {
    expect(ownPermissionNote("claude-code")).toBe("From Claude Code’s settings")
    expect(ownPermissionNote("codex", "on-request")).toBe("From Codex’s settings · on-request")
    expect(ownPermissionNote("pi")).toBe("Your agent’s settings")
    expect(ownPermissionNote("other", "plan")).toBe("Your agent’s settings · plan")
    for (const agent of NATIVE_AGENTS)
      expect(AGENT_CAPABILITIES[agent].permissionSource === null).toBe(
        permissionModes(agent).length === 0,
      )
  })
})

describe("permission modes at launch", () => {
  test("a mode adds exactly its arguments, for every agent", () => {
    for (const agent of NATIVE_AGENTS)
      for (const mode of permissionModes(agent)) {
        expect(resolvePermission(agent, undefined, mode.id).mode?.args).toEqual(mode.args)
        const spec = launchSpec({ agent, purpose: task, permMode: mode.id })
        expect({ agent, mode: mode.id, args: spec.args }).toEqual({
          agent,
          mode: mode.id,
          args: [...mode.args, ...promptArgs(spec)],
        })
      }
  })

  test("a mode's arguments follow a resume and a managed session id", () => {
    const resumed = launchSpec({
      agent: "codex",
      purpose: task,
      managed: true,
      resume: true,
      session,
      permMode: "ask",
    })
    expect(resumed.args.slice(0, 2)).toEqual(["resume", session])
    expect(resumed.args).toContain("-s")
    const claude = launchSpec({
      agent: "claude-code",
      purpose: task,
      managed: true,
      session,
      permMode: "ask",
    })
    expect(claude.args.join(" ")).toContain(`--session-id ${session} --permission-mode manual`)
  })

  test("a level without a mode id picks the first mode of that level; own adds nothing", () => {
    for (const agent of NATIVE_AGENTS)
      for (const perm of ["own", "fewer", "bypass"] as const) {
        if (!supportsPermission(agent, perm)) continue
        const first = permissionModes(agent).find((mode) => mode.level === perm)
        expect(resolvePermission(agent, perm).mode?.args).toEqual(
          perm === "own" ? undefined : first?.args,
        )
        const spec = launchSpec({ agent, purpose: task, perm })
        expect(spec.args).toEqual([
          ...(perm === "own" ? [] : (first?.args ?? [])),
          ...promptArgs(spec),
        ])
        expect(resolvePermission(agent, perm).level).toBe(perm)
      }
  })

  test("a mode and its level agree: the mode's level wins when only the mode is given", () => {
    for (const agent of NATIVE_AGENTS)
      for (const mode of permissionModes(agent)) {
        expect(resolvePermission(agent, undefined, mode.id)).toEqual({
          level: mode.level,
          mode,
        })
        expect(resolvePermission(agent, mode.level, mode.id).level).toBe(mode.level)
      }
    expect(resolvePermission("claude-code")).toEqual({ level: "own", mode: undefined })
  })

  test("an unknown mode, or a mode whose level disagrees with the given level, is refused", () => {
    expect(() => launchSpec({ agent: "claude-code", purpose: task, permMode: "yolo" })).toThrow(
      "no permission mode yolo",
    )
    expect(() => launchSpec({ agent: "pi", purpose: task, permMode: "ask" })).toThrow(
      "no permission mode ask",
    )
    expect(() => launchSpec({ agent: "codex", purpose: task, permMode: "auto" })).toThrow(
      "no permission mode auto",
    )
    expect(() =>
      launchSpec({ agent: "codex", purpose: task, perm: "own", permMode: "full-access" }),
    ).toThrow("belongs to the bypass level")
    expect(() => launchSpec({ agent: "pi", purpose: task, perm: "fewer" })).toThrow("own settings")
  })

  test("another agent never takes a mode", () => {
    expect(() =>
      launchSpec({
        agent: "other",
        purpose: task,
        permMode: "ask",
        otherAgent: { program: "/opt/agent", args: [] },
      }),
    ).toThrow("own settings")
  })

  test("OpenCode's plain start hands its permission level to its plugin, not an argument", () => {
    const spec = launchSpec({
      agent: "opencode",
      purpose: task,
      model: "openai/gpt-6.1-sol",
      permMode: "auto-approve",
    })
    expect(spec.env.QUALITYLAYER_OPENCODE_PERMISSION).toBe("fewer")
    expect(spec.args).not.toContain("--auto")
  })
})

describe("the mode is protected like the level", () => {
  test("a run choice of mode is a protected setting", () => {
    expect(PROTECTED_SETTINGS).toContain("permMode")
    expect(PROTECTED_SETTINGS).toContain("perm")
  })
})
