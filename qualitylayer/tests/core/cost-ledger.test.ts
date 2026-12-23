import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { noteCostSession, taskCost } from "../../src/core/cost/index.ts"
import {
  indexSessions,
  type LedgerCall,
  offsetFile,
  readLedger,
  spentIn,
  upsertLedger,
} from "../../src/core/cost/ledger.ts"
import type { Task } from "../../src/core/task/store.ts"
import { shellRoute } from "../../src/server/interaction-shell.ts"
import { memCtx } from "../helpers/memCtx.ts"

const fixture = (name: string) =>
  readFileSync(join(import.meta.dir, "../fixtures/transcripts", name), "utf8")
test("period spending keeps unpriced tokens with the task that spent them", () => {
  const row = {
    at: 5,
    taskId: "p~one",
    title: "One",
    model: "unknown",
    usd: null,
    input: 100,
    output: 20,
    cacheRead: 30,
    cacheWrite: 40,
  } as LedgerCall
  const total = spentIn(
    [row, { ...row, taskId: "p~two", title: "Two", usd: 2 }, { ...row, at: 20 }],
    0,
    10,
  )
  expect(total.tasks.find((t) => t.id === "p~one")).toEqual({
    id: "p~one",
    title: "One",
    usd: 0,
    unpricedTokens: 190,
  })
  expect(total.tasks.find((t) => t.id === "p~two")?.unpricedTokens).toBeUndefined()
  expect(total.unpriced).toEqual([{ model: "unknown", tokens: 190 }])
  expect(total.usd).toBe(2)
})

test("task and step estimates preserve request tiers and long-context boundaries across reloads", async () => {
  const { ctx } = memCtx({ env: { HOME: "/home/test", CODEX_THREAD_ID: "priced" } })
  const task = { runtimeDir: "/home/test/.qualitylayer/task", slug: "t", stage: "plan" } as Task
  await noteCostSession(ctx, task)
  const at = "2026-10-08T10:00:00.000Z"
  const line = (type: string, payload: unknown) => JSON.stringify({ timestamp: at, type, payload })
  const usage = (input: number, cache: number, output: number, prompt: number) =>
    line("event_msg", {
      type: "token_count",
      info: {
        total_token_usage: {
          input_tokens: input,
          cached_input_tokens: cache,
          output_tokens: output,
        },
        last_token_usage: { input_tokens: prompt },
      },
    })
  const text = [
    line("session_meta", { id: "priced", cwd: "/repo" }),
    line("turn_context", { model: "gpt-6.1-sol", service_tier: "priority" }),
    usage(150_000, 140_000, 100, 150_000),
    line("turn_context", { model: "gpt-6.1-sol" }),
    usage(290_000, 270_000, 300, 140_000),
    line("turn_context", { model: "gpt-6.1-sol", service_tier: "flex", regional_processing: true }),
    usage(590_000, 520_000, 400, 300_000),
    "",
  ].join("\n")
  await ctx.fs.writeFile("/home/test/.codex/sessions/rollout-priced.jsonl", text)
  const first = await taskCost(ctx, task)
  expect(first.total.usd).toBeCloseTo(0.243325, 10)
  expect(first.steps[0]?.usd).toBeCloseTo(0.243325, 10)
  expect(first.total.unpriced).toEqual([])
  const rows = await readLedger(ctx)
  expect(rows).toHaveLength(3)
  expect(rows.map((row) => row.pricing?.promptTokens)).toEqual([150_000, 140_000, 300_000])
  expect(rows.map((row) => row.pricing?.serviceTier)).toEqual(["priority", undefined, "flex"])
  const again = await taskCost(ctx, task)
  expect(again.total.usd).toBeCloseTo(first.total.usd as number, 10)
  expect(await readLedger(ctx)).toHaveLength(3)
  // A later append has no new turn_context: the incremental reader keeps the recorded tier.
  await ctx.fs.append(
    "/home/test/.codex/sessions/rollout-priced.jsonl",
    `${usage(890_000, 790_000, 500, 300_000)}\n`,
  )
  const appended = await taskCost(ctx, task)
  expect(appended.total.usd).toBeCloseTo(0.33985, 10)
  const updated = await readLedger(ctx)
  expect(updated).toHaveLength(4)
  expect(updated[3]?.pricing).toEqual({
    serviceTier: "flex",
    regional: true,
    promptTokens: 300_000,
  })
})

test("formerly unpriced historical calls gain verified estimates without ledger writes or hiding unknown models", async () => {
  const { ctx } = memCtx()
  const path = join(ctx.home, "cost", "2026-10.ndjson")
  const row = {
    call: "known",
    at: 5,
    taskId: "p~t",
    title: "Historical estimate",
    model: "gpt-6.1-sol",
    usd: null,
    input: 10_000,
    cacheRead: 100_000,
    output: 100,
    cacheWrite: 0,
    cacheWrite5m: 0,
    cacheWrite1h: 0,
    pricing: { promptTokens: 300_000, serviceTier: "priority" },
  }
  const raw = `${[row, { ...row, call: "unknown", model: "unpriced-model" }]
    .map((row) => JSON.stringify(row))
    .join("\n")}\n`
  await ctx.fs.writeFile(path, raw)
  const rows = await readLedger(ctx)
  expect(rows[0]?.usd).toBeCloseTo(0.123, 10)
  expect(rows[1]?.usd).toBeNull()
  expect(await ctx.fs.readFile(path)).toBe(raw)
  const period = spentIn(rows, 0, 10)
  expect(period.usd).toBeCloseTo(0.123, 10)
  expect(period.unpriced).toEqual([{ model: "unpriced-model", tokens: 110_100 }])
})
test("indexing both agents twice keeps each timestamped call once and survives usage updates", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test", CLAUDE_CODE_SESSION_ID: "s1" } })
  const task = {
    runtimeDir: `${ctx.home}/projects/p/tasks/t`,
    repoId: "p",
    slug: "t",
    stage: "plan",
    title: "A task",
  } as Task
  await noteCostSession(ctx, task)
  await fs.writeFile(
    `${task.runtimeDir}/cost-sessions.json`,
    JSON.stringify([
      { agent: "claude-code", id: "s1", at: 1 },
      { agent: "codex", id: "thread-parent", at: 1 },
    ]),
  )
  const path = "/home/test/.claude/projects/-repo/s1.jsonl"
  await fs.writeFile(path, fixture("claude/s1.jsonl"))
  await fs.writeFile(
    "/home/test/.codex/sessions/rollout-parent.jsonl",
    fixture("codex-rollout.jsonl"),
  )
  await taskCost(ctx, task)
  expect(await indexSessions(ctx)).toBe(0)
  const calls = await readLedger(ctx)
  expect(calls).toHaveLength(4)
  expect(calls.find((c) => c.call === "claude-code:s1:msg_a")?.at).toBe(
    Date.parse("2026-10-03T10:00:04Z"),
  )
  await fs.append(
    path,
    `${JSON.stringify({ type: "assistant", timestamp: "2026-10-03T10:00:05Z", message: { id: "msg_a", model: "claude-opus-5-5", usage: { input_tokens: 10, output_tokens: 250, cache_creation_input_tokens: 1000 } } })}\n`,
  )
  await indexSessions(ctx)
  expect((await readLedger(ctx)).filter((c) => c.call === "claude-code:s1:msg_a")).toHaveLength(1)
  expect((await readLedger(ctx)).find((c) => c.call === "claude-code:s1:msg_a")?.output).toBe(250)
  const saved = await fs.readFile(offsetFile(ctx, path))
  await fs.append(
    path,
    `${JSON.stringify({ type: "assistant", timestamp: "2026-10-03T10:00:20Z", message: { id: "msg_c", model: "claude-opus-5-5", usage: { input_tokens: 3, output_tokens: 4 } } })}\n`,
  )
  await indexSessions(ctx)
  await fs.writeFile(offsetFile(ctx, path), saved)
  await indexSessions(ctx)
  expect(await readLedger(ctx)).toHaveLength(5)
  expect((await taskCost(ctx, task)).total.tokens.output).toBe(434)
})

test("a Codex appended cumulative total uses the saved baseline and unchanged reads skip transcripts", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test", CODEX_THREAD_ID: "thread-parent" } })
  const task = {
    runtimeDir: `${ctx.home}/projects/p/tasks/t`,
    repoId: "p",
    slug: "t",
    stage: "plan",
  } as Task
  await noteCostSession(ctx, task)
  const path = "/home/test/.codex/sessions/rollout-parent.jsonl"
  await fs.writeFile(path, fixture("codex-rollout.jsonl"))
  await taskCost(ctx, task)
  const reads: string[] = []
  const read = fs.readFile
  fs.readFile = async (file) => {
    reads.push(file)
    return read(file)
  }
  expect(await indexSessions(ctx)).toBe(0)
  expect(reads).not.toContain(path)
  await fs.append(
    path,
    `${JSON.stringify({ timestamp: "2026-10-03T11:00:08Z", type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 2300, cached_input_tokens: 900, output_tokens: 100 } } } })}\n`,
  )
  expect(await indexSessions(ctx)).toBe(1)
  const calls = await readLedger(ctx)
  expect(calls).toHaveLength(3)
  expect(calls[2]).toMatchObject({
    call: "codex:thread-parent:2",
    input: 200,
    output: 20,
    cacheRead: 0,
  })
})

test("a nested Codex helper belongs to the same task and counts once", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test", CODEX_THREAD_ID: "thread-parent" } })
  const task = {
    runtimeDir: `${ctx.home}/projects/p/tasks/t`,
    repoId: "p",
    slug: "t",
    stage: "plan",
  } as Task
  await noteCostSession(ctx, task)
  for (const [id, parent] of [
    ["thread-parent", null],
    ["child", "thread-parent"],
    ["grandchild", "child"],
  ]) {
    const text = fixture("codex-rollout.jsonl")
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const row = JSON.parse(line)
        if (row.type === "session_meta") {
          row.payload.id = id
          row.payload.source = parent
            ? { subagent: { thread_spawn: { parent_thread_id: parent } } }
            : "exec"
        }
        return `${JSON.stringify(row)}\n`
      })
      .join("")
    await fs.writeFile(`/home/test/.codex/sessions/rollout-${id}.jsonl`, text)
  }
  const cost = await taskCost(ctx, task)
  expect(cost.total.all).toBe(6540)
  expect(cost.helpers).toHaveLength(2)
  expect(cost.helpers.every((helper) => helper.kind === "own-helper")).toBe(true)
  expect(await indexSessions(ctx)).toBe(0)
})

test("Home retains ledger spending when the task is no longer in its inventory", async () => {
  const { ctx, fs } = memCtx({
    env: { HOME: "/home/test", CLAUDE_CODE_SESSION_ID: "kept" },
    clockStart: Date.parse("2026-10-03T12:00:00Z"),
  })
  const task = {
    runtimeDir: `${ctx.home}/projects/p/tasks/t`,
    repoId: "p",
    slug: "t",
    stage: "plan",
    title: "Kept history",
  } as Task
  await noteCostSession(ctx, task)
  await fs.writeFile(
    "/home/test/.claude/projects/-repo/kept.jsonl",
    `${JSON.stringify({ type: "assistant", timestamp: "2026-10-03T10:00:00Z", message: { id: "kept", model: "claude-opus-5-5", usage: { input_tokens: 1_000_000, output_tokens: 0 } } })}\n`,
  )
  await taskCost(ctx, task)
  const response = await shellRoute(
    ctx,
    null,
    ["shell", "home"],
    new Request("http://localhost/api/interaction/shell/home?timezone=UTC"),
  )
  const data = await response?.json()
  expect(data.facts.periods.today.spentUsd).toBe(4)
  expect(data.facts.periods.today.spending.tasks).toEqual([
    { id: "p~t", title: "Kept history", usd: 4 },
  ])
})

test("indexed usage remains priced after its source transcript is removed", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test", CLAUDE_CODE_SESSION_ID: "s1" } })
  const task = {
    runtimeDir: `${ctx.home}/projects/p/tasks/t`,
    repoId: "p",
    slug: "t",
    stage: "plan",
  } as Task
  await noteCostSession(ctx, task)
  const path = "/home/test/.claude/projects/-repo/s1.jsonl"
  await fs.writeFile(path, fixture("claude/s1.jsonl"))
  const before = await taskCost(ctx, task)
  await fs.remove(path)
  const after = await taskCost(ctx, task)
  expect(after.total).toEqual(before.total)
  expect(after.missing).toBe(0)
})

test("a late timestamp keeps the newer usage even when its month precedes import", async () => {
  const { ctx, fs } = memCtx({
    env: { HOME: "/home/test", CLAUDE_CODE_SESSION_ID: "late" },
    clockStart: Date.parse("2026-10-03T12:00:00Z"),
  })
  const task = {
    runtimeDir: `${ctx.home}/projects/p/tasks/t`,
    repoId: "p",
    slug: "t",
    stage: "plan",
  } as Task
  await noteCostSession(ctx, task)
  const path = "/home/test/.claude/projects/-repo/late.jsonl"
  const message = {
    id: "late",
    model: "claude-opus-5-5",
    usage: { input_tokens: 1, output_tokens: 1 },
  }
  await fs.writeFile(path, `${JSON.stringify({ type: "assistant", message })}\n`)
  await taskCost(ctx, task)
  await fs.append(
    path,
    `${JSON.stringify({ type: "assistant", timestamp: "2026-09-30T10:00:00Z", message: { ...message, usage: { input_tokens: 1, output_tokens: 2 } } })}\n`,
  )
  await indexSessions(ctx)
  expect((await readLedger(ctx))[0]).toMatchObject({
    at: Date.parse("2026-09-30T10:00:00Z"),
    output: 2,
  })
})

test("Codex discovery reads only a header from unrelated rollouts", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test", CODEX_THREAD_ID: "thread-parent" } })
  const task = {
    runtimeDir: `${ctx.home}/projects/p/tasks/t`,
    repoId: "p",
    slug: "t",
    stage: "plan",
  } as Task
  await noteCostSession(ctx, task)
  const parent = "/home/test/.codex/sessions/rollout-parent.jsonl"
  const unrelated = "/home/test/.codex/sessions/rollout-unrelated.jsonl"
  const largeHeader = fixture("codex-rollout.jsonl")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const row = JSON.parse(line)
      if (row.type === "session_meta")
        row.payload.base_instructions = { text: "instruction ".repeat(2000) }
      return `${JSON.stringify(row)}\n`
    })
    .join("")
  await fs.writeFile(parent, largeHeader)
  await fs.writeFile(
    unrelated,
    fixture("codex-rollout.jsonl").replace("thread-parent", "unrelated") + " ".repeat(20_000),
  )
  const reads: { path: string; length?: number }[] = []
  fs.readRange = async (path: string, offset: number, length?: number) => {
    reads.push({ path, length })
    return Buffer.from(await fs.readFile(path))
      .subarray(offset, length === undefined ? undefined : offset + length)
      .toString("utf8")
  }
  expect((await taskCost(ctx, task)).total.all).toBe(2180)
  expect(
    reads
      .filter((read) => read.path === unrelated)
      .every((read) => read.length !== undefined && read.length <= 4096),
  ).toBe(true)
  expect(await fs.exists(offsetFile(ctx, unrelated))).toBe(false)
  expect(await fs.exists(offsetFile(ctx, parent))).toBe(true)
})

test("a forked Codex helper keeps its own identity when its history repeats the parent's header", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test", CODEX_THREAD_ID: "thread-parent" } })
  const task = {
    runtimeDir: `${ctx.home}/projects/p/tasks/t`,
    repoId: "p",
    slug: "t",
    stage: "plan",
  } as Task
  await noteCostSession(ctx, task)
  const [header = "", ...rest] = fixture("codex-rollout.jsonl").split("\n").filter(Boolean)
  const named = (id: string, source: unknown) => {
    const row = JSON.parse(header)
    return JSON.stringify({ ...row, payload: { ...row.payload, id, source } })
  }
  const parent = named("thread-parent", "exec")
  const spawn = { subagent: { thread_spawn: { parent_thread_id: "thread-parent" } } }
  const file = (id: string) => `/home/test/.codex/sessions/rollout-${id}.jsonl`
  await fs.writeFile(file("thread-parent"), `${[parent, ...rest].join("\n")}\n`)
  await fs.writeFile(file("fork"), `${[named("fork", spawn), parent, ...rest].join("\n")}\n`)
  // The repeated header can also arrive in a later read of the same file.
  await fs.writeFile(file("late"), `${named("late", spawn)}\n`)
  await taskCost(ctx, task)
  await fs.append(file("late"), `${[parent, ...rest].join("\n")}\n`)
  const cost = await taskCost(ctx, task)
  expect(cost.total.all).toBe(3 * 2180)
  expect(cost.helpers).toHaveLength(2)
})

test("an appended report cannot change an indexed helper's own identity", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test", CLAUDE_CODE_SESSION_ID: "s1" } })
  const task = {
    runtimeDir: `${ctx.home}/projects/p/tasks/t`,
    repoId: "p",
    slug: "t",
    stage: "plan",
  } as Task
  await noteCostSession(ctx, task)
  await fs.writeFile("/home/test/.claude/projects/-repo/s1.jsonl", fixture("claude/s1.jsonl"))
  const path = "/home/test/.claude/projects/-repo/s1/subagents/agent-one.jsonl"
  const call = (id: string) =>
    JSON.stringify({
      type: "assistant",
      timestamp: "2026-10-03T10:00:30Z",
      message: { id, model: "claude-sonnet-5-5", usage: { input_tokens: 1, output_tokens: 1 } },
    })
  await fs.writeFile(
    path,
    `${JSON.stringify({ type: "user", message: { content: "qualitylayer progress s7-own reading" } })}\n${call("own-one")}\n`,
  )
  await taskCost(ctx, task)
  await fs.append(
    path,
    `${JSON.stringify({ type: "user", message: { content: "A report quotes qualitylayer progress s8-other done" } })}\n${call("own-two")}\n`,
  )
  const cost = await taskCost(ctx, task)
  expect(cost.helpers).toHaveLength(1)
  expect(cost.helpers[0]).toMatchObject({ id: "s7-own", calls: 2 })
})

const ledgerRow = (call: string, task: string, revision: number, extra: Partial<LedgerCall> = {}) =>
  ({
    call,
    at: Date.parse("2026-10-03T10:00:00Z"),
    task,
    taskId: `p~${task}`,
    title: task,
    session: "s",
    agent: "claude-code",
    role: "session",
    label: null,
    model: "claude-opus-5-5",
    input: 1,
    output: 2,
    cacheRead: 0,
    cacheWrite: 0,
    cacheWrite5m: 0,
    cacheWrite1h: 0,
    usd: 0.5,
    helper: null,
    revision,
    ...extra,
  }) as LedgerCall

test("one task's ledger read parses only its rows and keeps the newest revision of each call", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
  const month = `${ctx.home}/cost/2026-10.ndjson`
  const lines = [
    ledgerRow("a", "/t/one", 1),
    ledgerRow("b", "/t/two", 2),
    ledgerRow("a", "/t/one", 3, { output: 9 }),
    // A call moved to another task later belongs to that task, as the whole read says.
    ledgerRow("c", "/t/one", 4),
    ledgerRow("c", "/t/two", 5),
    ...Array.from({ length: 500 }, (_, i) => ledgerRow(`other-${i}`, "/t/two", 6 + i)),
  ]
  await fs.writeFile(month, `${lines.map((row) => JSON.stringify(row)).join("\n")}\n`)
  const parse = JSON.parse
  let parsed = 0
  JSON.parse = ((text: string, reviver?: Parameters<typeof parse>[1]) => {
    if (typeof text === "string" && text.startsWith('{"call"')) parsed++
    return parse(text, reviver)
  }) as typeof JSON.parse
  let own: LedgerCall[]
  try {
    own = await readLedger(ctx, { task: "/t/one" })
  } finally {
    JSON.parse = parse
  }
  expect(own.map((row) => [row.call, row.output])).toEqual([["a", 9]])
  expect(parsed).toBeLessThan(10)
  const whole = (await readLedger(ctx)).filter((row) => row.task === "/t/one")
  expect(own).toEqual(whole)
  // Asked again with the ledger unchanged, the task's rows come without reading it again; an
  // append (here an unchanged row, which writes nothing, then a changed one) is seen at once.
  const reads: string[] = []
  const readFile = fs.readFile.bind(fs)
  fs.readFile = async (path: string) => {
    reads.push(path)
    return readFile(path)
  }
  expect(await readLedger(ctx, { task: "/t/one" })).toEqual(own)
  expect(reads.filter((path) => path === month)).toEqual([])
  expect(await upsertLedger(ctx, [{ ...(own[0] as LedgerCall), revision: undefined }])).toBe(0)
  expect(reads.filter((path) => path === month)).toEqual([])
  expect(await upsertLedger(ctx, [{ ...(own[0] as LedgerCall), output: 10 }])).toBe(1)
  expect((await readLedger(ctx, { task: "/t/one" }))[0]?.output).toBe(10)
})

test("a large month of distinct calls is appended to, not rewritten on every write", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
  const month = `${ctx.home}/cost/2026-10.ndjson`
  const label = "x".repeat(600)
  const distinct = Array.from({ length: 4000 }, (_, i) =>
    JSON.stringify(ledgerRow(`call-${i}`, "/t/one", i + 1, { label })),
  )
  await fs.writeFile(month, `${distinct.join("\n")}\n`)
  const writes: string[] = []
  const atomicWrite = fs.atomicWrite.bind(fs)
  fs.atomicWrite = async (path: string, content: string) => {
    writes.push(path)
    return atomicWrite(path, content)
  }
  expect(await upsertLedger(ctx, [ledgerRow("call-new", "/t/one", 0, { label })])).toBe(1)
  expect(writes.filter((path) => path === month)).toEqual([])
  expect((await fs.readFile(month)).startsWith(distinct.join("\n"))).toBe(true)
  // The same call written again unchanged is no new revision.
  expect(await upsertLedger(ctx, [ledgerRow("call-new", "/t/one", 0, { label })])).toBe(0)
  // Rewriting many calls supersedes a quarter of the file: then it is compacted.
  const changed = Array.from({ length: 1500 }, (_, i) =>
    ledgerRow(`call-${i}`, "/t/one", 0, { label, output: 7 }),
  )
  expect(await upsertLedger(ctx, changed)).toBe(1500)
  expect(writes.filter((path) => path === month)).toHaveLength(1)
  const rows = await readLedger(ctx)
  expect(rows).toHaveLength(4001)
  expect(rows.find((row) => row.call === "call-0")?.output).toBe(7)
  expect((await fs.readFile(month)).split("\n").filter(Boolean)).toHaveLength(4001)
})
