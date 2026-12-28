// The cost view names every agent after its work and model, and lists all of them: a task like
// Settings cleanup ran many helpers whose briefs were files, and the panel showed 2 (both "slice
// build"). The rows here come from the shapes of those real transcripts.

import { describe, expect, test } from "bun:test"
import { noteCostSession, taskCost } from "../../src/core/cost/index.ts"
import {
  helperLabel,
  modelLabel,
  projectChecks,
  type TaskCost,
  worthALook,
} from "../../src/core/cost/labels.ts"
import { scanBrief } from "../../src/core/cost/transcripts.ts"
import type { Task } from "../../src/core/task/store.ts"
import { memCtx } from "../helpers/memCtx.ts"

const HOME = "/home/test"
const RUNTIME = "/home/test/.qualitylayer/projects/p/tasks/t"
const PROJECT = `${HOME}/.claude/projects/-repo`
const MIN = 60_000
const T0 = Date.parse("2026-10-03T09:00:00Z")

const line = (row: unknown) => `${JSON.stringify(row)}\n`

test("mixed priced and unpriced calls retain dollars and name an agent's own helper", async () => {
  const { ctx } = memCtx({ env: { HOME, CLAUDE_CODE_SESSION_ID: "mixed" } })
  const task = { runtimeDir: RUNTIME, slug: "t", stage: "plan" } as Task
  await noteCostSession(ctx, task)
  await ctx.fs.writeFile(
    `${PROJECT}/mixed.jsonl`,
    line({
      type: "assistant",
      timestamp: new Date(T0).toISOString(),
      message: {
        id: "priced",
        model: "claude-opus-5-5",
        usage: { input_tokens: 1_000_000, output_tokens: 0 },
      },
    }),
  )
  await ctx.fs.writeFile(
    `${PROJECT}/mixed/subagents/agent-own.jsonl`,
    line({
      type: "assistant",
      timestamp: new Date(T0 + MIN).toISOString(),
      message: {
        id: "unpriced",
        model: "unpriced-model",
        usage: { input_tokens: 260_000_000, output_tokens: 0 },
      },
    }),
  )
  await ctx.fs.writeFile(
    `${PROJECT}/mixed/subagents/agent-own.meta.json`,
    JSON.stringify({ description: "Find the task actions menu" }),
  )
  const result = await taskCost(ctx, task)
  expect(result.total.usd).toBe(4)
  expect(result.total.unpriced).toEqual([{ model: "unpriced-model", tokens: 260_000_000 }])
  expect(result.helpers[0]).toMatchObject({
    kind: "own-helper",
    label: "Claude Code's own helper · Find the task actions menu",
  })
})

test("an own helper's ordinary description does not turn it into a QualityLayer role", async () => {
  const { ctx, task } = await session([
    {
      file: "agent-own",
      description: "Fix the task actions menu",
      prompt: "Find why the task actions menu is hidden",
      at: T0 + MIN,
    },
  ])
  expect((await taskCost(ctx, task)).helpers[0]).toMatchObject({
    kind: "own-helper",
    label: "Claude Code's own helper · Fix the task actions menu",
  })
})

/** One Claude Code transcript: a first prompt, a later tool call naming the progress id, and calls. */
function transcript(opts: {
  prompt: string
  later?: string
  model: string
  from: number
  calls?: number
  gap?: number
  /** A shell command the helper itself ran (a tool_use of its first message). */
  ran?: string
}) {
  let text = line({
    type: "user",
    timestamp: new Date(opts.from).toISOString(),
    message: { role: "user", content: opts.prompt },
  })
  if (opts.later !== undefined)
    text += line({
      type: "user",
      timestamp: new Date(opts.from + 1000).toISOString(),
      message: { role: "user", content: [{ type: "tool_result", content: opts.later }] },
    })
  for (let i = 0; i < (opts.calls ?? 2); i++)
    text += line({
      type: "assistant",
      timestamp: new Date(opts.from + 2000 + i * (opts.gap ?? 30_000)).toISOString(),
      message: {
        id: `m-${opts.from}-${opts.model}-${i}-${Math.abs(opts.prompt.length)}`,
        model: opts.model,
        usage: { input_tokens: 100, output_tokens: 1000, cache_read_input_tokens: 5000 },
        ...(i === 0 && opts.ran !== undefined
          ? { content: [{ type: "tool_use", name: "Bash", input: { command: opts.ran } }] }
          : {}),
      },
    })
  return text
}

type Spec = {
  file: string
  description: string
  prompt?: string
  later?: string
  model?: string
  at: number
  ran?: string
  calls?: number
  gap?: number
}

/** A session with `specs` as its subagents. */
async function session(specs: Spec[]) {
  const made = memCtx({ env: { HOME, CLAUDE_CODE_SESSION_ID: "s1" } })
  const task = { runtimeDir: RUNTIME, stage: "verify", slug: "t" } as unknown as Task
  await noteCostSession(made.ctx, task)
  await made.ctx.fs.mkdir(`${PROJECT}/s1/subagents`)
  await made.ctx.fs.writeFile(
    `${PROJECT}/s1.jsonl`,
    transcript({ prompt: "/ql settings", model: "claude-opus-5-5", from: T0, calls: 3 }),
  )
  for (const spec of specs) {
    await made.ctx.fs.writeFile(
      `${PROJECT}/s1/subagents/${spec.file}.jsonl`,
      transcript({
        prompt: spec.prompt ?? "Your complete assignment is in the file /private/tmp/brief.md",
        later: spec.later,
        model: spec.model ?? "claude-sonnet-5-5",
        from: spec.at,
        ran: spec.ran,
        calls: spec.calls,
        gap: spec.gap,
      }),
    )
    await made.ctx.fs.writeFile(
      `${PROJECT}/s1/subagents/${spec.file}.meta.json`,
      JSON.stringify({ agentType: "general-purpose", description: spec.description }),
    )
  }
  return { ...made, task }
}

const progress = (id: string) => `run qualitylayer progress ${id} "reading"`

/** The helpers of a Settings-cleanup-shaped task, each brief a file read, never the first prompt. */
const HELPERS: Spec[] = [
  ...[1, 2, 3].map((n, i) => ({
    file: `agent-r${n}`,
    description: `Research ${["links and models", "retries", "trials"][i]}`,
    later: progress(`r${n}-og09i`),
    at: T0 + (1 + i) * MIN,
  })),
  {
    file: "agent-r4",
    description: "Research the group picker",
    later: progress("r4-og09i"),
    at: T0 + 7 * MIN,
  },
  {
    file: "agent-xr",
    description: "Second opinion on the Plan",
    prompt: "## You are reviewing: the plan\n\nWork highest-risk first.",
    at: T0 + 8 * MIN,
  },
  {
    file: "agent-cs",
    description: "Build slice 1 thing",
    prompt: "Build Chat slice 1: Fewer settings",
    later: progress("cs1-x1"),
    at: T0 + 15 * MIN,
  },
  {
    file: "agent-fx",
    description: "Fix red test suite",
    later: progress("fx-sr253"),
    at: T0 + 50 * MIN,
  },
  {
    file: "agent-sec",
    description: "Security pass",
    later: progress("q-security-a1"),
    at: T0 + 56 * MIN,
    model: "claude-opus-5-5",
  },
  ...[1, 2, 3].map((k) => ({
    file: `agent-j${k}`,
    description: `Judge share ${k}`,
    prompt: "You are a judge for the user's QualityLayer task.",
    later: progress(`j1-s${k}-t1ff2`),
    at: T0 + (60 + k) * MIN,
    model: "claude-opus-5-5",
  })),
]

describe("the cost view lists every helper, named after its work and model", () => {
  test('every helper is listed, none called "slice build"', async () => {
    // 4 research, 1 cross review, 1 Chat slice, 1 fix, 1 security, 3 judge parts.
    expect(HELPERS).toHaveLength(11)
    const { ctx, task } = await session(HELPERS)
    const cost = await taskCost(ctx, task)
    expect(cost.helpers).toHaveLength(11)
    const labels = cost.helpers.map((h) => h.label)
    expect(labels.some((l) => /slice build/i.test(l))).toBe(false)
    expect(new Set(labels).size).toBe(11)
    expect(labels).toContain("Step 1")
    expect(labels).toContain("Security check")
    expect(labels).toContain("Checking · part 1 of 3")
    expect(labels).toContain("Checking · part 3 of 3")
    expect(labels).toContain("Fix red test suite")
    expect(labels).toContain("Research · links and models")
    expect(cost.helpers.find((h) => h.label === "Security check")?.modelLabel).toBe("Opus 5.5")
    expect(cost.helpers.find((h) => h.label.startsWith("Checking"))?.modelLabel).toBe("Opus 5.5")
  })

  test("a helper whose brief names no id still gets a row, labelled from what it was told", async () => {
    const { ctx, task } = await session([
      {
        file: "agent-zz",
        description: "Look at the picker",
        prompt: "You are the security review for the user's task.",
        at: T0 + MIN,
      },
    ])
    const cost = await taskCost(ctx, task)
    expect(cost.helpers).toHaveLength(1)
    expect(cost.helpers[0]).toMatchObject({ kind: "security", label: "Security check" })
  })

  test("slices that name no number are never labelled from their description, and are told apart", async () => {
    const { ctx, task } = await session([
      { file: "agent-a", description: "slice build", at: T0 + MIN },
      { file: "agent-b", description: "slice build", at: T0 + 2 * MIN },
    ])
    const labels = (await taskCost(ctx, task)).helpers.map((h) => h.label)
    expect(labels).toHaveLength(2)
    expect(labels.some((l) => /slice build/i.test(l))).toBe(false)
    expect(new Set(labels).size).toBe(2)
    expect(labels.every((l) => l.startsWith("Step"))).toBe(true)
  })

  test("a helper's id comes from its own brief or commands, not from a log it merely read", async () => {
    const { ctx, task } = await session([
      {
        file: "agent-j",
        description: "Judge part",
        prompt: "You are a judge for the user's QualityLayer task.",
        later: progress("j1-s2-t1ff2"),
        at: T0 + MIN,
      },
      {
        file: "agent-fx",
        description: "Fix the findings",
        // It read the judge's report first, which quotes the judge's progress command.
        later: `${progress("j1-s2-t1ff2")} then ${progress("fx-own1")}`,
        ran: progress("fx-own1"),
        at: T0 + 2 * MIN,
      },
    ])
    const cost = await taskCost(ctx, task)
    expect(cost.helpers.map((h) => h.id).sort()).toEqual(["fx-own1", "j1-s2-t1ff2"])
    expect(cost.helpers.find((h) => h.id === "fx-own1")?.kind).toBe("fix")
  })

  test("a helper's whole cost is in the step it began in, so every step is its session plus its rows", async () => {
    const { ctx, task } = await session([
      {
        file: "agent-s1",
        description: "Build slice 1",
        later: progress("cs1-x1"),
        at: T0 + MIN,
        calls: 6,
        gap: 2 * MIN,
      },
      {
        file: "agent-sec",
        description: "Security pass",
        later: progress("q-security-s5gvg"),
        at: T0 + 5 * MIN,
        calls: 4,
        gap: 2 * MIN,
      },
    ])
    // Implement begins while both are still running.
    await ctx.fs.writeFile(
      `${RUNTIME}/events.ndjson`,
      [
        { ts: T0, event: "task_created" },
        { ts: T0 + 4 * MIN, event: "approved", from: "plan", to: "implement" },
        { ts: T0 + 8 * MIN, event: "approved", from: "implement", to: "verify" },
      ]
        .map((e) => JSON.stringify(e))
        .join("\n"),
    )
    const cost = await taskCost(ctx, task)
    expect(cost.helpers).toHaveLength(2)
    expect(cost.helpers.map((h) => h.calls)).toEqual([6, 4])
    for (const step of cost.steps) {
      const rows = cost.helpers.filter((h) => h.step === step.step)
      const parts = [step.session?.all ?? 0, ...rows.map((h) => h.all)]
      expect(step.all).toBe(parts.reduce((n, x) => n + x, 0))
      expect(step.usd).toBeCloseTo(
        (step.session?.usd ?? 0) + rows.reduce((n, h) => n + (h.usd ?? 0), 0),
        6,
      )
    }
    expect(cost.total.all).toBe(cost.steps.reduce((n, s) => n + s.all, 0))
    expect(cost.helpers.map((h) => h.step)).toEqual(["plan", "implement"])
  })

  test("each step carries its own session, helpers' step and active time", async () => {
    const { ctx, task } = await session(HELPERS.slice(0, 4))
    const cost = await taskCost(ctx, task)
    const step = cost.steps[0]
    expect(step?.session?.model).toBe("claude-opus-5-5")
    expect(step?.ms).toBeGreaterThan(0)
    expect(cost.helpers.every((h) => h.step === "plan")).toBe(true)
    expect(cost.total.ms).toBe(cost.steps.reduce((n, s) => n + s.ms, 0))
  })
})

describe("labels", () => {
  test("every kind has a plain label and never the banned words", () => {
    const cases: [Parameters<typeof helperLabel>[0], string][] = [
      [{ kind: "research", id: "r1-a", description: "Research links" }, "Research · links"],
      [{ kind: "research", id: "r2-a", description: null }, "Research 2"],
      [{ kind: "slice", id: "cs4-a", description: null }, "Step 4"],
      [{ kind: "slice", id: "x", description: "Build slice 4 copy" }, "Step 4"],
      [{ kind: "security", id: "q-security-a", description: null }, "Security check"],
      [{ kind: "fix", id: "fx-a", description: null }, "Fix"],
      [{ kind: "cross-review", id: "x", description: null }, "Cross review"],
      [
        { kind: "own-helper", id: "agent-1", description: "Try the thing" },
        "Claude Code's own helper · Try the thing",
      ],
      [{ kind: "own-helper", id: "agent-1", description: null }, "Agent's own helper"],
      // An agent's own words that carry the machinery's vocabulary give way to the kind's label.
      [{ kind: "fix", id: "fx-a", description: "Fix judge findings" }, "Fix"],
      [
        { kind: "research", id: "r2-a", description: "Research helper for the picker" },
        "Research 2",
      ],
      [{ kind: "research", id: "x", description: "Research the round limit" }, "Research"],
      [
        { kind: "own-helper", id: "agent-1", description: "Second round of the check" },
        "Claude Code's own helper · Second round of the check",
      ],
      [
        { kind: "own-helper", id: "agent-1", description: "Gate verdict probe" },
        "Claude Code's own helper · Gate verdict probe",
      ],
      [{ kind: "slice", id: "agent-1", description: "slice build" }, "Step"],
    ]
    for (const [input, label] of cases) {
      expect(helperLabel(input)).toBe(label)
      if (input.kind !== "own-helper")
        expect(label).not.toMatch(/judge|helper|round|verdict|probe|slice build/i)
    }
  })

  test("a model reads as people say it", () => {
    expect(modelLabel("claude-sonnet-5-5")).toBe("Sonnet 5.5")
    expect(modelLabel("claude-opus-5-5")).toBe("Opus 5.5")
    expect(modelLabel("claude-opus-5-6")).toBe("Opus 5.6")
    expect(modelLabel("claude-opus-5-6[1m]")).toBe("Opus 5.6")
    expect(modelLabel("anthropic/claude-sonnet-5-6-20261210")).toBe("Sonnet 5.6")
    expect(modelLabel("claude-opus-5.5")).toBe("Opus 5.5")
    expect(modelLabel("claude-opus-5-5-high")).toBe("Opus 5.5 (High)")
    expect(modelLabel("gemini-4-neon-xhigh")).toBe("Gemini 4 Neon (XHigh)")
    expect(modelLabel("gemini-helium-low")).toBe("Gemini Helium (Low)")
    expect(modelLabel("gpt-6.3-astra-2026-11-20")).toBe("GPT-6.3 Astra")
    expect(modelLabel("mystery-model")).toBe("mystery-model")
    expect(modelLabel("claude-haiku-4-5-20251001")).toBe("Haiku 4.5")
    expect(modelLabel("gpt-6.1-sol")).toBe("GPT-6.1 Sol")
    expect(modelLabel("unknown")).toBe("unknown model")
  })

  test("a brief names its id", () => {
    const brief = scanBrief(JSON.stringify({ x: progress("cs2-x2") }))
    expect(brief.helper).toBe("cs2-x2")
    expect(scanBrief("nothing here")).toEqual({ helper: null })
    expect(scanBrief("run `qualitylayer progress done --agent j3-x1 --task t`").helper).toBe(
      "j3-x1",
    )
    expect(scanBrief('qualitylayer progress "Reading" --agent j3-x1').helper).toBe("j3-x1")
    expect(scanBrief("qualitylayer progress done\nqualitylayer progress build").helper).toBeNull()
  })
})

describe("project checks", () => {
  const rec = (command: string, at: number, ms?: number, scope = "all") => ({
    scope,
    command,
    exit: 0,
    at,
    revision: "r",
    ran: true,
    ms,
  })

  test("a full run is one pass over the all-scope commands; four passes make four runs, with their time", () => {
    const records = [rec("lint", 1, 1000)]
    for (let run = 0; run < 4; run++) {
      records.push(rec("typecheck", 100 + run * 10, 60_000), rec("test", 101 + run * 10, 120_000))
    }
    records.push(rec("bun test one", 5, 10, "T1"))
    expect(projectChecks(records)).toEqual({ runs: 4, ms: 4 * 180_000 + 1000, firstAt: 1 })
  })

  test("no run of the full set, no row", () => {
    expect(projectChecks([rec("x", 1, 10, "T1")])).toBeNull()
  })
})

describe("Worth a look", () => {
  const line = (usd: number | null) => ({
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 },
    all: 1000,
    usd,
  })
  const cost = (
    helpers: { label: string; usd: number | null; calls?: number; reread?: number }[],
    stepUsd = 18.22,
    runs = 0,
  ) =>
    ({
      steps: [{ step: "implement", ms: 44 * MIN, session: null, ...line(stepUsd) }],
      helpers: helpers.map((h, i) => ({
        id: `h${i}`,
        kind: "slice",
        label: h.label,
        model: "claude-sonnet-5-5",
        modelLabel: "Sonnet 5.5",
        ms: MIN,
        step: "implement",
        calls: h.calls ?? 0,
        ...line(h.usd),
        tokens: { ...line(h.usd).tokens, cacheRead: h.reread ?? 0 },
      })),
      checks: runs > 0 ? { step: "implement", runs, ms: 30 * MIN } : null,
      total: { ms: 44 * MIN, ...line(stepUsd) },
      note: "",
      missing: 0,
    }) as unknown as TaskCost

  test("one helper over half of its step's cost is worth a look", () => {
    const found = worthALook(
      cost([
        { label: "Fix red test suite", usd: 11 },
        { label: "Security check", usd: 2 },
      ]),
    )
    expect(found?.text).toContain("Fix red test suite cost $11.00")
    expect(found?.text).toContain("$18.22")
    expect(found?.text).toContain("Implement")
  })

  test("it says why: the calls it made and the tokens it re-read", () => {
    const found = worthALook(
      cost([{ label: "Fix rate limit per key", usd: 10.4, calls: 124, reread: 24_000_000 }]),
    )
    expect(found?.text).toBe(
      "Fix rate limit per key cost $10.40 of Implement's $18.22, over half of that step (124 calls, 24M tokens re-read).",
    )
  })

  test("a dominant helper and repeated project checks are said in one line", () => {
    const found = worthALook(
      cost([{ label: "Security check", usd: 12, calls: 50, reread: 1_200_000 }], 18.22, 4),
    )
    expect(found?.text).toContain("Security check cost $12.00")
    expect(found?.text).toContain("(50 calls, 1.2M tokens re-read)")
    expect(found?.text).toContain("The project checks ran 4 times in Implement.")
  })

  test("an even spread is not", () => {
    expect(
      worthALook(
        cost([
          { label: "a", usd: 6 },
          { label: "b", usd: 6 },
          { label: "c", usd: 6 },
        ]),
      ),
    ).toBeNull()
  })

  test("a cheap step is never flagged, whatever the split", () => {
    expect(worthALook(cost([{ label: "a", usd: 0.4 }], 0.5))).toBeNull()
  })

  test("project checks that ran three or more times and took over half the step's time are", () => {
    const found = worthALook(cost([{ label: "a", usd: 1 }], 18.22, 4))
    expect(found?.text).toContain("project checks ran 4 times")
    expect(worthALook(cost([{ label: "a", usd: 1 }], 18.22, 2))).toBeNull()
  })

  test("unpriced helpers are never compared", () => {
    expect(worthALook(cost([{ label: "a", usd: null }], 0))).toBeNull()
    const mixed = cost([{ label: "a", usd: 12 }])
    if (mixed.helpers[0]) mixed.helpers[0].unpriced = [{ model: "unpriced-model", tokens: 1000 }]
    expect(worthALook(mixed)).toBeNull()
  })
})
