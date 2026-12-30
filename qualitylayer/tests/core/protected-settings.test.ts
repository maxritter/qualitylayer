// What only the person may change: the route and the command line both ask this.
import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { settingsCmd } from "../../src/cli/commands/settings.ts"
import { readConfig, writeConfig } from "../../src/core/config.ts"
import { touchesProtectedSettings } from "../../src/core/run/contracts.ts"
import { agentChat } from "../helpers/agentChat.ts"
import { memCtx } from "../helpers/memCtx.ts"

describe("touchesProtectedSettings", () => {
  test("run settings, the shell and another agent are protected", () => {
    for (const patch of [
      { perm: "fewer" },
      { perm: "own" },
      { permChosen: true },
      { permMode: "ask" },
      { typeFrom: "anyPaired" },
      { onQuit: "stop" },
      { otherAgent: { program: "/opt/aider" } },
      { terminal: { shell: { program: "/bin/zsh" } } },
      { terminal: { shell: { args: ["-i"] } } },
      { updates: { channel: "beta" } },
      { pullRequests: { watch: true } },
      { pullRequests: { watch: false } },
    ])
      expect(touchesProtectedSettings(patch), JSON.stringify(patch)).toBe(true)
  })

  test("an agent's command, arguments, folder and default permission mode are protected, in any agent's entry", () => {
    for (const key of ["command", "args", "configDir", "permMode"])
      for (const agent of ["claude-code", "codex", "cursor", "grok"])
        expect(touchesProtectedSettings({ agents: { [agent]: { [key]: "x" } } })).toBe(true)
    expect(
      touchesProtectedSettings({ agents: { pi: { enabled: false }, codex: { args: [] } } }),
    ).toBe(true)
  })

  test("the ordinary switches are not", () => {
    for (const patch of [
      {},
      { theme: "dark" },
      { editor: "zed" },
      { agentView: "terminal" },
      { agents: { codex: { enabled: false } } },
      { agents: {} },
      { agents: null },
      { agents: "codex" },
      { notifications: { sound: false } },
      { sessions: { idleStop: "2h" } },
      { limits: { resumeAfterReset: false } },
      { pullRequests: {} },
      { pullRequests: null },
    ])
      expect(touchesProtectedSettings(patch), JSON.stringify(patch)).toBe(false)
  })
})

describe("qualitylayer settings set", () => {
  test("changes what runs without the person only with their own words about it", async () => {
    const root = await mkdtemp(join(tmpdir(), "ql-settings-asked-"))
    try {
      const said = "Fix the login bug in the permissions table."
      for (const [key, value, words, other] of [
        ["perm", "bypass", "Run my agents without permission prompts.", said],
        ["agents.codex.permMode", "full-access", "Codex gets full access as its permission mode."],
        ["agents.codex.command", "/opt/codex", "Use /opt/codex for Codex.", "Fix Codex."],
        ["agents.codex.args", '["--search"]', "Start Codex with --search."],
        ["typeFrom", "anyPaired", "Any paired browser may type in a session."],
        ["terminal.shell.program", "/bin/zsh", "Take /bin/zsh as the shell."],
      ] as const) {
        const ctx = await agentChat(root, root, [words, other ?? said])
        const set = (...more: string[]) => settingsCmd(ctx, ["set", key, value, ...more])
        const before = await settingsCmd(ctx, ["get", key])
        const silent = await set()
        // The refusal carries a sentence that works once the person types it.
        const such = silent.ok ? "" : (/for example: (.*)$/.exec(silent.error.message)?.[1] ?? "")
        expect((await set("--asked", other ?? said)).ok, key).toBe(false)
        expect((await set("--asked", such)).ok, `${key}: not typed`).toBe(false)
        expect(await settingsCmd(ctx, ["get", key])).toEqual(before)
        expect((await set("--asked", words)).ok, key).toBe(true)
        const typed = await agentChat(root, root, [such])
        expect((await settingsCmd(typed, ["set", key, value, "--asked", such])).ok, such).toBe(true)
      }
      const ctx = await agentChat(root, root, ["Set the permission prompts to bypass."])
      for (const [key, value] of [
        ["permChosen", "true"],
        ["agents", '{"codex":{"permMode":"full-access"}}'],
        ["terminal", '{"shell":{"program":"/bin/zsh","args":["-i"]}}'],
        ["planning", '{"lastStart":{"agent":"codex","perm":"bypass"}}'],
      ] as const)
        expect(
          (
            await settingsCmd(ctx, [
              "set",
              key,
              value,
              "--asked",
              "Set the permission prompts to bypass.",
            ])
          ).ok,
          key,
        ).toBe(false)
      // Skipping an approval takes a whole sentence of the last half hour, for it stays.
      const never = "Never switch off my approvals. Leise bitte!"
      const chat = await agentChat(root, root, [never])
      const skip = async (words: string, later = 0) => {
        const clock = { ...chat.clock, now: () => Date.now() + later }
        const reply = await settingsCmd({ ...chat, clock }, [
          ...["set", "gateMode", "autonomous", "--asked", words],
        ])
        return reply.ok ? reply.data : reply.error.message
      }
      expect(await skip("switch off my approvals")).toBe(
        "They wrote: “Never switch off my approvals.”. If that says so: `qualitylayer settings set gateMode autonomous --asked 'Never switch off my approvals.'`",
      )
      expect(await skip("Leise bitte!", 31 * 60_000)).toContain("more than half an hour ago")
      expect((await readConfig(chat)).gateMode).toBe("two-gates")
      expect(await skip("leise bitte")).toMatchObject({ value: "autonomous", asked: never })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("lets an agent make agents ask again, and leaves Setup's question to the person", async () => {
    const { ctx } = memCtx()
    expect((await settingsCmd(ctx, ["set", "perm", "own"])).ok).toBe(true)
    expect(await readConfig(ctx)).toMatchObject({ perm: "own", permChosen: false })
    await writeConfig(ctx, { perm: "bypass" })
    expect((await settingsCmd(ctx, ["set", "perm", "bypass"])).ok).toBe(false)
    expect((await settingsCmd(ctx, ["set", "perm", "own"])).ok).toBe(true)
    expect(await readConfig(ctx)).toMatchObject({ perm: "own", permChosen: true })
  })

  test("sets a plain shell's arguments, which start no agent (Max, 19 December)", async () => {
    const { ctx } = memCtx()
    expect((await settingsCmd(ctx, ["set", "terminal.shell.args", '["-i"]'])).ok).toBe(true)
    expect((await readConfig(ctx)).terminal.shell.args).toEqual(["-i"])
    const whole = await settingsCmd(ctx, ["set", "terminal", '{"shell":{"args":["-l","-i"]}}'])
    expect(whole.ok).toBe(true)
    expect((await readConfig(ctx)).terminal.shell).toEqual({ program: "", args: ["-l", "-i"] })
    // Still validated as the App's save is.
    expect((await settingsCmd(ctx, ["set", "terminal.shell.args", '{"x":1}'])).ok).toBe(false)
  })

  test("sets the other protected settings, as decided on 9 November", async () => {
    const { ctx } = memCtx()
    for (const [key, value] of [
      ["onQuit", "stop"],
      ["agents.grok.configDir", "/work/grok"],
      ["updates.channel", "beta"],
      ["pullRequests.watch", "false"],
    ]) {
      const result = await settingsCmd(ctx, ["set", key as string, value as string])
      expect(result.ok, key).toBe(true)
    }
    const read = await readConfig(ctx)
    expect([
      read.onQuit,
      read.agents.grok.configDir,
      read.updates.channel,
      read.pullRequests.watch,
    ]).toEqual(["stop", "/work/grok", "beta", false])
    // The App's route still asks for a key-paired browser for each of them.
    for (const patch of [
      { onQuit: "stop" },
      { agents: { grok: { configDir: "/work/grok" } } },
      { updates: { channel: "beta" } },
      { pullRequests: { watch: false } },
    ])
      expect(touchesProtectedSettings(patch)).toBe(true)
  })

  test("still validates what it now sets", async () => {
    const { ctx } = memCtx()
    expect((await settingsCmd(ctx, ["set", "onQuit", "never"])).ok).toBe(false)
    expect((await settingsCmd(ctx, ["set", "updates.channel", "nightly"])).ok).toBe(false)
    expect((await settingsCmd(ctx, ["set", "pullRequests.watch", "maybe"])).ok).toBe(false)
  })

  test("still changes the ordinary switches and reads every key", async () => {
    const { ctx } = memCtx()
    expect((await settingsCmd(ctx, ["set", "agents.codex.enabled", "false"])).ok).toBe(true)
    expect((await settingsCmd(ctx, ["set", "editor", "cursor"])).ok).toBe(true)
    expect((await settingsCmd(ctx, ["set", "sessions.idleStop", "2h"])).ok).toBe(true)
    expect((await settingsCmd(ctx, ["set", "notifications.sound", "false"])).ok).toBe(true)
    const read = await readConfig(ctx)
    expect([read.agents.codex.enabled, read.editor, read.sessions.idleStop]).toEqual([
      false,
      "cursor",
      "2h",
    ])
    expect(await settingsCmd(ctx, ["get", "agents.codex.command"])).toEqual({
      ok: true,
      data: { key: "agents.codex.command", value: "" },
    })
    expect(await settingsCmd(ctx, ["get", "terminal.shell.args"])).toEqual({
      ok: true,
      data: { key: "terminal.shell.args", value: [] },
    })
    expect(await settingsCmd(ctx, ["get", "updates.channel"])).toEqual({
      ok: true,
      data: { key: "updates.channel", value: undefined },
    })
    expect((await settingsCmd(ctx, ["set", "editor", "emacs"])).ok).toBe(false)
    expect((await settingsCmd(ctx, ["get", "taskRows"])).ok).toBe(false)
  })
})
