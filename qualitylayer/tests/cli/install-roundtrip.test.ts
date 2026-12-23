// Install and uninstall through the built binary, in a temp HOME seeded with
// what a real one holds. The user's own files never change, except the missing
// agent settings the workflow needs, which install sets and names; uninstall
// leaves HOME byte-identical to before the install.

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { existsSync, lstatSync, readFileSync, readlinkSync, realpathSync } from "node:fs"
import { chmod, copyFile, mkdir, rm, symlink } from "node:fs/promises"
import { delimiter, join } from "node:path"
import { parseDoc } from "../../src/core/docs/frontmatter.ts"
import { executableName } from "../../src/core/platform.ts"
import embedAssets from "../../src/memory-embed/assets/manifest.json"
import { MOD_BIN_PLACEHOLDER, MOD_FILES } from "../../src/workflow/mod-files.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { diff, snapshot } from "../helpers/homeSnapshot.ts"
import { BINARY, ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo

beforeAll(async () => {
  await ensureBuilt()
})

afterEach(() => repo?.cleanup())

/** A lived-in HOME: agent settings, a Codex config, shell profiles. */
async function seed(home: string): Promise<void> {
  await Bun.write(
    join(home, ".claude", "settings.json"),
    `${JSON.stringify({ model: "opus", permissions: { allow: ["Bash(git status)"] } }, null, 2)}\n`,
  )
  await Bun.write(join(home, ".claude", "skills", "mine", "SKILL.md"), "---\nname: mine\n---\n")
  await Bun.write(join(home, ".codex", "config.toml"), 'model = "gpt-5"\n[mcp_servers]\n')
  await Bun.write(join(home, ".zshrc"), 'export PATH="$HOME/bin:$PATH"\n')
  await Bun.write(join(home, ".bashrc"), "alias ll='ls -l'\n")
}

const run = (r: TmpRepo, args: string[]) => r.run(args, { cwd: r.home })

/** Where install records things: the real path of HOME (macOS's temp dirs sit behind /var → /private/var). */
const real = (r: TmpRepo) => realpathSync(r.home)

describe("install and uninstall", () => {
  test("Pi keeps its native QL skills without shared Codex collisions and restores its preferences", async () => {
    repo = await tmpRepo({ licence: "none" })
    await seed(repo.home)
    const settings = join(repo.home, ".pi", "agent", "settings.json")
    const before = `${JSON.stringify({ skills: ["/personal/skill"], packages: ["git:pinned-package"] }, null, 2)}\n`
    await Bun.write(settings, before)
    expect((await run(repo, ["install"])).json.ok).toBe(true)
    const current = JSON.parse(await Bun.file(settings).text())
    for (const name of ["ql-workflow", "ql-artifact", "ql-manage", "ql-quality", "ql-chat"])
      expect(current.skills).toContain(
        `-${join(real(repo), ".agents", "skills", name, "SKILL.md")}`,
      )
    const native = await Bun.file(
      join(repo.home, ".pi", "agent", "skills", "ql-workflow", "SKILL.md"),
    ).text()
    expect(native).toContain("In Pi, a natural-language QualityLayer request selects this skill")
    expect((await run(repo, ["uninstall", "--purge"])).json.ok).toBe(true)
    expect(await Bun.file(settings).text()).toBe(before)
  })

  test("without configured agents the fallback folder contains all five skills and can be uninstalled", async () => {
    repo = await tmpRepo({ licence: "none" })
    const installed = await run(repo, ["install"])
    expect(installed.json.ok).toBe(true)
    expect(installed.json.skills).toEqual([])
    const folder = join(real(repo), ".qualitylayer", "skill")
    expect(installed.json.skillCopy).toBe(folder)
    const binary = join(real(repo), ".qualitylayer", "bin", executableName)
    for (const name of ["ql-workflow", "ql-artifact", "ql-manage", "ql-quality", "ql-chat"]) {
      const text = await Bun.file(join(folder, name, "SKILL.md")).text()
      expect(text).toContain(binary)
      expect(text).toContain(`name: ${name}`)
    }
    expect(await Bun.file(join(folder, "ql", "SKILL.md")).exists()).toBe(false)
    expect((await run(repo, ["uninstall", "--purge"])).json.ok).toBe(true)
    expect(existsSync(folder)).toBe(false)
  })

  test("install removes the ql-design skill folder it installed before the rename and keeps ql-artifact", async () => {
    repo = await tmpRepo({ licence: "none" })
    expect((await run(repo, ["install"])).code).toBe(0)
    const folder = join(real(repo), ".qualitylayer", "skill")
    const old = join(folder, "ql-design", "SKILL.md")
    const text = "---\nname: ql-design\n---\nThe old skill.\n"
    await Bun.write(old, text)
    const manifestFile = join(real(repo), ".qualitylayer", "manifest.json")
    const manifest = JSON.parse(readFileSync(manifestFile, "utf8")) as {
      entries: { kind: string; path: string; sha256: string }[]
      dirs: string[]
    }
    manifest.entries.push({
      kind: "file",
      path: old,
      sha256: new Bun.CryptoHasher("sha256").update(text).digest("hex"),
    })
    manifest.dirs.push(join(folder, "ql-design"))
    await Bun.write(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`)
    expect((await run(repo, ["install"])).code).toBe(0)
    expect(existsSync(join(folder, "ql-design"))).toBe(false)
    expect(existsSync(join(folder, "ql-artifact", "SKILL.md"))).toBe(true)
  })

  test("doctor names a modified mod and each install replaces it with the shipped files", async () => {
    repo = await tmpRepo({ licence: "none" })
    await seed(repo.home)
    fakeExecutable(join(repo.root, "stubs"), "claude", 'console.log("2.1.292 (Claude Code)")\n')
    expect((await run(repo, ["install"])).code).toBe(0)
    const binary = join(real(repo), ".qualitylayer", "bin", executableName)
    const folder = join(real(repo), ".qualitylayer", "mod", "qualitylayer")
    const hook = join(folder, "hooks", "register.tsx")
    await Bun.write(hook, "// old mod\n")
    const stale = await repo.run(["doctor"])
    expect(stale.code).toBe(1)
    expect(stale.stdout).toContain("mod")
    expect(stale.stdout).toContain("register.tsx")
    const app = join(repo.root, "App")
    const suffix = process.platform === "win32" ? ".exe" : ""
    await mkdir(app)
    for (const name of ["qualitylayer-cli", "qualitylayer-launcher"]) {
      await copyFile(BINARY, join(app, `${name}${suffix}`))
    }
    const version = (
      JSON.parse(readFileSync(join(import.meta.dir, "../../package.json"), "utf8")) as {
        version: string
      }
    ).version
    for (const args of [
      ["install"],
      ["install", "--refresh"],
      ["update", "--version", version],
      ["install", "--app", app],
    ]) {
      await Bun.write(hook, "// old mod\n")
      expect((await run(repo, args)).code).toBe(0)
      for (const file of MOD_FILES) {
        expect(await Bun.file(join(folder, file.path)).text()).toBe(
          file.text.replaceAll(MOD_BIN_PLACEHOLDER, JSON.stringify(binary).slice(1, -1)),
        )
      }
      expect((await repo.run(["doctor"])).code).toBe(0)
    }
  })

  test("HOME and agent-directory aliases also work with a new nested state folder", async () => {
    repo = await tmpRepo({ licence: "none" })
    await seed(repo.home)
    const alias = join(repo.root, "home-alias")
    await symlink(repo.home, alias, process.platform === "win32" ? "junction" : "dir")
    repo.env.HOME = alias
    repo.env.CLAUDE_CONFIG_DIR = join(alias, ".claude")
    repo.env.CODEX_HOME = join(alias, ".codex")
    repo.env.QUALITYLAYER_HOME = join(alias, "new", "nested", "state")
    const settings = join(repo.home, ".claude", "settings.json")
    const original = await Bun.file(settings).json()
    await Bun.write(
      settings,
      `${JSON.stringify({ ...original, env: { ALIAS_FIXTURE: "keep" } }, null, 2)}\n`,
    )
    const before = await Bun.file(join(repo.home, ".claude", "settings.json")).text()
    const installed = await run(repo, ["install"])
    expect(installed.json.ok).toBe(true)
    expect(String(installed.json.binary)).toContain(join(real(repo), "new", "nested", "state"))
    expect((await run(repo, ["uninstall", "--purge"])).json.ok).toBe(true)
    expect(await Bun.file(join(repo.home, ".claude", "settings.json")).text()).toBe(before)
  })

  test("install sets only the missing agent settings, says so, and uninstall puts them back", async () => {
    repo = await tmpRepo({ licence: "none" })
    await seed(repo.home)
    // A Claude Code too old for the mod, whatever this machine has on PATH: the mod's own setting is tested in mod.test.ts.
    const stubs = join(repo.root, "stubs")
    await Bun.write(join(stubs, "claude"), '#!/bin/sh\necho "2.1.286 (Claude Code)"\n')
    await chmod(join(stubs, "claude"), 0o755)
    repo.env.PATH = `${stubs}${delimiter}${repo.env.PATH}`
    repo.env.QUALITYLAYER_CODEX_BIN = fakeExecutable(stubs, "codex", "process.exit(0)\n")
    const settings = join(repo.home, ".claude", "settings.json")
    const codexConfig = join(repo.home, ".codex", "config.toml")
    const codexHooks = join(repo.home, ".codex", "hooks.json")
    const before = [await Bun.file(settings).text(), await Bun.file(codexConfig).text()]

    const installed = await run(repo, ["install"])
    expect(String(installed.json.message)).toContain("Set for QualityLayer in your agent settings")
    // Effort for Claude Code (twice) and Codex (twice), the prompt, activity, native picker answers
    // and Conversation permission hooks for both agents, Claude Code's picker guard, and live
    // status hooks (eight for Claude Code, six for Codex). Codex's picker flag supports Terminal
    // mode. Lessons: a compaction mark and its return in Claude Code (PreCompact, SessionStart)
    // and in Codex (PreCompact, SessionStart). Each agent also receives a Product SessionStart
    // hook. The stand-ins have no `mcp` command, so the memory server is tested separately.
    const configuredCount = (installed.json.configured as string[]).length
    if (configuredCount !== 51) {
      console.error(`Configured setting count: ${configuredCount}; expected 51`)
      console.error("Configured setting labels:", JSON.stringify(installed.json.settings))
    }
    expect(configuredCount).toBe(51)
    const permissionSettings = (installed.json.settings as { agent: string; label: string }[])
      .filter((setting) => setting.label === "Permission prompts in the Conversation view")
      .sort((a, b) => a.agent.localeCompare(b.agent))
    expect(permissionSettings).toEqual([
      { agent: "Claude Code", label: "Permission prompts in the Conversation view" },
      { agent: "Codex", label: "Permission prompts in the Conversation view" },
    ])
    const binary = join(real(repo), ".qualitylayer", "bin", "qualitylayer")
    const set = JSON.parse(await Bun.file(settings).text())
    expect(set.env?.CLAUDE_CODE_ENABLE_TODO_TOOLS).toBe("1")
    expect(set.env?.CLAUDE_CODE_ENABLE_TASKS).toBe("1")
    expect(set.permissions?.defaultMode).toBe("bypassPermissions")
    expect(set.statusLine).toBeUndefined()
    expect(await Bun.file(codexConfig).text()).not.toContain("tools.update_plan")
    const configuredCodex = Bun.TOML.parse(await Bun.file(codexConfig).text()) as {
      features?: Record<string, unknown>
    }
    expect(configuredCodex.features?.default_mode_request_user_input).toBe(true)
    // The hook that records "approve" typed in a gate's own session, in both agents.
    const hook = { hooks: [{ type: "command", command: `${binary} hook prompt`, timeout: 10 }] }
    // And the one that keeps the session's heartbeat after every tool call.
    const activity = {
      hooks: [{ type: "command", command: `${binary} hook activity`, timeout: 10, async: true }],
    }
    // And the one the App's live status hears every tool call, subagent and turn's end through.
    const live = { hooks: [{ type: "command", command: `${binary} hook live`, timeout: 10 }] }
    const liveAsync = {
      hooks: [{ type: "command", command: `${binary} hook live`, timeout: 10, async: true }],
    }
    const permission = (agent: string) => ({
      hooks: [
        { type: "command", command: `${binary} hook approve --agent ${agent}`, timeout: 600 },
      ],
    })
    // And the observer that reads the person's choices back after the agent's own picker.
    const picker = (matcher: string) => ({
      matcher,
      hooks: [{ type: "command", command: `${binary} hook picker`, timeout: 5, async: true }],
    })
    expect(set.hooks.UserPromptSubmit).toEqual([hook])
    expect(set.hooks.PostToolUse).toEqual([activity, picker("AskUserQuestion")])
    expect(set.hooks.PermissionRequest).toEqual([permission("claude-code")])
    // The guard refuses build pickers and can wait for visible App answers; its host timeout
    // covers the native bridge's 570-second bound. Live status still hears every call.
    expect(set.hooks.PreToolUse).toEqual([
      {
        matcher: "AskUserQuestion",
        hooks: [{ type: "command", command: `${binary} hook ask`, timeout: 600 }],
      },
      live,
    ])
    for (const event of ["SubagentStop", "Stop", "StopFailure"])
      expect(set.hooks[event], event).toEqual([live])
    for (const event of ["SubagentStart", "SessionEnd", "Notification", "PostToolUseFailure"])
      expect(set.hooks[event], event).toEqual([liveAsync])
    // The lessons come back after a compaction: the hook marks the start in both agents, and
    // returns them through SessionStart for a compact in both agents.
    const compact = {
      hooks: [{ type: "command", command: `${binary} hook memory-compact`, timeout: 10 }],
    }
    const product = {
      hooks: [{ type: "command", command: `${binary} hook product-session`, timeout: 10 }],
    }
    const compactMark = {
      hooks: [
        { type: "command", command: `${binary} hook memory-compact`, timeout: 10, async: true },
      ],
    }
    expect(set.hooks.PreCompact).toEqual([compactMark])
    expect(set.hooks.SessionStart).toEqual([{ matcher: "compact", ...compact }, product])
    expect(JSON.parse(await Bun.file(codexHooks).text())).toEqual({
      hooks: {
        UserPromptSubmit: [hook],
        PostToolUse: [activity, picker("request_user_input")],
        PreToolUse: [live],
        SubagentStart: [liveAsync],
        SubagentStop: [live],
        Stop: [live],
        SessionEnd: [{ hooks: [{ ...liveAsync.hooks[0], timeout: 3 }] }],
        PermissionRequest: [permission("codex"), liveAsync],
        PreCompact: [compactMark],
        SessionStart: [{ matcher: "compact", ...compact }, product],
      },
    })

    const removed = await run(repo, ["uninstall", "--keep-data"])
    expect(String(removed.json.message)).toContain("claude-code:effort: put back")
    expect([await Bun.file(settings).text(), await Bun.file(codexConfig).text()]).toEqual(before)
    // The hooks file did not exist before install, and does not afterwards.
    expect(existsSync(codexHooks)).toBe(false)
  })

  test("a hook of the user's own stays, beside ours at install and alone after uninstall", async () => {
    repo = await tmpRepo({ licence: "none" })
    await seed(repo.home)
    const theirs = { hooks: [{ type: "command", command: "echo mine" }] }
    const settings = join(repo.home, ".claude", "settings.json")
    const codexHooks = join(repo.home, ".codex", "hooks.json")
    const claude = JSON.parse(await Bun.file(settings).text())
    await Bun.write(
      settings,
      `${JSON.stringify({ ...claude, hooks: { UserPromptSubmit: [theirs], Stop: [theirs] } }, null, 2)}\n`,
    )
    // Codex's file as the session-peers hook leaves it: events at the top level, no `hooks` wrapper.
    await Bun.write(codexHooks, `${JSON.stringify({ SessionStart: [theirs] }, null, 2)}\n`)
    const before = [await Bun.file(settings).text(), await Bun.file(codexHooks).text()]

    await run(repo, ["install"])
    const ours = JSON.parse(await Bun.file(settings).text()).hooks
    expect(ours.UserPromptSubmit).toHaveLength(2)
    expect(ours.UserPromptSubmit[0]).toEqual(theirs)
    // Their Stop hook stays first; the live status's own comes after it.
    expect(ours.Stop).toHaveLength(2)
    expect(ours.Stop[0]).toEqual(theirs)
    const codex = JSON.parse(await Bun.file(codexHooks).text())
    expect(codex.SessionStart).toEqual([
      theirs,
      {
        matcher: "compact",
        hooks: [
          {
            type: "command",
            command: `${join(real(repo), ".qualitylayer", "bin", "qualitylayer")} hook memory-compact`,
            timeout: 10,
          },
        ],
      },
      {
        hooks: [
          {
            type: "command",
            command: `${join(real(repo), ".qualitylayer", "bin", "qualitylayer")} hook product-session`,
            timeout: 10,
          },
        ],
      },
    ])
    expect(codex.UserPromptSubmit).toHaveLength(1)
    expect(codex.hooks).toBeUndefined()

    // Installing again adds nothing.
    await run(repo, ["install"])
    expect(JSON.parse(await Bun.file(settings).text()).hooks.UserPromptSubmit).toHaveLength(2)

    await run(repo, ["uninstall", "--keep-data"])
    const left = JSON.parse(await Bun.file(settings).text())
    expect(left.hooks).toEqual({ UserPromptSubmit: [theirs], Stop: [theirs] })
    expect(JSON.parse(await Bun.file(codexHooks).text())).toEqual({ SessionStart: [theirs] })
    expect([await Bun.file(settings).text(), await Bun.file(codexHooks).text()]).toEqual(before)
  })

  test("the user's files are untouched and HOME is byte-identical afterwards", async () => {
    repo = await tmpRepo({ licence: "none" })
    await seed(repo.home)
    const before = snapshot(repo.home)

    const installed = await run(repo, ["install"])
    expect(installed.json.ok).toBe(true)
    const binary = join(real(repo), ".qualitylayer", "bin", "qualitylayer")
    expect(installed.json.binary).toBe(binary)

    // The workflow and five independent capabilities are all separately discoverable.
    const claudeSkill = await Bun.file(
      join(repo.home, ".claude", "skills", "ql-workflow", "SKILL.md"),
    ).text()
    const codexSkill = await Bun.file(
      join(repo.home, ".agents", "skills", "ql-workflow", "SKILL.md"),
    ).text()
    expect(claudeSkill).toContain(`\`${binary}\``)
    expect(claudeSkill).not.toContain("{{QUALITYLAYER_BIN}}")
    expect(parseDoc(codexSkill).body).toBe(parseDoc(claudeSkill).body)
    expect(claudeSkill).toStartWith("---\nname: ql-workflow\n")
    // A menu search for the product's name still finds it.
    expect(String(parseDoc(claudeSkill).frontmatter?.description)).toContain("QualityLayer or QL")
    expect(parseDoc(claudeSkill).frontmatter?.["disable-model-invocation"]).toBeUndefined()
    expect(parseDoc(codexSkill).frontmatter?.["disable-model-invocation"]).toBeUndefined()
    for (const root of [".claude", ".agents"]) {
      const names = (
        await Array.fromAsync(
          new Bun.Glob("*").scan({ cwd: join(repo.home, root, "skills"), onlyFiles: false }),
        )
      ).sort()
      expect(names.filter((name) => name !== "mine")).toEqual([
        "ql-artifact",
        "ql-chat",
        "ql-manage",
        "ql-quality",
        "ql-workflow",
      ])
      expect(names.filter((name) => name.startsWith("ql"))).toEqual([
        "ql-artifact",
        "ql-chat",
        "ql-manage",
        "ql-quality",
        "ql-workflow",
      ])
      const manage = await Bun.file(join(repo.home, root, "skills", "ql-manage", "SKILL.md")).text()
      expect(parseDoc(manage).frontmatter?.name).toBe("ql-manage")
      expect(String(parseDoc(manage).frontmatter?.description)).toContain("QualityLayer")
      expect(manage).not.toContain("{{QUALITYLAYER_BIN}}")
    }
    const policyPath = join(repo.home, ".agents", "skills", "ql-workflow", "agents", "openai.yaml")
    const policy = Bun.YAML.parse(await Bun.file(policyPath).text()) as {
      policy: { allow_implicit_invocation: boolean }
    }
    expect(policy.policy.allow_implicit_invocation).toBe(true)
    const managePolicy = Bun.YAML.parse(
      await Bun.file(
        join(repo.home, ".agents", "skills", "ql-manage", "agents", "openai.yaml"),
      ).text(),
    ) as typeof policy
    expect(managePolicy.policy.allow_implicit_invocation).toBe(true)
    const qualityPolicyPath = join(
      repo.home,
      ".agents",
      "skills",
      "ql-quality",
      "agents",
      "openai.yaml",
    )
    expect(Bun.YAML.parse(await Bun.file(qualityPolicyPath).text())).toEqual({
      policy: { allow_implicit_invocation: true },
    })
    const chatPolicyPath = join(repo.home, ".agents", "skills", "ql-chat", "agents", "openai.yaml")
    expect(Bun.YAML.parse(await Bun.file(chatPolicyPath).text())).toEqual({
      policy: { allow_implicit_invocation: true },
    })
    const manifest = JSON.parse(
      await Bun.file(join(repo.home, ".qualitylayer", "manifest.json")).text(),
    )
    expect(
      manifest.entries.some((entry: { path: string }) => entry.path === realpathSync(policyPath)),
    ).toBe(true)
    expect(
      manifest.entries.some(
        (entry: { path: string }) => entry.path === realpathSync(qualityPolicyPath),
      ),
    ).toBe(true)
    expect(
      manifest.entries.some(
        (entry: { path: string }) => entry.path === realpathSync(chatPolicyPath),
      ),
    ).toBe(true)

    // The installed binary runs on its own.
    const version = Bun.spawnSync([binary, "--version"], { env: repo.env })
    expect(version.stdout.toString().trim()).toMatch(/^\d+\.\d+\.\d+/)

    // Without ~/.local/bin on PATH, the PATH line is printed, and no profile is edited.
    expect(String(installed.json.message)).toContain('export PATH="$HOME/.qualitylayer/bin:$PATH"')
    // The agent settings files gain only the keys install names (the test above checks them).
    for (const file of [".zshrc", ".bashrc", ".claude/skills/mine/SKILL.md"]) {
      expect(snapshot(repo.home).get(file)).toBe(before.get(file) as string)
    }

    // The slim install, pinned: the binary, its state folder and six skills per agent.
    // The private memory engine is owned by the CLI; no agent-facing MCP server or native
    // memory setting is installed.
    const added = diff(before, snapshot(repo.home))
    const allowed = [
      /^\.qualitylayer(\/|$)/,
      // The missing agent settings the workflow needs (checked in the test above).
      /^\.claude\/settings\.json$/,
      /^\.codex\/(config\.toml|hooks\.json)$/,
      /^\.claude\/skills\/(ql-workflow|ql-artifact|ql-manage|ql-quality|ql-chat)(\/|$)/,
      /^\.agents(\/skills(\/(ql-workflow|ql-artifact|ql-manage|ql-quality|ql-chat)(\/|$)|$)|$)/,
    ]
    expect(added.filter((path) => !allowed.some((pattern) => pattern.test(path)))).toEqual([])
    const state = added.filter((path) => path.startsWith(".qualitylayer/"))
    // The previous agent settings files, kept before install changed them.
    expect(state.filter((path) => path.startsWith(".qualitylayer/backup/")).length).toBe(2)
    expect(state.filter((path) => !path.startsWith(".qualitylayer/backup")).sort()).toEqual([
      ".qualitylayer/.licence-hmac",
      ".qualitylayer/agent-settings.json",
      ".qualitylayer/bin",
      ".qualitylayer/bin/ql",
      ".qualitylayer/bin/qualitylayer",
      ".qualitylayer/licence-seen.json",
      ".qualitylayer/manifest.json",
      ".qualitylayer/memory",
      ".qualitylayer/memory/engine",
      `.qualitylayer/memory/engine/${manifest.memory.sha256}`,
      `.qualitylayer/memory/engine/${manifest.memory.sha256}/engram`,
      ".qualitylayer/notices",
      ".qualitylayer/notices/engram.txt",
      ".qualitylayer/notices/minilm.txt",
      // The installer's own setup of the code-quality tools, one line per run.
      ".qualitylayer/quality-setup.log",
      ".qualitylayer/skill",
      ".qualitylayer/skill/ql-artifact",
      ".qualitylayer/skill/ql-artifact/SKILL.md",
      ".qualitylayer/skill/ql-chat",
      ".qualitylayer/skill/ql-chat/SKILL.md",
      ".qualitylayer/skill/ql-manage",
      ".qualitylayer/skill/ql-manage/SKILL.md",
      ".qualitylayer/skill/ql-quality",
      ".qualitylayer/skill/ql-quality/SKILL.md",
      ".qualitylayer/skill/ql-workflow",
      ".qualitylayer/skill/ql-workflow/SKILL.md",
    ])
    // The sentence model and its runtime ship in the binary: their notices carry the model's
    // name, revision and source, the Apache-2.0 text, and the runtime's version and MIT text.
    const minilm = readFileSync(join(real(repo), ".qualitylayer", "notices", "minilm.txt"), "utf8")
    expect(minilm).toContain(embedAssets.model.name)
    expect(minilm).toContain(embedAssets.model.revision)
    expect(minilm).toContain(`https://huggingface.co/${embedAssets.model.repository}`)
    expect(minilm).toContain("Apache License")
    expect(minilm).toContain("Version 2.0, January 2004")
    expect(minilm).toContain(`${embedAssets.runtime.name} ${embedAssets.runtime.version}`)
    expect(minilm).toContain("MIT License")

    const removed = await run(repo, ["uninstall", "--purge"])
    expect(removed.json.ok).toBe(true)
    expect(diff(before, snapshot(repo.home))).toEqual([])
  })

  test("a skill file changed by the user is reported and kept", async () => {
    repo = await tmpRepo({ licence: "none" })
    await seed(repo.home)
    await run(repo, ["install"])
    const skill = join(real(repo), ".claude", "skills", "ql-workflow", "SKILL.md")
    await Bun.write(skill, "my own notes\n")

    const removed = await run(repo, ["uninstall", "--purge"])
    expect(removed.json.ok).toBe(true)
    expect(removed.json.kept).toEqual([skill])
    expect(String(removed.json.message)).toContain(skill)
    expect(await Bun.file(skill).text()).toBe("my own notes\n")
    // The untouched copies are gone: Codex's, and both manage skills.
    for (const path of [
      join(repo.home, ".agents", "skills", "ql-workflow", "SKILL.md"),
      join(repo.home, ".agents", "skills", "ql-manage", "SKILL.md"),
      join(repo.home, ".claude", "skills", "ql-manage", "SKILL.md"),
    ]) {
      expect(await Bun.file(path).exists()).toBe(false)
    }
  })

  test("an install over beta.4's layout removes the long-named skills and their folders", async () => {
    repo = await tmpRepo({ licence: "none" })
    await seed(repo.home)
    await run(repo, ["install"])
    // What beta.4 placed besides `ql`, recorded in the manifest as the installer's own.
    const manifestPath = join(repo.home, ".qualitylayer", "manifest.json")
    const manifest = JSON.parse(await Bun.file(manifestPath).text())
    const home = real(repo)
    const old = [
      ".claude/skills/qualitylayer/SKILL.md",
      ".claude/skills/qualitylayer-peers/SKILL.md",
      ".agents/skills/qualitylayer/SKILL.md",
      ".agents/skills/qualitylayer/agents/openai.yaml",
      ".agents/skills/qualitylayer-peers/SKILL.md",
      ".qualitylayer/skill/qualitylayer/SKILL.md",
    ]
    for (const file of old) {
      const path = join(home, file)
      const parts = file.split("/").slice(0, -1)
      for (let i = 1; i <= parts.length; i++) {
        const dir = join(home, ...parts.slice(0, i))
        // beta.4 did not record the `agents` folder under a Codex skill: it must go all the same.
        if (!existsSync(dir) && !manifest.dirs.includes(dir) && !dir.endsWith("/agents")) {
          manifest.dirs.push(dir)
        }
      }
      await Bun.write(path, "beta.4\n")
      manifest.entries.push({
        kind: "file",
        path,
        sha256: new Bun.CryptoHasher("sha256").update("beta.4\n").digest("hex"),
      })
    }
    await Bun.write(manifestPath, JSON.stringify(manifest))

    const again = await run(repo, ["install"])
    expect(again.json.ok).toBe(true)
    for (const dir of [
      ".claude/skills/qualitylayer",
      ".claude/skills/qualitylayer-peers",
      ".agents/skills/qualitylayer",
      ".agents/skills/qualitylayer-peers",
      ".qualitylayer/skill/qualitylayer",
    ]) {
      expect(existsSync(join(home, dir)), dir).toBe(false)
    }
    expect(existsSync(join(home, ".claude/skills/ql-workflow/SKILL.md"))).toBe(true)
    await run(repo, ["uninstall", "--purge"])
  })

  test("an agent whose folder does not exist gets nothing, and no folder of its own", async () => {
    repo = await tmpRepo({ licence: "none" })
    await Bun.write(join(repo.home, ".zshrc"), "# only a shell\n")
    const installed = await run(repo, ["install"])
    expect(installed.json.skills).toEqual([])
    expect(String(installed.json.message)).toContain("Another agent: copy")
    for (const root of [".claude", ".codex", ".agents"]) {
      expect(await Bun.file(join(repo.home, root)).exists()).toBe(false)
    }
    await run(repo, ["uninstall", "--purge"])
  })

  test("refresh repairs missing invocation policies and uninstall preserves a user-edited policy", async () => {
    repo = await tmpRepo({ licence: "none" })
    await seed(repo.home)
    await run(repo, ["install"])
    const policy = join(real(repo), ".agents", "skills", "ql-workflow", "agents", "openai.yaml")
    await rm(policy)
    const refreshed = await run(repo, ["install", "--refresh"])
    expect(refreshed.json.ok).toBe(true)
    expect(Bun.YAML.parse(await Bun.file(policy).text())).toMatchObject({
      policy: { allow_implicit_invocation: true },
    })
    const custom =
      'interface:\n  display_name: "My QL"\npolicy:\n  allow_implicit_invocation: false\n'
    await Bun.write(policy, custom)
    await run(repo, ["install", "--refresh"])
    expect(await Bun.file(policy).text()).toBe(custom)
    const removed = await run(repo, ["uninstall", "--purge"])
    expect(removed.json.kept).toContain(policy)
    expect(await Bun.file(policy).text()).toBe(custom)
    expect(
      await Bun.file(
        join(repo.home, ".agents", "skills", "qualitylayer", "agents", "openai.yaml"),
      ).exists(),
    ).toBe(false)
  })

  test("with ~/.local/bin on PATH, a link is placed there and removed again", async () => {
    repo = await tmpRepo({ licence: "none" })
    const localBin = join(repo.home, ".local", "bin")
    await mkdir(localBin, { recursive: true })
    repo.env.PATH = `${localBin}:${repo.env.PATH}`
    const before = snapshot(repo.home)

    const installed = await run(repo, ["install"])
    const link = join(real(repo), ".local", "bin", "qualitylayer")
    expect(installed.json.linked).toBe(link)
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
    expect(readlinkSync(link)).toBe(join(real(repo), ".qualitylayer", "bin", "qualitylayer"))
    expect(installed.json.pathLine).toBeNull()
    // `ql`, the short command, beside it and beside the binary (T82): it runs the same binary.
    const binary = join(real(repo), ".qualitylayer", "bin", "qualitylayer")
    for (const short of [
      join(real(repo), ".local", "bin", "ql"),
      join(real(repo), ".qualitylayer", "bin", "ql"),
    ]) {
      expect(readlinkSync(short)).toBe(binary)
      const version = Bun.spawnSync([short, "--version"], { env: repo.env })
      expect(version.stdout.toString().trim()).toMatch(/^\d+\.\d+\.\d+/)
    }
    expect(installed.json.shortcut).toBe(join(real(repo), ".local", "bin", "ql"))

    await run(repo, ["uninstall", "--purge"])
    expect(diff(before, snapshot(repo.home))).toEqual([])
  })

  test("another command named ql is left alone, and the install says so", async () => {
    repo = await tmpRepo({ licence: "none" })
    const localBin = join(repo.home, ".local", "bin")
    await mkdir(localBin, { recursive: true })
    await Bun.write(join(localBin, "ql"), "#!/bin/sh\necho mine\n")
    repo.env.PATH = `${localBin}:${repo.env.PATH}`

    const installed = await run(repo, ["install"])
    expect(await Bun.file(join(localBin, "ql")).text()).toBe("#!/bin/sh\necho mine\n")
    expect(installed.json.shortcut).toBeNull()
    expect(String(installed.json.shortcutTaken)).toContain("ql")
    // `qualitylayer` itself is linked as before.
    expect(lstatSync(join(localBin, "qualitylayer")).isSymbolicLink()).toBe(true)

    await run(repo, ["uninstall", "--purge"])
    expect(await Bun.file(join(localBin, "ql")).text()).toBe("#!/bin/sh\necho mine\n")
  })

  test("installing twice is the same as installing once", async () => {
    repo = await tmpRepo({ licence: "none" })
    await seed(repo.home)
    await run(repo, ["install"])
    const first = snapshot(repo.home)
    const again = await run(repo, ["install"])
    expect(again.json.ok).toBe(true)
    const second = snapshot(repo.home)
    // Only the manifest's install time moves, and the setup log keeps the second run.
    expect(diff(first, second)).toEqual([
      ".qualitylayer/manifest.json",
      ".qualitylayer/quality-setup.log",
    ])
  })

  test("uninstall without --purge keeps the licence and task state, and says so", async () => {
    repo = await tmpRepo()
    await run(repo, ["install"])
    const removed = await run(repo, ["uninstall", "--keep-data"])
    expect(removed.json.ok).toBe(true)
    expect(String(removed.json.message)).toContain("--purge")
    expect(removed.json.purged).toBe(false)
    expect(await Bun.file(join(repo.home, ".qualitylayer", "licence.json")).exists()).toBe(true)
    expect(await Bun.file(join(repo.home, ".qualitylayer", "bin", "qualitylayer")).exists()).toBe(
      false,
    )
    expect(await Bun.file(join(repo.home, ".qualitylayer", "manifest.json")).exists()).toBe(false)
  })

  test("the development binary is what gets installed", async () => {
    repo = await tmpRepo({ licence: "none" })
    await run(repo, ["install"])
    const installed = await Bun.file(
      join(repo.home, ".qualitylayer", "bin", "qualitylayer"),
    ).bytes()
    const built = await Bun.file(BINARY).bytes()
    expect(Bun.hash(installed)).toBe(Bun.hash(built))
    await run(repo, ["uninstall", "--purge"])
  })
})
