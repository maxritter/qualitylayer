import { afterEach, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { NATIVE_AGENTS, type NativeAgent } from "../../src/core/agents/ids.ts"
import { questionPickers } from "../../src/core/install/question-pickers.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const HOME = "/home/u"
const CLAUDE = `${HOME}/.claude/settings.json`
const CODEX = `${HOME}/.codex/config.toml`
const GROK = `${HOME}/.grok/config.toml`
const OPENCODE = `${HOME}/.config/opencode/opencode.jsonc`

const machine = () => memCtx({ env: { HOME } })
const installed =
  (...agents: NativeAgent[]) =>
  async (agent: NativeAgent) =>
    agents.includes(agent)
const entry = async (
  mem: ReturnType<typeof machine>,
  agent: NativeAgent,
  ...found: NativeAgent[]
) =>
  (await questionPickers(mem.ctx, installed(agent, ...found))).find(
    (picker) => picker.agent === agent,
  )

describe("each installed agent's question picker", () => {
  test("Claude Code is off when its permissions deny AskUserQuestion, and the reason names the rule", async () => {
    const mem = machine()
    await mem.ctx.fs.writeFile(
      CLAUDE,
      JSON.stringify({ permissions: { deny: ["Bash(rm:*)", "AskUserQuestion"] } }),
    )
    const picker = await entry(mem, "claude-code")
    expect(picker).toMatchObject({ agent: "claude-code", state: "off" })
    expect(picker?.reason).toContain("AskUserQuestion")
    expect(picker?.reason).toContain(CLAUDE)
  })

  test("Claude Code is ready without settings, with other denies, or with an allow rule", async () => {
    const mem = machine()
    expect(await entry(mem, "claude-code")).toEqual({ agent: "claude-code", state: "ready" })
    await mem.ctx.fs.writeFile(
      CLAUDE,
      JSON.stringify({
        permissions: { deny: ["Bash(rm:*)"], allow: ["AskUserQuestion"] },
      }),
    )
    expect(await entry(mem, "claude-code")).toEqual({ agent: "claude-code", state: "ready" })
    await mem.ctx.fs.writeFile(CLAUDE, "{ not json")
    expect(await entry(mem, "claude-code")).toEqual({ agent: "claude-code", state: "ready" })
  })

  test("Codex is off with default_mode_request_user_input = false, ready when true or unset", async () => {
    const mem = machine()
    await mem.ctx.fs.writeFile(CODEX, "[features]\ndefault_mode_request_user_input = false\n")
    const off = await entry(mem, "codex")
    expect(off).toMatchObject({ agent: "codex", state: "off" })
    expect(off?.reason).toContain("default_mode_request_user_input = false")
    for (const text of [
      "[features]\ndefault_mode_request_user_input = true\n",
      "[features]\n",
      "",
    ]) {
      await mem.ctx.fs.writeFile(CODEX, text)
      expect(await entry(mem, "codex")).toEqual({ agent: "codex", state: "ready" })
    }
  })

  test("Grok is off with features.ask_user_question = false", async () => {
    const mem = machine()
    await mem.ctx.fs.writeFile(GROK, "[features]\nask_user_question = false\n")
    const off = await entry(mem, "grok")
    expect(off).toMatchObject({ agent: "grok", state: "off" })
    expect(off?.reason).toContain("features.ask_user_question = false")
  })

  test("Grok without that setting follows its picker flag in agents.json", async () => {
    const mem = machine()
    await mem.ctx.fs.writeFile(GROK, "[toolset.ask_user_question]\ntimeout_enabled = false\n")
    const { default: agents } = await import("../../src/core/agents/agents.json")
    const picker = (agents.grok.capabilities as { picker: boolean }).picker
    expect(await entry(mem, "grok")).toMatchObject({ state: picker ? "ready" : "numbered" })
  })

  test("Pi is ready", async () => {
    expect(await entry(machine(), "pi")).toEqual({ agent: "pi", state: "ready" })
  })

  test("OpenCode is ready, and off when its permission config denies the question tool", async () => {
    const mem = machine()
    await mem.ctx.fs.writeFile(OPENCODE, '// mine\n{ "permission": { "bash": "ask" } }\n')
    expect(await entry(mem, "opencode")).toEqual({ agent: "opencode", state: "ready" })
    await mem.ctx.fs.writeFile(OPENCODE, '// mine\n{ "permission": { "question": "deny" } }\n')
    const off = await entry(mem, "opencode")
    expect(off).toMatchObject({ agent: "opencode", state: "off" })
    expect(off?.reason).toContain("question")
  })

  test("an agent whose picker flag is false reports numbered; Cursor does", async () => {
    const mem = machine()
    const all = await questionPickers(mem.ctx, installed(...NATIVE_AGENTS))
    expect(all.find((picker) => picker.agent === "cursor")).toMatchObject({ state: "numbered" })
    const { default: agents } = await import("../../src/core/agents/agents.json")
    for (const picker of all)
      if (!(agents[picker.agent].capabilities as { picker: boolean }).picker)
        expect(picker.state).toBe("numbered")
  })

  test("an agent that is not installed is left out, and the rest keep the agents' order", async () => {
    const mem = machine()
    const found = await questionPickers(mem.ctx, installed("cursor", "claude-code"))
    expect(found.map((picker) => picker.agent)).toEqual(["claude-code", "cursor"])
    expect(await questionPickers(mem.ctx, installed())).toEqual([])
  })
})

describe("qualitylayer doctor", () => {
  let repo: TmpRepo
  afterEach(() => repo?.cleanup())

  test("lists each installed agent's picker, and says what turned one off", async () => {
    repo = await tmpRepo()
    await Bun.write(
      join(repo.home, ".claude", "settings.json"),
      JSON.stringify({ permissions: { deny: ["AskUserQuestion"] } }),
    )
    await Bun.write(
      join(repo.home, ".codex", "config.toml"),
      "[features]\ndefault_mode_request_user_input = false\n",
    )
    const told = await repo.run(["doctor"])
    expect(told.code).toBe(0)
    const states = Object.fromEntries(
      (told.json.question_pickers as { agent: string; state: string }[]).map((p) => [
        p.agent,
        p.state,
      ]),
    )
    expect(states).toMatchObject({
      "claude-code": "off",
      codex: "off",
      pi: "ready",
      opencode: "ready",
      cursor: "numbered",
    })
    const message = String(told.json.message)
    expect(message).toContain(
      "Claude Code: question picker off (permissions.deny names AskUserQuestion",
    )
    expect(message).toContain("Codex: question picker off (default_mode_request_user_input = false")
    expect(message).toContain("Pi: question picker ready")
    expect(message).toContain("Cursor: questions are numbered choices")
  })
})
