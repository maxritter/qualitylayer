// Which agent takes a factory's roles on a computer with one agent: the installed one, never an absent
// one; an agent the person chose stays, and the missing one is named with another to switch to.
import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { checkAgentHealth, settledSignIns } from "../../src/core/agents/health.ts"
import { NATIVE_AGENTS, type NativeAgent } from "../../src/core/agents/ids.ts"
import { readConfig, refuseSettingsPatch, writeConfig } from "../../src/core/config.ts"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import { loadFactoryForCheckout, resolveTeammateReadiness } from "../../src/core/factory/index.ts"
import { roleAgent, roleModel } from "../../src/core/factory/role-agent.ts"
import { startDefaults } from "../../src/core/handoff/start-values.ts"
import { realCtx } from "../../src/ctx.ts"
import { agentForRolePatch, machineRolePatch } from "../../src/ui/settings/model-roles.ts"

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

/** A computer where only these agents can start: every other one's command points at nothing. */
async function computerWith(...installed: NativeAgent[]) {
  const home = await mkdtemp(join(tmpdir(), "ql-role-agents-"))
  dirs.push(home)
  const program = join(home, "agent")
  await writeFile(program, "#!/bin/sh\nexit 0\n", { mode: 0o755 })
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("QUALITYLAYER_")),
  )
  const ctx = realCtx({
    cwd: home,
    env: { ...env, HOME: home, QUALITYLAYER_HOME: home, PATH: "/usr/bin:/bin" },
  })
  await writeConfig(ctx, {
    agents: Object.fromEntries(
      NATIVE_AGENTS.map((agent) => [
        agent,
        { command: installed.includes(agent) ? program : join(home, "missing", agent) },
      ]),
    ),
  })
  const bindings = async (name: string) => {
    const ref = { projectId: "p", checkoutId: "c", factoryId: `ql/${name}` }
    const { spec, rawFiles } = await loadFactoryForCheckout(ctx, home, ref)
    return resolveTeammateReadiness(ctx, home, spec, rawFiles, {
      ref,
      definitionDigest: "",
      overlayRevision: "",
      parameters: {},
    })
  }
  return { ctx, home, bindings }
}

const FACTORIES = ["standard", "bugfix", "delivery"]

describe("a computer with one agent", () => {
  for (const only of ["codex", "claude-code"] as const)
    test(`with only ${only}, every role of Standard, Bugfix and Feature delivery uses it`, async () => {
      const { bindings } = await computerWith(only)
      for (const name of FACTORIES) {
        const readiness = await bindings(name)
        expect(readiness.bindings.map((b) => b.resolvedAgent)).toEqual(
          readiness.bindings.map(() => only),
        )
        // A second opinion from the same maker says so; nothing is missing.
        for (const binding of readiness.bindings)
          expect(["ready", "degraded-same-family"]).toContain(binding.status)
        expect(readiness.readyOnThisMachine).toBe(true)
      }
    })

  test("the pinned Builder preserves the agent's own effort", async () => {
    const { ctx, bindings } = await computerWith("codex")
    await writeConfig(ctx, { implement: { defaults: { codex: { effort: "" } } } })
    const lead = (await bindings("standard")).bindings.find((b) => b.role === "ql/builder")
    expect(lead?.resolvedEffort).toBe("")
  })

  test("a chosen agent that is missing stays chosen and names one to switch to", async () => {
    const { ctx, bindings } = await computerWith("codex")
    await writeConfig(ctx, { factoryRoles: { "ql/builder": { agent: "claude-code" } } })
    const lead = (await bindings("bugfix")).bindings.find((b) => b.role === "ql/builder")
    expect(lead).toMatchObject({
      resolvedAgent: null,
      status: "missing-cli",
      remediation: { action: "map-role", targetAgent: "claude-code", switchTo: "codex" },
    })
    await writeConfig(ctx, { factoryRoles: { "ql/builder": { agent: "codex" } } })
    expect((await bindings("bugfix")).readyOnThisMachine).toBe(true)
  })

  test("a successful health check cannot keep a removed Builder ready", async () => {
    const { ctx, home, bindings } = await computerWith("codex")
    const command = join(home, "claude")
    await writeFile(
      command,
      '#!/bin/sh\n[ "$1" = "--version" ] || exit 1\necho "2.1.306 (Claude Code)"\n',
      {
        mode: 0o755,
      },
    )
    await writeConfig(ctx, {
      agents: { "claude-code": { command } },
      factoryRoles: { "ql/builder": { agent: "claude-code" } },
    })
    const health = await checkAgentHealth(ctx, ["claude-code"])
    await settledSignIns(ctx)
    expect(health.find((row) => row.agent === "claude-code")?.status).toBe("available")
    await rm(command)
    const readiness = await bindings("bugfix")
    expect(readiness.readyOnThisMachine).toBe(false)
    expect(readiness.bindings.find((b) => b.role === "ql/builder")).toMatchObject({
      resolvedAgent: null,
      status: "missing-cli",
      remediation: { targetAgent: "claude-code", switchTo: "codex" },
    })
  })

  test("with no agent at all a role has none, and an agent is set up first", async () => {
    const { bindings } = await computerWith()
    const readiness = await bindings("standard")
    expect(readiness.readyOnThisMachine).toBe(false)
    expect(readiness.bindings[0]).toMatchObject({
      resolvedAgent: null,
      remediation: { action: "setup-agent" },
    })
  })
})

describe("one source for a role's model and effort", () => {
  /** Feature delivery with its lead on the Fast role, as a repository's own factory may have it. */
  const fastLead = async (f: Awaited<ReturnType<typeof computerWith>>) => {
    const ref = { projectId: "p", checkoutId: "c", factoryId: "ql/delivery" }
    const { spec, rawFiles } = await loadFactoryForCheckout(f.ctx, f.home, ref)
    const lead = spec.workers.lead
    if (!lead) throw new Error("Feature delivery has a lead")
    const readiness = await resolveTeammateReadiness(
      f.ctx,
      f.home,
      { ...spec, workers: { ...spec.workers, lead: { ...lead, uses: "ql/fast" } } },
      rawFiles,
      { ref, definitionDigest: "", overlayRevision: "", parameters: {} },
    )
    return readiness.bindings.find((b) => b.workerId === "lead")
  }

  test("changing Fast reaches a factory's role and a small change at once, and the build's effort too", async () => {
    const f = await computerWith("codex")
    await writeConfig(f.ctx, {
      implement: { defaults: { codex: { builder: "gpt-6.1-sol", effort: "high" } } },
    })
    expect(await fastLead(f)).toMatchObject({
      resolvedAgent: "codex",
      resolvedModel: "gpt-6.1-sol",
      resolvedEffort: "high",
    })
    const config = await readConfig(f.ctx)
    expect(startDefaults(config, "codex", true)).toMatchObject({
      model: "gpt-6.1-sol",
      effort: "high",
    })
  })

  test("the helpers' model stays the helpers', and never becomes Fast", async () => {
    const f = await computerWith("codex")
    await writeConfig(f.ctx, { models: { codex: { helpers: "gpt-6.3-astra" } } })
    const config = await readConfig(f.ctx)
    expect(config.models.codex.helpers).toBe("gpt-6.3-astra")
    expect((await fastLead(f))?.resolvedModel).toBe(config.implement.defaults.codex.builder)
  })

  test("a model named with a role is saved in its agent's own field, where every reader looks", async () => {
    const f = await computerWith("codex")
    await writeConfig(f.ctx, {
      factoryRoles: {
        "ql/planner": { agent: "codex", model: "gpt-6.1-sol", effort: "low" },
        "ql/reviewer": { agent: "codex", model: "gpt-6.1-sol", effort: "max" },
        "ql/fast": { agent: "codex", model: "gpt-6.1-sol" },
      },
    })
    const config = await readConfig(f.ctx)
    expect(config.planning.defaults.codex).toEqual({ model: "gpt-6.1-sol", effort: "low" })
    expect(config.models.codex.judge).toBe("gpt-6.1-sol")
    expect(config.implement.defaults.codex.builder).toBe("gpt-6.1-sol")
    expect(config.factoryRoles).toEqual({
      "ql/planner": { agent: "codex" },
      "ql/reviewer": { agent: "codex", effort: "max" },
      "ql/fast": { agent: "codex" },
    })
    // A later change of the model is not held back by the role.
    await writeConfig(f.ctx, { implement: { defaults: { codex: { builder: "gpt-6.2-sol" } } } })
    expect(roleModel(await readConfig(f.ctx), "codex", "ql/fast").model).toBe("gpt-6.2-sol")
    expect(roleModel(await readConfig(f.ctx), "codex", "ql/reviewer").effort).toBe("max")
  })

  test("Reviewer keeps its effort when its model or its agent changes", async () => {
    const f = await computerWith("codex", "claude-code", "grok")
    const save = (patch: unknown) => writeConfig(f.ctx, patch)
    const reviewer = async (agent: NativeAgent) =>
      roleModel(await readConfig(f.ctx), agent, "ql/reviewer")
    await save(agentForRolePatch("claude-code", "ql/reviewer"))
    await save(machineRolePatch("claude-code", "ql/reviewer", { effort: "medium" }))
    expect((await reviewer("claude-code")).effort).toBe("medium")

    await save(machineRolePatch("claude-code", "ql/reviewer", { model: "sonnet" }))
    expect(await reviewer("claude-code")).toEqual({ model: "sonnet", effort: "medium" })

    await save(agentForRolePatch("codex", "ql/reviewer"))
    expect((await reviewer("codex")).effort).toBe("medium")
    expect((await readConfig(f.ctx)).factoryRoles?.["ql/reviewer"]).toEqual({
      agent: "codex",
      effort: "medium",
    })
  })

  test("an effort the new agent does not have falls back to the role's usual one", async () => {
    const f = await computerWith("codex", "claude-code")
    await writeConfig(f.ctx, {
      factoryRoles: { "ql/reviewer": { agent: "claude-code", effort: "max" } },
    })
    await writeConfig(f.ctx, agentForRolePatch("codex", "ql/reviewer"))
    const config = await readConfig(f.ctx)
    expect(config.factoryRoles?.["ql/reviewer"]).toEqual({ agent: "codex" })
    expect(roleModel(config, "codex", "ql/reviewer").effort).toBe("high")
    const second = (await f.bindings("standard")).bindings.find((b) => b.role === "ql/reviewer")
    expect(second?.resolvedEffort).toBe("high")
  })

  test("Reviewer can leave the effort to the agent's own settings", async () => {
    const f = await computerWith("codex")
    const patch = machineRolePatch("codex", "ql/reviewer", { effort: "" })
    expect(refuseSettingsPatch(patch)).toBeNull()
    await writeConfig(f.ctx, patch)
    expect(roleModel(await readConfig(f.ctx), "codex", "ql/reviewer").effort).toBe("")
  })

  test("a settings file whose role still carries an older model follows the agent's own field", async () => {
    const f = await computerWith("codex")
    const path = join(f.home, "config.json")
    const saved = JSON.parse(await readFile(path, "utf8"))
    saved.implement = { defaults: { codex: { builder: "gpt-6.1-sol" } } }
    saved.factoryRoles = { "ql/fast": { agent: "codex", model: "gpt-6.3-astra", effort: "medium" } }
    await writeFile(path, JSON.stringify(saved))
    expect(await fastLead(f)).toMatchObject({ resolvedModel: "gpt-6.1-sol" })
  })
})

describe("a chosen reviewer that is missing", () => {
  test("names whom the other agent stands in for", async () => {
    const f = await computerWith("codex", "claude-code")
    await writeConfig(f.ctx, {
      factoryRoles: { "ql/builder": { agent: "claude-code" }, "ql/reviewer": { agent: "grok" } },
    })
    const readiness = await f.bindings("delivery")
    expect(readiness.readyOnThisMachine).toBe(false) // Security reviewer has no stand-in.
    expect(readiness.bindings.find((b) => b.workerId === "second-opinion")).toMatchObject({
      resolvedAgent: "codex",
      standsInFor: "grok",
      status: "ready",
    })
  })

  test("the automatic one follows the order Settings and the review itself use", async () => {
    const { bindings } = await computerWith("claude-code", "antigravity", "codex")
    const second = (await bindings("standard")).bindings.find(
      (b) => b.workerId === "second-opinion",
    )
    expect(second?.resolvedAgent).toBe("codex")
  })

  test("with one maker here, a fresh session of the agent that is here stands in", async () => {
    const f = await computerWith("codex")
    await writeConfig(f.ctx, { factoryRoles: { "ql/reviewer": { agent: "grok" } } })
    const second = (await f.bindings("delivery")).bindings.find(
      (b) => b.workerId === "second-opinion",
    )
    expect(second).toMatchObject({
      resolvedAgent: "codex",
      standsInFor: "grok",
      status: "degraded-same-family",
    })
  })
})

describe("roleAgent", () => {
  const config = structuredClone(DEFAULT_CONFIG)
  config.planning.defaults.agent = "pi"
  config.implement.defaults.agent = "codex"

  test("prefers the person's default agent, then their other one, then the first installed", () => {
    expect(roleAgent(config, "ql/planner", ["claude-code", "codex", "pi"]).agent).toBe("pi")
    expect(roleAgent(config, "ql/builder", ["claude-code", "codex", "pi"]).agent).toBe("codex")
    expect(roleAgent(config, "ql/planner", ["claude-code", "codex"]).agent).toBe("codex")
    expect(roleAgent(config, "ql/builder", ["grok", "claude-code"]).agent).toBe("claude-code")
    expect(roleAgent(config, "ql/fast", []).agent).toBeNull()
  })

  test("an agent that is turned off takes no role, and a chosen one says it is missing", () => {
    const off = structuredClone(config)
    off.agents.codex.enabled = false
    expect(roleAgent(off, "ql/builder", ["claude-code", "codex"]).agent).toBe("claude-code")
    off.factoryRoles = { "ql/builder": { agent: "codex" } }
    expect(roleAgent(off, "ql/builder", ["claude-code", "codex"])).toEqual({
      agent: "codex",
      chosen: true,
      missing: true,
    })
  })
})
