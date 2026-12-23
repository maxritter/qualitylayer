// How a build starts: the Build defaults it opens with, the agent it starts on, the workers' model
// from Settings, and the start the person copied recorded on the task.

import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { DEFAULT_CONFIG, SESSION_MODEL } from "../../src/core/config-values.ts"
import { agentEntry, implementPrompt } from "../../src/core/handoff/prompt.ts"
import { parseStart, readStart, recordStart } from "../../src/core/handoff/start.ts"
import { buildAgentOf, sessionModels, startDefaults } from "../../src/core/handoff/start-values.ts"
import { launchSpec } from "../../src/core/run/launch-spec.ts"
import { memCtx } from "../helpers/memCtx.ts"

const withHelpers = (claude: string, codex = DEFAULT_CONFIG.models.codex.helpers) => ({
  ...DEFAULT_CONFIG,
  models: {
    ...DEFAULT_CONFIG.models,
    "claude-code": { ...DEFAULT_CONFIG.models["claude-code"], helpers: claude },
    codex: { ...DEFAULT_CONFIG.models.codex, helpers: codex },
  },
})

describe("the orchestrator", () => {
  test("the public first-task example explicitly opts in with a portable request", () => {
    const readme = readFileSync(new URL("../../../README.md", import.meta.url), "utf8")
    const quickStart = readme.split("### Quick start")[1]?.split("<details>")[0] ?? ""
    expect(quickStart).toContain("**+ New → Task**")
    expect(quickStart).toContain("Retry failed webhooks up to three times.")
    expect(quickStart).toContain("Using QualityLayer, retry failed webhooks up to three times.")
    expect(readme).not.toMatch(/(?:\/ql|\$ql) retry failed webhooks/)
    expect(readme).not.toContain("/goal /ql implement")
    expect(readme).toContain("QualityLayer runs only when you ask for it")
  })
  test("a build's prompt explicitly requests QualityLayer", () => {
    expect(launchSpec({ agent: "claude-code", purpose: { kind: "task", task: "t" } }).prompt).toBe(
      "Using QualityLayer, implement the approved plan for task t",
    )
  })
  test("Claude Code orchestrates on Opus 5.6 by default, Codex on GPT-6.3 Astra", () => {
    expect(agentEntry("claude-code").build?.orchestrator).toMatchObject({
      id: "opus",
      name: "Opus 5.6",
    })
    expect(agentEntry("codex").build?.orchestrator).toMatchObject({
      id: "gpt-6.3-astra",
      name: "GPT-6.3 Astra",
    })
  })

  test("Fable 5.2 is offered as orchestrator too, most capable first", () => {
    expect(sessionModels("claude-code").map((m) => m.name)).toEqual([
      "Fable 5.2",
      "Opus 5.6",
      "Sonnet 5.6",
    ])
    expect(sessionModels("codex").map((m) => m.name)).toEqual([
      "GPT-6.3 Astra",
      "GPT-6.2 Sol",
      "GPT-6.1 Sol",
      "GPT-6 Astra",
      "GPT-6.1 Terra",
      "GPT-6 Luna",
    ])
    expect(sessionModels("other")).toEqual([])
  })

  test("the recommended Claude start retains its models and starts a new session", () => {
    expect(startDefaults(DEFAULT_CONFIG, "claude-code", false)).toEqual({
      agent: "claude-code",
      model: "opus",
      workers: "sonnet",
      effort: "medium",
      where: "new",
    })
    expect(startDefaults(DEFAULT_CONFIG, "claude-code", true).model).toBe("sonnet")
  })
})

describe("the start opens with your Build defaults", () => {
  const withBuild = (
    patch: Partial<(typeof DEFAULT_CONFIG.implement.defaults)["claude-code"]>,
  ) => ({
    ...DEFAULT_CONFIG,
    implement: {
      defaults: {
        ...DEFAULT_CONFIG.implement.defaults,
        "claude-code": { ...DEFAULT_CONFIG.implement.defaults["claude-code"], ...patch },
      },
    },
  })

  test("the orchestrator and effort from Settings", () => {
    const config = withBuild({ orchestrator: "fable", effort: "xhigh" })
    expect(startDefaults(config, "claude-code", false)).toEqual({
      agent: "claude-code",
      model: "fable",
      workers: "sonnet",
      effort: "xhigh",
      where: "new",
    })
  })

  test("a small change starts on the small-change model; worker choices never change the build session", () => {
    expect(startDefaults(DEFAULT_CONFIG, "claude-code", true).model).toBe("sonnet")
    expect(startDefaults(DEFAULT_CONFIG, "claude-code", false).model).toBe("opus")
    expect(startDefaults(DEFAULT_CONFIG, "codex", true).model).toBe("gpt-6.2-sol")
    expect(agentEntry("claude-code").build?.models.map((m) => m.id)).toEqual([
      "opus",
      "sonnet",
      "haiku",
    ])
    expect(agentEntry("claude-code").build?.orchestrator.why).not.toContain("writes no code")
    const small = withBuild({ builder: "sonnet", orchestrator: "fable" })
    expect(startDefaults(small, "claude-code", true).model).toBe("sonnet")
  })

  test("worker choices never downgrade the configured build session", () => {
    const config = withBuild({ builder: "sonnet", orchestrator: "fable" })
    expect(startDefaults(withHelpers(SESSION_MODEL), "claude-code", false).model).toBe("opus")
    expect(startDefaults(config, "claude-code", false, SESSION_MODEL)).toMatchObject({
      model: "fable",
      workers: "",
    })
    expect(startDefaults(config, "claude-code", false, "fable")).toMatchObject({
      model: "fable",
      workers: "fable",
    })
  })

  test("all four native clients keep coordinator defaults and advice independent of worker scaling", () => {
    for (const agent of ["claude-code", "codex", "pi", "opencode"] as const) {
      const config = {
        ...DEFAULT_CONFIG,
        implement: {
          defaults: {
            ...DEFAULT_CONFIG.implement.defaults,
            [agent]: {
              ...DEFAULT_CONFIG.implement.defaults[agent],
              orchestrator: "chosen-coordinator",
              builder: "worker-only-model",
              effort: "medium" as const,
            },
          },
        },
      }
      for (const slices of [0, 1, 2, 3, 10]) {
        const recommended = startDefaults(DEFAULT_CONFIG, agent, false)
        expect(recommended.model).toBe(DEFAULT_CONFIG.implement.defaults[agent].orchestrator)
        expect(recommended.workers).toBe(DEFAULT_CONFIG.implement.defaults[agent].subagents)
        expect(implementPrompt({ slug: "test" }, agent, "", { slices, tasks: 1 }).advice).toBe(
          `Start a fresh session, ${agentEntry(agent).build?.orchestrator.name} recommended.`,
        )
        for (const workers of [SESSION_MODEL, DEFAULT_CONFIG.models[agent].helpers]) {
          const selected = startDefaults(config, agent, false, workers)
          expect(selected).toMatchObject({
            model: "chosen-coordinator",
            workers:
              (agent === "claude-code" || agent === "codex") && workers !== SESSION_MODEL
                ? workers
                : "",
            effort: "medium",
          })
        }
      }
    }
  })

  test("another agent picks its own models", () => {
    expect(startDefaults(DEFAULT_CONFIG, "other", false)).toEqual({
      agent: "other",
      model: "",
      workers: "",
      effort: "high",
      where: "new",
    })
  })
})

describe("the agent a build starts on", () => {
  const config = (agent: string, lastAgent: string) =>
    ({ implement: { defaults: { agent }, lastAgent } }) as never
  const any = () => true

  test("the planner's agent, then Build defaults' agent, then the last build's", () => {
    expect(buildAgentOf("codex", config("pi", "cursor"), any)).toBe("codex")
    expect(buildAgentOf(undefined, config("pi", "cursor"), any)).toBe("pi")
    expect(buildAgentOf(undefined, config("pi", "cursor"), (a) => a !== "pi")).toBe("cursor")
    expect(buildAgentOf("codex", config("pi", "cursor"), (a) => a === "cursor")).toBe("cursor")
  })

  test("none applies: null, so the caller falls back to an installed agent", () => {
    expect(buildAgentOf(undefined, config("pi", ""), (a) => a === "codex")).toBeNull()
    expect(buildAgentOf("unknown", config("muse", ""), any)).toBeNull()
  })
})

describe("the start recorded on the task", () => {
  const choice = {
    agent: "claude-code",
    orchestrator: "opus",
    workers: "sonnet",
    effort: "xhigh",
    where: "new",
  }
  const task = (stage: string) => ({
    runtimeDir: "/home/u/.qualitylayer/projects/p/tasks/t",
    stage,
  })

  test("an approved Plan records it, and it reads back", async () => {
    const { ctx } = memCtx()
    const recorded = await recordStart(ctx, task("implement") as never, choice)
    expect(recorded.ok).toBe(true)
    expect(await readStart(ctx, task("implement"))).toEqual({
      ...choice,
      at: ctx.clock.now(),
    } as never)
  })

  test("a task that is not waiting for its build takes none; without one nothing reads back", async () => {
    const { ctx } = memCtx()
    const refused = await recordStart(ctx, task("plan") as never, choice)
    expect(refused.ok).toBe(false)
    expect(await readStart(ctx, task("plan"))).toBeNull()
  })

  test("a choice that names an unknown agent, effort or place, or no model, is refused", () => {
    for (const bad of [
      { ...choice, agent: "muse" },
      { ...choice, effort: "ultra" },
      { ...choice, agent: "codex", effort: "max" },
      { ...choice, where: "cloud" },
      { ...choice, orchestrator: "rm -rf" },
      { ...choice, workers: "rm -rf" },
      null,
    ])
      expect(parseStart(bad, 0).ok).toBe(false)
    // Empty model/effort values retain the native agent's settings, including its subagent default.
    expect(parseStart({ ...choice, orchestrator: "", effort: "" }, 0).ok).toBe(true)
    expect(parseStart({ ...choice, workers: "" }, 0).ok).toBe(true)
    // Max is a level Claude Code lists.
    expect(parseStart({ ...choice, effort: "max" }, 0).ok).toBe(true)
  })

  test("a record an earlier version wrote with its retired goal field still reads", () => {
    const old = parseStart({ ...choice, goal: true }, 3)
    expect(old).toEqual({ ok: true, data: { ...choice, orchestrator: "opus", at: 3 } } as never)
  })

  test("a build-here route names the planner's session and the Plan gate, and reads back", async () => {
    const { ctx } = memCtx()
    const route = {
      ...choice,
      where: "here",
      session: "claude-code:abc",
      gate: "g-1",
      compact: true,
    }
    expect((await recordStart(ctx, task("implement") as never, route)).ok).toBe(true)
    expect(await readStart(ctx, task("implement"))).toEqual({
      ...route,
      at: ctx.clock.now(),
    } as never)
    const plain = parseStart(
      { ...choice, where: "here", session: "claude-code:abc", gate: "g-1" },
      0,
    )
    expect(plain.ok && plain.data.compact).toBeUndefined()
  })

  test("a route missing its session or gate, or attached to a new session, is refused", () => {
    for (const bad of [
      { ...choice, where: "here", session: "claude-code:abc" },
      { ...choice, where: "here", gate: "g-1" },
      { ...choice, where: "here", session: "", gate: "g-1" },
      { ...choice, where: "new", session: "claude-code:abc", gate: "g-1" },
      { ...choice, where: "here", compact: true },
      { ...choice, where: "here", session: "s", gate: "g", compact: "yes" },
    ])
      expect(parseStart(bad, 0).ok).toBe(false)
    // The App's own Build here, started in the App, names no planner session.
    expect(parseStart({ ...choice, where: "here" }, 0).ok).toBe(true)
  })

  test("another agent picks its own models: none and no effort are recorded", () => {
    const other = parseStart({ agent: "other", where: "new", effort: "xhigh" }, 5)
    expect(other).toEqual({
      ok: true,
      data: {
        agent: "other",
        orchestrator: null,
        workers: null,
        effort: null,
        where: "new",
        at: 5,
      },
    })
  })
})
