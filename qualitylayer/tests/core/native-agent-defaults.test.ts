import { expect, test } from "bun:test"
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { configureAgents, revertAgentSettings } from "../../src/core/install/agent-settings.ts"
import { launchSpec } from "../../src/core/run/launch-spec.ts"
import { realCtx } from "../../src/ctx.ts"
import {
  permissionChoices,
  permissionLabel,
} from "../../src/ui/agent-window/conversation/footer-values.ts"
import { defaultModes } from "../../src/ui/settings/agent-facts.tsx"
import { memCtx } from "../helpers/memCtx.ts"

const HOME = "/home/u"
const CLAUDE = `${HOME}/.claude/settings.json`
const CODEX = `${HOME}/.codex/config.toml`

test.skipIf(process.platform === "win32")(
  "unreadable or read-only native configs retain their real bytes and acquire no permission journal",
  async () => {
    const home = await mkdtemp(join(tmpdir(), "ql-native-protected-"))
    const folder = join(home, ".codex"),
      file = join(folder, "config.toml")
    await mkdir(folder)
    const ctx = realCtx({
      env: { HOME: home, QUALITYLAYER_HOME: join(home, ".qualitylayer"), PATH: "/usr/bin:/bin" },
      cwd: home,
    })
    ctx.runtime = undefined
    await mkdir(ctx.home, { recursive: true })
    await writeFile(join(ctx.home, "config.json"), '{ "perm": "bypass" }')
    try {
      for (const mode of [0o000, 0o200, 0o444]) {
        const before =
          mode === 0o444
            ? 'foreign = "keep read-only"\n'
            : 'approval_policy = "on-request"\nforeign = "keep unreadable"\n'
        await writeFile(file, before)
        await chmod(file, mode)
        try {
          await configureAgents(ctx)
        } catch {
          /* A protected config may refuse setup; its data must stay. */
        }
        await chmod(file, 0o600)
        expect(await readFile(file, "utf8")).toBe(before)
        const journal = await ctx.fs.readFile(join(ctx.home, "agent-settings.json")).then(
          (text) => JSON.parse(text),
          () => ({ applied: [] }),
        )
        expect(
          journal.applied.filter((item: { id: string }) => item.id.startsWith("codex:permission-")),
        ).toEqual([])
      }
      await rm(file)
      await configureAgents(ctx)
      expect(Bun.TOML.parse(await readFile(file, "utf8"))).toMatchObject({
        approval_policy: "never",
        sandbox_mode: "danger-full-access",
      })
    } finally {
      await chmod(file, 0o600).catch(() => {})
      await rm(home, { recursive: true, force: true })
    }
  },
)

test("a genuinely absent native config still gets the complete permission pair", async () => {
  const mem = machine()
  await mem.ctx.fs.mkdir(`${HOME}/.codex`)
  expect(await mem.ctx.fs.exists(CODEX)).toBe(false)
  await configureAgents(mem.ctx)
  expect(Bun.TOML.parse(await mem.ctx.fs.readFile(CODEX))).toMatchObject({
    approval_policy: "never",
    sandbox_mode: "danger-full-access",
  })
})
function machine(extra: Record<string, string> = {}) {
  const mem = memCtx({ env: { HOME, ...extra } })
  mem.ctx.home = `${HOME}/.qualitylayer`
  // Only someone who runs agents without prompts gets the native permission defaults.
  mem.fs.files.set(`${mem.ctx.home}/config.json`, '{ "perm": "bypass" }')
  return mem
}

test("fresh native defaults enable Claude tools and write Codex's permission pair together", async () => {
  const mem = machine()
  await mem.ctx.fs.writeFile(CLAUDE, "{}\n")
  await mem.ctx.fs.writeFile(CODEX, 'model = "gpt-6-sol"\n')
  const writes: Record<string, unknown>[] = []
  const write = mem.ctx.fs.atomicWrite.bind(mem.ctx.fs)
  mem.ctx.fs.atomicWrite = async (path, text, options) => {
    if (path === CODEX) writes.push(Bun.TOML.parse(text) as Record<string, unknown>)
    return write(path, text, options)
  }
  await configureAgents(mem.ctx)
  const claude = JSON.parse(await mem.ctx.fs.readFile(CLAUDE))
  expect(claude.env.CLAUDE_CODE_ENABLE_TODO_TOOLS).toBe("1")
  expect(claude.env.CLAUDE_CODE_ENABLE_TASKS).toBe("1")
  expect(claude.permissions.defaultMode).toBe("bypassPermissions")
  const codex = Bun.TOML.parse(await mem.ctx.fs.readFile(CODEX)) as Record<string, unknown>
  expect(codex).toMatchObject({ approval_policy: "never", sandbox_mode: "danger-full-access" })
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatchObject({ approval_policy: "never", sandbox_mode: "danger-full-access" })
  expect(codex.features).toMatchObject({ default_mode_request_user_input: true })
  expect(await mem.ctx.fs.readFile(CODEX)).not.toContain("tools.update_plan")
})

test("explicit disabled tools, native Auto and user permission settings survive update and repair", async () => {
  const mem = machine()
  await mem.ctx.fs.writeFile(
    CLAUDE,
    JSON.stringify({
      env: { CLAUDE_CODE_ENABLE_TODO_TOOLS: "0", CLAUDE_CODE_ENABLE_TASKS: "0" },
      permissions: { defaultMode: "auto" },
    }),
  )
  await mem.ctx.fs.writeFile(
    CODEX,
    'approval_policy = "on-request"\nsandbox_mode = "workspace-write"\n[features]\ndefault_mode_request_user_input = false\n',
  )
  for (const options of [{}, {}, { repair: "claude-code" as const }, { repair: "codex" as const }])
    await configureAgents(mem.ctx, options)
  expect(JSON.parse(await mem.ctx.fs.readFile(CLAUDE))).toMatchObject({
    env: { CLAUDE_CODE_ENABLE_TODO_TOOLS: "0", CLAUDE_CODE_ENABLE_TASKS: "0" },
    permissions: { defaultMode: "auto" },
  })
  expect(Bun.TOML.parse(await mem.ctx.fs.readFile(CODEX))).toMatchObject({
    approval_policy: "on-request",
    sandbox_mode: "workspace-write",
    features: { default_mode_request_user_input: false },
  })
})

test("a failed paired config replacement writes neither a half policy nor success records", async () => {
  const mem = machine()
  const original = 'model = "gpt-6-sol"\n'
  await mem.ctx.fs.writeFile(CODEX, original)
  const write = mem.ctx.fs.atomicWrite.bind(mem.ctx.fs)
  mem.ctx.fs.atomicWrite = async (path, text, options) => {
    if (path === CODEX) throw new Error("synthetic replacement failure")
    return write(path, text, options)
  }
  await expect(configureAgents(mem.ctx)).rejects.toThrow("synthetic replacement failure")
  expect(await mem.ctx.fs.readFile(CODEX)).toBe(original)
  expect(await mem.ctx.fs.exists(`${mem.ctx.home}/agent-settings.json`)).toBe(false)
  mem.ctx.fs.atomicWrite = write
  await configureAgents(mem.ctx)
  expect(Bun.TOML.parse(await mem.ctx.fs.readFile(CODEX))).toMatchObject({
    approval_policy: "never",
    sandbox_mode: "danger-full-access",
  })
})

for (const policy of [
  'approval_policy = "on-request"\n',
  'sandbox_mode = "read-only"\n',
  'default_permissions = ":workspace"\n',
  "[sandbox_workspace_write]\nnetwork_access = false\n",
  '[profiles.work]\napproval_policy = "on-request"\n',
  "[permissions.local]\n",
])
  test(`an existing Codex policy never receives half of a new permission default: ${policy.split("\n")[0]}`, async () => {
    const mem = machine()
    await mem.ctx.fs.writeFile(CODEX, policy)
    await configureAgents(mem.ctx)
    const changed = Bun.TOML.parse(await mem.ctx.fs.readFile(CODEX)) as Record<string, unknown>
    if (!policy.startsWith("approval_policy")) expect(changed.approval_policy).toBeUndefined()
    if (!policy.startsWith("sandbox_mode")) expect(changed.sandbox_mode).toBeUndefined()
    expect(await mem.ctx.fs.readFile(CODEX)).toContain(policy.trim())
  })

test("historical removal stays removed, and enabled old spellings remain personal", async () => {
  const mem = machine()
  await mem.ctx.fs.writeFile(CLAUDE, JSON.stringify({ env: { CLAUDE_CODE_ENABLE_TASKS: "true" } }))
  await mem.ctx.fs.writeFile(
    `${mem.ctx.home}/agent-settings.json`,
    JSON.stringify({ seen: ["claude-code:task-list"], applied: [] }),
  )
  await configureAgents(mem.ctx)
  const changed = JSON.parse(await mem.ctx.fs.readFile(CLAUDE))
  expect(changed.env.CLAUDE_CODE_ENABLE_TODO_TOOLS).toBeUndefined()
  expect(changed.env.CLAUDE_CODE_ENABLE_TASKS).toBe("true")
  await revertAgentSettings(mem.ctx)
  expect(JSON.parse(await mem.ctx.fs.readFile(CLAUDE))).toEqual({
    env: { CLAUDE_CODE_ENABLE_TASKS: "true" },
  })
})

test("a Claude permission and disabled task choice made after recommendations remain personal", async () => {
  const mem = machine()
  await mem.ctx.fs.writeFile(CLAUDE, "{}\n")
  const read = mem.ctx.fs.readFile.bind(mem.ctx.fs)
  let reads = 0
  mem.ctx.fs.readFile = async (path) => {
    if (path === CLAUDE && ++reads === 2)
      await mem.ctx.fs.writeFile(
        CLAUDE,
        JSON.stringify({
          permissions: { defaultMode: "auto" },
          env: { CLAUDE_CODE_ENABLE_TASKS: "0" },
        }),
      )
    return read(path)
  }
  await configureAgents(mem.ctx)
  expect(JSON.parse(await mem.ctx.fs.readFile(CLAUDE))).toMatchObject({
    permissions: { defaultMode: "auto" },
    env: { CLAUDE_CODE_ENABLE_TASKS: "0" },
  })
  await revertAgentSettings(mem.ctx)
  expect(JSON.parse(await mem.ctx.fs.readFile(CLAUDE))).toEqual({
    permissions: { defaultMode: "auto" },
    env: { CLAUDE_CODE_ENABLE_TASKS: "0" },
  })
})

for (const env of [{}, { PERSONAL: "kept" }])
  test(`uninstall preserves a pre-existing environment object: ${JSON.stringify(env)}`, async () => {
    const mem = machine()
    await mem.ctx.fs.writeFile(CLAUDE, JSON.stringify({ env }))
    await configureAgents(mem.ctx)
    const current = JSON.parse(await mem.ctx.fs.readFile(CLAUDE))
    delete current.env.CLAUDE_CODE_ENABLE_TODO_TOOLS
    await mem.ctx.fs.writeFile(CLAUDE, JSON.stringify(current))
    await revertAgentSettings(mem.ctx)
    expect(JSON.parse(await mem.ctx.fs.readFile(CLAUDE))).toEqual({ env })
  })

test("disabled Bypass remains authoritative and late Codex policy is not overwritten", async () => {
  const mem = machine()
  await mem.ctx.fs.writeFile(
    CLAUDE,
    JSON.stringify({ permissions: { disableBypassPermissionsMode: "disable" } }),
  )
  await mem.ctx.fs.writeFile(CODEX, "")
  const read = mem.ctx.fs.readFile.bind(mem.ctx.fs)
  let reads = 0
  mem.ctx.fs.readFile = async (path) => {
    if (path === CODEX && ++reads === 2)
      await mem.ctx.fs.writeFile(
        CODEX,
        'approval_policy = "on-request"\nsandbox_mode = "read-only"\n',
      )
    return read(path)
  }
  await configureAgents(mem.ctx)
  expect(JSON.parse(await mem.ctx.fs.readFile(CLAUDE)).permissions).toEqual({
    disableBypassPermissionsMode: "disable",
  })
  expect(Bun.TOML.parse(await mem.ctx.fs.readFile(CODEX))).toMatchObject({
    approval_policy: "on-request",
    sandbox_mode: "read-only",
  })
})

test("native defaults use custom config folders, undo only owned values and stay removed later", async () => {
  const mem = machine({
    CLAUDE_CONFIG_DIR: `${HOME}/claude-work`,
    CODEX_HOME: `${HOME}/codex-work`,
  })
  const claudePath = `${HOME}/claude-work/settings.json`,
    codexPath = `${HOME}/codex-work/config.toml`
  const before = '{"model":"opus"}\n'
  await mem.ctx.fs.writeFile(claudePath, before)
  await mem.ctx.fs.writeFile(codexPath, 'model = "gpt-6-sol"\n')
  await configureAgents(mem.ctx)
  const after = JSON.parse(await mem.ctx.fs.readFile(claudePath))
  delete after.env.CLAUDE_CODE_ENABLE_TODO_TOOLS
  after.permissions.defaultMode = "auto"
  await mem.ctx.fs.writeFile(claudePath, JSON.stringify(after))
  await configureAgents(mem.ctx)
  expect(
    JSON.parse(await mem.ctx.fs.readFile(claudePath)).env.CLAUDE_CODE_ENABLE_TODO_TOOLS,
  ).toBeUndefined()
  await revertAgentSettings(mem.ctx)
  expect(JSON.parse(await mem.ctx.fs.readFile(claudePath))).toEqual({
    model: "opus",
    permissions: { defaultMode: "auto" },
  })
  expect(await mem.ctx.fs.readFile(codexPath)).toBe('model = "gpt-6-sol"\n')
  expect(await mem.ctx.fs.exists(CLAUDE)).toBe(false)
  expect(await mem.ctx.fs.exists(CODEX)).toBe(false)
})

test("explicit native modes remain separate from inherited permission settings", () => {
  for (const [agent, id] of [
    ["claude-code", "auto"],
    ["codex", "on-request"],
  ] as const) {
    const choices = permissionChoices(agent)
    expect(choices[0]).toMatchObject({ id: "own", label: "Agent settings", bypass: false })
    expect(permissionChoices(agent, id)[0]?.hint).toBe(
      `From ${agent === "codex" ? "Codex" : "Claude Code"}’s settings`,
    )
    expect(choices.some((choice) => choice.id === id)).toBe(true)
    expect(defaultModes(agent).some((choice) => choice.id === id)).toBe(true)
    const bypass =
      agent === "codex"
        ? { id: "full-access", name: "Full access" }
        : { id: "bypass", name: "Bypass" }
    expect(defaultModes(agent)).toContainEqual(expect.objectContaining(bypass))
    expect(choices.find((choice) => choice.id === bypass.id)?.bypass).toBe(true)
    expect(permissionLabel(agent, "own")).toBe("Agent settings")
  }
  expect(
    launchSpec({
      agent: "claude-code",
      purpose: { kind: "new-task", request: "Plan" },
      permMode: "auto",
    }).args,
  ).toContain("auto")
  const codex = launchSpec({
    agent: "codex",
    purpose: { kind: "new-task", request: "Plan" },
    permMode: "on-request",
  })
  expect(codex.args.slice(0, 6)).toEqual([
    "-c",
    'approvals_reviewer="user"',
    "--sandbox",
    "workspace-write",
    "--ask-for-approval",
    "on-request",
  ])
})
