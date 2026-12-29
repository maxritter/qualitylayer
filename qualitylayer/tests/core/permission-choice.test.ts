// Whether agents run without permission prompts: a new install does unless the person chooses otherwise, an
// install from before the question keeps what it had, and the choice reaches the agents' own settings.

import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { settingsCmd } from "../../src/cli/commands/settings.ts"
import { NATIVE_AGENTS } from "../../src/core/agents/ids.ts"
import { readConfig, settlePermissionChoice, writeConfig } from "../../src/core/config.ts"
import { withTodaysPermissions } from "../../src/core/config-permission.ts"
import { migrateLegacyConfig, rollbackLegacyConfig } from "../../src/core/factory/migration.ts"
import { readStandardOverlay } from "../../src/core/factory/overlay.ts"
import { configureAgents } from "../../src/core/install/agent-settings.ts"
import { readRecords, writeRecords } from "../../src/core/install/agent-settings-core.ts"
import { PROMPT_FREE_IDS } from "../../src/core/install/native-defaults.ts"
import { applyPermissionChoice } from "../../src/core/install/permission-choice.ts"
import { defaultPermissionChoice, resolvePermission } from "../../src/core/run/launch-spec.ts"
import { realCtx } from "../../src/ctx.ts"
import saved156 from "../fixtures/config-15.6.0.json" with { type: "json" }
import { memCtx } from "../helpers/memCtx.ts"

const OLD_RECORD = JSON.stringify({
  schema: 2,
  version: "15.6.0",
  installed: 1,
  entries: [],
  dirs: [],
})
const NEW_RECORD = JSON.stringify({ ...JSON.parse(OLD_RECORD), asksPermissions: true })

function home(files: Record<string, string> = {}) {
  const mem = memCtx()
  for (const [name, text] of Object.entries(files))
    mem.fs.files.set(`${mem.ctx.home}/${name}`, text)
  return mem.ctx
}
const choice = async (ctx: ReturnType<typeof home>) => {
  const { perm, permChosen } = await readConfig(ctx)
  return { perm, permChosen }
}

describe("a new install", () => {
  test("runs every agent without prompts and has not been asked", async () => {
    const ctx = home()
    expect(await choice(ctx)).toEqual({ perm: "bypass", permChosen: false })
    const config = await readConfig(ctx)
    for (const agent of NATIVE_AGENTS) {
      const { perm, permMode } = defaultPermissionChoice(config, agent)
      expect(resolvePermission(agent, perm, permMode).level, agent).toBe("bypass")
    }
  })

  test("still has not been asked after another setting was saved, or its settings were removed", async () => {
    const ctx = home({ "manifest.json": NEW_RECORD })
    expect(await choice(ctx)).toEqual({ perm: "bypass", permChosen: false })
    await writeConfig(ctx, { theme: "dark" })
    expect(await choice(ctx)).toEqual({ perm: "bypass", permChosen: false })
  })

  test("a choice, either one, is the answer for good", async () => {
    for (const perm of ["own", "bypass"] as const) {
      const ctx = home()
      await writeConfig(ctx, { perm })
      expect(await choice(ctx)).toEqual({ perm, permChosen: true })
    }
  })
})

describe("an install from 15.6.0", () => {
  test("keeps the level its settings file holds, whether chosen or the old default", async () => {
    for (const perm of ["bypass", "own", "fewer"] as const) {
      const ctx = home({
        "manifest.json": OLD_RECORD,
        "config.json": JSON.stringify({ ...saved156, perm }),
      })
      expect(await choice(ctx)).toEqual({ perm, permChosen: true })
      await settlePermissionChoice(ctx)
      await ctx.fs.writeFile(`${ctx.home}/manifest.json`, NEW_RECORD)
      expect(await choice(ctx)).toEqual({ perm, permChosen: true })
    }
  })

  test("with no saved settings keeps running without prompts, also once its record is renewed", async () => {
    const ctx = home({ "manifest.json": OLD_RECORD })
    expect(await choice(ctx)).toEqual({ perm: "bypass", permChosen: true })
    await settlePermissionChoice(ctx)
    await ctx.fs.writeFile(`${ctx.home}/manifest.json`, NEW_RECORD)
    expect(await choice(ctx)).toEqual({ perm: "bypass", permChosen: true })
  })

  test("with a settings file that cannot be read leaves the file alone", async () => {
    const ctx = home({ "manifest.json": OLD_RECORD, "config.json": "{ broken" })
    await settlePermissionChoice(ctx)
    expect(await ctx.fs.readFile(`${ctx.home}/config.json`)).toBe("{ broken")
  })
})

test("moving the settings to factories keeps the level of an older install that never named one", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ql-perm-"))
  await Bun.write(`${dir}/manifest.json`, OLD_RECORD)
  const rawBytes = new TextEncoder().encode('{ "theme": "dark" }')
  const moved = await migrateLegacyConfig({ rawBytes, home: dir, now: 1 })
  expect(moved.status).toBe("migrated")
  const { perm, permChosen } = await Bun.file(`${dir}/config.json`).json()
  await rm(dir, { recursive: true, force: true })
  expect({ perm, permChosen }).toEqual({ perm: "bypass", permChosen: true })
})

describe("the agents' own settings", () => {
  const CLAUDE = "/fake-home/u/.claude/settings.json"
  const CODEX = "/fake-home/u/.codex/config.toml"
  function machine(files: Record<string, string>) {
    const mem = memCtx({ env: { HOME: "/fake-home/u" } })
    mem.ctx.home = "/fake-home/u/.qualitylayer"
    for (const [path, text] of Object.entries({ [CLAUDE]: "{}\n", [CODEX]: "", ...files }))
      mem.fs.files.set(path, text)
    mem.fs.dirs.add("/fake-home/u/.claude").add("/fake-home/u/.codex")
    return mem.ctx
  }

  test("an install sets them, unless the person keeps the prompts first", async () => {
    const ctx = machine({})
    await writeConfig(ctx, { perm: "own" })
    const set = (await configureAgents(ctx)).filter((row) => row.done).map((row) => row.id)
    expect(set.filter((id) => PROMPT_FREE_IDS.has(id))).toEqual([])
    expect(JSON.parse(await ctx.fs.readFile(CLAUDE)).permissions).toBeUndefined()
    expect(await ctx.fs.readFile(CODEX)).not.toContain("approval_policy")

    await writeConfig(ctx, { perm: "bypass" })
    const then = (await configureAgents(ctx)).filter((row) => row.done).map((row) => row.id)
    expect(then.sort()).toEqual([...PROMPT_FREE_IDS].sort())
    expect(await ctx.fs.readFile(CODEX)).toContain('approval_policy = "never"')

    const fresh = machine({})
    const byDefault = (await configureAgents(fresh)).filter((row) => row.done).map((row) => row.id)
    expect(byDefault.filter((id) => PROMPT_FREE_IDS.has(id)).sort()).toEqual(
      [...PROMPT_FREE_IDS].sort(),
    )
  })

  test("an upgrade removes the old install's bypass when prompts were kept", async () => {
    const ctx = machine({})
    await configureAgents(ctx)
    expect(await ctx.fs.readFile(CLAUDE)).toContain("bypassPermissions")
    expect(await ctx.fs.readFile(CODEX)).toContain("danger-full-access")
    await ctx.fs.writeFile(`${ctx.home}/manifest.json`, OLD_RECORD)
    await ctx.fs.writeFile(`${ctx.home}/config.json`, JSON.stringify({ ...saved156, perm: "own" }))
    await settlePermissionChoice(ctx)
    await ctx.fs.writeFile(`${ctx.home}/manifest.json`, NEW_RECORD)
    await configureAgents(ctx)
    await configureAgents(ctx)
    expect(await ctx.fs.readFile(CLAUDE)).not.toContain("bypassPermissions")
    expect(await ctx.fs.readFile(CLAUDE)).not.toContain("skipDangerousModePermissionPrompt")
    expect(await ctx.fs.readFile(CODEX)).not.toContain("approval_policy")
    expect(await ctx.fs.readFile(CODEX)).not.toContain("sandbox_mode")
  })

  test("an agent following its own settings keeps its prompts on update", async () => {
    const ctx = machine({})
    await configureAgents(ctx)
    await writeConfig(ctx, { agents: { codex: { permMode: "own" } } })
    await configureAgents(ctx)
    expect(await ctx.fs.readFile(CODEX)).not.toContain("danger-full-access")
    expect(await ctx.fs.readFile(CLAUDE)).toContain("bypassPermissions")
  })

  test("an update drops retired installer hooks and keeps other SessionStart hooks", async () => {
    const theirs = { hooks: [{ type: "command", command: "echo mine" }] }
    const command = "qualitylayer hook retired"
    const owned = { hooks: [{ type: "command", command }] }
    const id = "claude-code:retired-hook"
    const ctx = machine({
      [CLAUDE]: JSON.stringify({ hooks: { SessionStart: [theirs, owned] } }),
    })
    await writeRecords(ctx, {
      applied: [
        {
          id,
          file: CLAUDE,
          key: {
            format: "json",
            path: ["hooks", "SessionStart"],
            hook: command,
            value: [theirs, owned],
          },
          previous: [theirs],
          applied: 1,
        },
      ],
      seen: [id],
    })
    await configureAgents(ctx)

    const settings = JSON.parse(await ctx.fs.readFile(CLAUDE))
    expect(settings.hooks.SessionStart).toEqual([
      theirs,
      {
        matcher: "compact",
        hooks: [
          { type: "command", command: expect.stringContaining("hook memory-compact"), timeout: 10 },
        ],
      },
    ])
    const records = await readRecords(ctx)
    expect(records.seen).not.toContain(id)
    expect(records.applied.some((record) => record.id === id)).toBe(false)
  })

  test("a policy of the person's own in Codex stays as it is", async () => {
    const mine = 'approval_policy = "on-request"\n'
    const ctx = machine({ [CODEX]: mine })
    await configureAgents(ctx)
    const text = await ctx.fs.readFile(CODEX)
    expect(text).toContain(mine.trim())
    expect(text).not.toContain("danger-full-access")
  })
})

test("before an install the choice is only saved", async () => {
  const ctx = home()
  await writeConfig(ctx, { perm: "bypass" })
  expect(await applyPermissionChoice(ctx)).toMatchObject({ ok: expect.any(Boolean) })
  expect(await ctx.fs.exists(`${ctx.home}/agent-settings.json`)).toBe(false)
})

test("putting the older settings back never loosens what agents may do", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ql-perm-"))
  const older = JSON.stringify({ theme: "dark", perm: "bypass" })
  await Bun.write(`${dir}/config.json`, older)
  await migrateLegacyConfig({ rawBytes: new TextEncoder().encode(older), home: dir, now: 1 })
  const moved = await Bun.file(`${dir}/config.json`).json()
  await rollbackLegacyConfig(dir, 2)
  expect(await Bun.file(`${dir}/config.json`).text()).toBe(older)
  moved.perm = "own"
  moved.agents.codex.permMode = "ask"
  await Bun.write(`${dir}/config.json`, JSON.stringify(moved))
  await rollbackLegacyConfig(dir, 3)
  const back = await Bun.file(`${dir}/config.json`).json()
  await rm(dir, { recursive: true, force: true })
  expect(back).toMatchObject({ theme: "dark", perm: "own", agents: { codex: { permMode: "ask" } } })
})

test("a remembered start from before comes back with today's level, not its own", () => {
  const lastStart = { agent: "codex", model: "m", perm: "bypass", permMode: "full-access", at: 1 }
  const older = JSON.stringify({ perm: "bypass", planning: { defaults: { a: 1 }, lastStart } })
  const back = (now: unknown) =>
    JSON.parse(withTodaysPermissions(older, JSON.stringify(now))).planning
  // The person kept the prompts, whichever agent today's own remembered start names.
  expect(back({ perm: "own", planning: { lastStart: { agent: "claude-code" } } })).toEqual({
    defaults: { a: 1 },
    lastStart: { ...lastStart, perm: "own", permMode: "" },
  })
  // One agent's own default mode counts, too, under a general level without prompts.
  expect(back({ perm: "bypass", agents: { codex: { permMode: "ask" } } }).lastStart).toMatchObject({
    perm: "own",
    permMode: "ask",
  })
  expect(back({ perm: "bypass" }).lastStart).toEqual(lastStart)
})

test("older settings that name no level do not bring the default back over a kept prompt", () => {
  const today = JSON.stringify({ perm: "own", permChosen: true })
  expect(JSON.parse(withTodaysPermissions('{"theme":"dark"}', today)).perm).toBe("own")
})

const askFirst = {
  agent: "codex",
  model: "gpt-6.3-astra",
  effort: "high",
  runWhere: "app",
  works: "checkout",
  perm: "own",
  permMode: "ask",
}

test("rollback keeps today's stricter remembered permission even under a bypass default", async () => {
  const lastStart = askFirst
  const dir = await mkdtemp(join(tmpdir(), "ql-perm-"))
  try {
    const ctx = realCtx({ cwd: dir, env: { HOME: dir, QUALITYLAYER_HOME: dir } })
    const config = { ...saved156, planning: { ...saved156.planning, lastStart } }
    const rawBytes = new TextEncoder().encode(JSON.stringify(config))
    await Bun.write(join(dir, "config.json"), rawBytes)
    expect((await migrateLegacyConfig({ rawBytes, home: dir, now: 1 })).status).toBe("migrated")
    await rollbackLegacyConfig(dir, 2)
    expect((await readConfig(ctx)).planning.lastStart).toMatchObject(lastStart)
    expect((await readStandardOverlay(ctx)).diagnostics).toEqual([])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  const today = JSON.stringify({ perm: "bypass", planning: { lastStart } })
  expect(withTodaysPermissions(today, today)).toBe(today)
  // After planning with another agent the old start must not inherit the broader global default.
  expect(withTodaysPermissions(today, JSON.stringify({ perm: "bypass" }))).toBe(today)
  const older = JSON.stringify({
    perm: "bypass",
    planning: { lastStart: { ...lastStart, perm: "bypass", permMode: "full-access" } },
  })
  expect(JSON.parse(withTodaysPermissions(older, today)).planning.lastStart).toEqual(lastStart)
})

test("rollback keeps a more recent prompt choice ahead of retained planning runs", () => {
  const lastStart = { ...askFirst, at: 30 }
  const today = JSON.stringify({ perm: "bypass", planning: { lastStart } })
  for (const before of [null, { ...lastStart, at: 10, perm: "bypass", permMode: "full-access" }]) {
    const backup = JSON.stringify({ perm: "bypass", planning: { lastStart: before } })
    expect(JSON.parse(withTodaysPermissions(backup, today)).planning.lastStart).toEqual(lastStart)
  }
})

test("settings set perm own cannot turn a remembered Ask first into Full access", async () => {
  const ctx = home()
  await writeConfig(ctx, { agents: { codex: { permMode: "full-access" } } })
  await writeConfig(ctx, { planning: { lastStart: askFirst } })
  expect((await settingsCmd(ctx, ["set", "perm", "own"])).ok).toBe(true)
  const config = await readConfig(ctx)
  expect(defaultPermissionChoice(config, "codex", config.planning.lastStart)).toEqual({
    perm: "own",
    permMode: "ask",
  })
})
