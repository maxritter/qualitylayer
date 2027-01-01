import { describe, expect, test } from "bun:test"
import { storeModelList } from "../../src/core/agents/model-list-store.ts"
import { configPath, readConfig, refuseSettingsPatch, writeConfig } from "../../src/core/config.ts"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import { memCtx } from "../helpers/memCtx.ts"

async function saved(raw: unknown) {
  const mem = memCtx()
  await mem.ctx.fs.writeFile(configPath(mem.ctx), JSON.stringify(raw))
  return mem
}

describe("run settings migration from the raw home", () => {
  test("a new home starts in the App without permission prompts, nothing chosen and the offer on", async () => {
    const { ctx } = memCtx()
    expect(await readConfig(ctx)).toMatchObject({
      perm: "bypass",
      onQuit: "keep",
      typeFrom: "keyPaired",
      otherAgent: { program: "", args: [] },
    })

    const config = await readConfig(memCtx().ctx)
    expect(config.answerPlaceChosen).toBe(false)
    expect(config.approvals).toBeUndefined()
    expect(config.offerWorkflow).toBe(true)
  })

  test("broken, empty and V16 partial saved files keep the defaults without rewriting the file", async () => {
    const { ctx } = memCtx()
    for (const file of [
      "{broken",
      "null",
      "[]",
      "{}",
      JSON.stringify({ defaultsVersion: 16, theme: "dark" }),
    ]) {
      await ctx.fs.writeFile(configPath(ctx), file)
      expect((await readConfig(ctx)).perm).toBe("bypass")
      expect(await ctx.fs.readFile(configPath(ctx))).toBe(file)
    }
  })

  test("a migrated file keeps explicit run settings, drops retired keys, and survives round trips", async () => {
    const { ctx } = await saved({
      runWhere: "terminal",
      perm: "fewer",
      onQuit: "stop",
      typeFrom: "anyPaired",
      windowMode: "open",
      otherAgent: { program: "/opt/agent tool", args: ["--flag", "two words", "$(literal)"] },
      agents: { codex: { args: ["--own-argument"] } },
    })
    const migrated = await readConfig(ctx)
    expect(migrated).toMatchObject({ perm: "fewer", onQuit: "stop", typeFrom: "anyPaired" })
    expect(migrated).not.toHaveProperty("runWhere")
    expect(migrated).not.toHaveProperty("windowMode")
    await writeConfig(ctx, { theme: "dark" })
    expect(await readConfig(ctx)).toEqual({ ...migrated, theme: "dark" })
    const raw = JSON.parse(await ctx.fs.readFile(configPath(ctx)))
    expect(raw).not.toHaveProperty("runWhere")
    expect(raw.otherAgent.args).toEqual(["--flag", "two words", "$(literal)"])
    expect((await readConfig(ctx)).agents.codex.args).toEqual(["--own-argument"])
  })

  test("invalid persisted choices fall back without losing independent review or helper defaults", async () => {
    const { ctx } = await saved({
      runWhere: "cloud",
      perm: "none",
      onQuit: "kill",
      typeFrom: "everyone",
      windowMode: "hidden",
      otherAgent: { program: "x\u0000y", args: [1] },
    })
    expect(await readConfig(ctx)).toMatchObject({
      perm: "bypass",
      onQuit: "keep",
      typeFrom: "keyPaired",
      otherAgent: DEFAULT_CONFIG.otherAgent,
      independentReview: DEFAULT_CONFIG.independentReview,
      models: {
        ...DEFAULT_CONFIG.models,
        pi: {
          helpers: "openai/gpt-6.2-sol",
          judge: "openai/gpt-6.3-astra",
          design: "openai/gpt-6.3-astra",
        },
      },
    })
  })

  test("an unrelated save preserves Pi model choices before and after catalog discovery", async () => {
    const sol = "openai/gpt-6.2-sol"
    const astra = "openai/gpt-6.3-astra"
    const legacy = "openai-codex/gpt-6.1-sol"
    const picked = {
      defaultsVersion: 16,
      models: { pi: { helpers: legacy, judge: sol, design: "my-gateway/custom-model" } },
      planning: { defaults: { pi: { model: sol, effort: "high" } } },
      implement: { defaults: { pi: { orchestrator: astra } } },
      independentReview: { enabled: false },
      secondOpinion: { models: { pi: sol } },
    }
    const { ctx } = await saved(picked)
    const before = await readConfig(ctx)
    expect(before).toMatchObject({
      ...picked,
      models: { pi: { ...picked.models.pi, judge: sol } },
      planning: { defaults: { pi: { model: "", effort: "high" } } },
      implement: { defaults: { pi: { orchestrator: "" } } },
      secondOpinion: { models: { pi: sol } },
    })
    expect(await writeConfig(ctx, { theme: "dark" })).toEqual({ ...before, theme: "dark" })
    const raw = await ctx.fs.readFile(configPath(ctx))
    expect(JSON.parse(raw)).toMatchObject({ ...picked, theme: "dark" })

    await storeModelList(ctx, "pi", {
      models: [sol, astra, "openai/gpt-6.1-sol"],
      own: sol,
      binary: "/fixture/pi",
      checkedAt: ctx.clock.now(),
    })
    expect(await readConfig(ctx)).toMatchObject({
      ...picked,
      models: { pi: { ...picked.models.pi, helpers: "openai/gpt-6.1-sol" } },
      theme: "dark",
    })
    expect(await ctx.fs.readFile(configPath(ctx))).toBe(raw)
  })
})

test("retired review commands are ignored on disk and rejected as a new setting", async () => {
  const { ctx } = await saved({
    defaultsVersion: 16,
    theme: "dark",
    reviewCommands: ["fixture-review --all"],
    independentReview: { enabled: false, when: "always" },
  })
  const path = configPath(ctx)
  const original = await ctx.fs.readFile(path)
  const config = await readConfig(ctx)
  expect(Object.hasOwn(config, "reviewCommands")).toBe(false)
  expect(config.theme).toBe("dark")
  // A retired `when` on disk is left there and never read; enabled: false settles to mode: "off".
  expect(config.independentReview).toEqual({ enabled: false, mode: "off" })
  expect(await ctx.fs.readFile(path)).toBe(original)
  expect(refuseSettingsPatch({ reviewCommands: ["fixture-review --all"] })).toBe(
    "reviewCommands is not a setting",
  )
  await writeConfig(ctx, { theme: "light" })
  const savedConfig = JSON.parse(await ctx.fs.readFile(path))
  expect(Object.hasOwn(savedConfig, "reviewCommands")).toBe(false)
  expect(savedConfig.independentReview).toEqual(config.independentReview)
})

test("retired launch defaults in an older file are read and dropped, and no longer settable", async () => {
  const { ctx } = await saved({
    defaultsVersion: 16,
    planning: {
      defaults: { codex: { effort: "low", terminalSession: "new", planningWorks: "worktree" } },
    },
    implement: {
      defaults: {
        codex: { effort: "low", goal: true, terminalSession: "this", buildingWorks: "branch" },
      },
    },
  })
  const config = await readConfig(ctx)
  expect(config.planning.defaults.codex).toEqual({
    model: DEFAULT_CONFIG.planning.defaults.codex.model,
    effort: "low",
  })
  expect(Object.keys(config.implement.defaults.codex).sort()).toEqual([
    "builder",
    "effort",
    "orchestrator",
    "subagents",
  ])
  expect(config.implement.defaults.codex.effort).toBe("low")
  await writeConfig(ctx, { theme: "light" })
  const written = JSON.parse(await ctx.fs.readFile(configPath(ctx)))
  expect(Object.hasOwn(written.implement.defaults.codex, "goal")).toBe(false)
  expect(Object.hasOwn(written.planning.defaults.codex, "planningWorks")).toBe(false)
  for (const patch of [
    { planning: { defaults: { codex: { planningWorks: "checkout" } } } },
    { planning: { defaults: { codex: { terminalSession: "new" } } } },
    { implement: { defaults: { codex: { buildingWorks: "checkout" } } } },
    { implement: { defaults: { codex: { goal: false } } } },
  ])
    expect(refuseSettingsPatch(patch)).toContain("is not a")
})

test("Settings patches reject every invalid choice, flag and program or argument shape", () => {
  for (const patch of [
    { runWhere: "cloud" },
    { perm: "none" },
    { onQuit: "kill" },
    { typeFrom: "everyone" },
    { windowMode: "hidden" },
    { otherAgent: "agent --flag" },
    { otherAgent: { program: "a\nb" } },
    { otherAgent: { program: 7 } },
    { otherAgent: { args: "--flag" } },
    { otherAgent: { args: [1] } },
    { otherAgent: { args: ["nul\u0000"] } },
    { otherAgent: { shell: "sh" } },
  ])
    expect(refuseSettingsPatch(patch)).not.toBeNull()
  for (const patch of [
    { perm: "own" },
    { perm: "fewer" },
    { perm: "bypass" },
    { onQuit: "stop" },
    { typeFrom: "anyPaired" },
    { otherAgent: { program: "/opt/agent tool", args: ["two words", "; literal", "$(literal)"] } },
  ])
    expect(refuseSettingsPatch(patch)).toBeNull()

  expect(refuseSettingsPatch({ approvals: "both" })).toBe("approvals must be app or terminal")
  expect(refuseSettingsPatch({ offerWorkflow: "no" })).not.toBeNull()
  expect(refuseSettingsPatch({ answerPlaceChosen: 1 })).not.toBeNull()
  expect(refuseSettingsPatch({ approvals: "app", offerWorkflow: false })).toBeNull()
  expect(refuseSettingsPatch({ herdr: "maybe" })).toBe("herdr must be on or off")
  expect(refuseSettingsPatch({ herdr: "off" })).toBeNull()
  expect(Object.hasOwn(DEFAULT_CONFIG, "approvals")).toBe(true)
})

describe("where tasks started in an agent answer and approve", () => {
  test("a stored terminal answer place counts as chosen, a stored App one does not, and a saved choice survives a later save", async () => {
    const terminal = await saved({ answers: "terminal", theme: "dark" })
    expect(await readConfig(terminal.ctx)).toMatchObject({
      answers: "terminal",
      answerPlaceChosen: true,
    })
    expect((await readConfig(terminal.ctx)).approvals).toBeUndefined()
    const app = await saved({ answers: "app", theme: "dark" })
    expect((await readConfig(app.ctx)).answerPlaceChosen).toBe(false)

    const { ctx } = await saved({ answers: "terminal", approvals: "app", answerPlaceChosen: true })
    await writeConfig(ctx, { theme: "light" })
    expect(await readConfig(ctx)).toMatchObject({
      answers: "terminal",
      approvals: "app",
      answerPlaceChosen: true,
    })
  })
})
