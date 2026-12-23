import { expect, test } from "bun:test"
import { moneyAmount } from "../../src/core/cost/display.ts"
import { grokPricing } from "../../src/core/cost/grok-pricing.ts"
import { taskCost } from "../../src/core/cost/index.ts"
import {
  archiveMonths,
  type LedgerCall,
  readLedger,
  readTaskLedger,
  upsertLedger,
} from "../../src/core/cost/ledger.ts"
import { priceOf, priceParts, type Tokens, zeroTokens } from "../../src/core/cost/prices.ts"
import { headlessCalls } from "../../src/core/cost/review-headless.ts"
import type { Call } from "../../src/core/cost/transcripts.ts"
import { pack, STRIDE, usageOf } from "../../src/core/cost/usage-count.ts"
import { grokUsageParser } from "../../src/core/cost/usage-native.ts"
import { SOURCES } from "../../src/core/cost/usage-sources.ts"
import { loadStored, saveStored } from "../../src/core/cost/usage-store.ts"
import type { Task } from "../../src/core/task/store.ts"
import { memCtx } from "../helpers/memCtx.ts"

const MODEL = "grok-4.7"
const AT = Date.parse("2026-11-07T01:04:48.332Z")
function required<T>(value: T | null | undefined): T {
  if (value === undefined || value === null) throw new Error("Expected regression fixture value")
  return value
}
const observed: Tokens = {
  ...zeroTokens(),
  input: 68_408,
  output: 18_619,
  cacheRead: 540_288,
}

// Only counters from the retained native usage rows: no prompts, identities or signatures.
const requestCounters = [
  [5023, 119, 8576],
  [5955, 1224, 13568],
  [4026, 250, 19456],
  [2809, 537, 23552],
  [183, 326, 26880],
  [606, 2678, 27392],
  [507, 1371, 30464],
  [229, 1106, 32256],
  [156, 95, 33536],
  [180, 1868, 33664],
  [240, 1212, 35584],
  [294, 1525, 36864],
  [37717, 119, 1152],
  [729, 261, 38912],
  [1310, 1241, 39680],
  [1952, 1424, 41984],
  [4501, 1693, 45312],
  [1991, 1570, 51456],
] as const
const requests = requestCounters.map(([input, output, cacheRead]) => ({
  ...zeroTokens(),
  input,
  output,
  cacheRead,
}))

test("legacy unknown model identity retains only an explicit native Grok usage value", () => {
  const pricing = grokPricing("unknown", observed, {
    modelCalls: 18,
    nativeUsd: 0.518674,
    requests,
  })
  expect(pricing.grokAggregate).toEqual({ source: "native", usd: 0.518674 })
  expect(priceOf("unknown", observed, pricing)).toBeCloseTo(0.518674, 9)
  expect(priceOf("unknown", observed, { grokAggregate: { source: "requests", usd: 1 } })).toBeNull()
  expect(priceOf("gpt-6.1-terra", observed, pricing)).toBeNull()
  const single = grokPricing("unknown", observed, { modelCalls: 1, nativeUsd: 0.3 })
  expect(single.grokAggregate).toEqual({ source: "native", usd: 0.3 })
  expect(priceOf("unknown", observed, single)).toBeCloseTo(0.3, 9)
  expect(
    grokPricing(MODEL, zeroTokens(), { modelCalls: 1, complete: false, nativeUsd: 0.2 })
      .grokAggregate,
  ).toEqual({ source: "native", usd: 0.2 })
})

function turn(tokens: Tokens, modelCalls?: number, usd?: number, id = "native-prompt") {
  return JSON.stringify({
    method: "_x.ai/session/update",
    params: {
      update: {
        sessionUpdate: "turn_completed",
        prompt_id: id,
        usage: {
          modelUsage: {
            [MODEL]: {
              inputTokens: tokens.input + tokens.cacheRead + tokens.cacheWrite5m,
              outputTokens: tokens.output,
              cachedReadTokens: tokens.cacheRead,
              cacheCreationTokens: tokens.cacheWrite5m,
              ...(modelCalls !== undefined ? { modelCalls } : {}),
              ...(usd !== undefined ? { costUsdTicks: usd * 10_000_000_000 } : {}),
            },
          },
        },
      },
      _meta: { agentTimestampMs: AT, eventId: `${id}-event`, totalTokens: 1471 },
    },
  })
}

function parse(text: string): Call[] {
  const parser = grokUsageParser()
  parser.chunk(text)
  return parser.finish()
}

function counted(calls: Call[]) {
  const source = required(SOURCES.find((source) => source.agent === "grok"))
  const file = { path: "/owned/grok/updates.jsonl", size: 100, mtimeMs: AT }
  return required(
    usageOf(
      new Map([[file.path, pack(source, file, calls)]]),
      [{ source, file }],
      { period: 7, now: AT },
      { pending: 0, skipped: 0, capped: 0 },
    ).agents.find((agent) => agent.agent === "grok"),
  )
}

function stream(items: readonly Tokens[], total: Tokens, nativeUsd?: number) {
  return [
    ...items.map((tokens) => ({
      type: "usage",
      usage: {
        input_tokens: tokens.input,
        output_tokens: tokens.output,
        cache_read_input_tokens: tokens.cacheRead,
        cache_creation_input_tokens: tokens.cacheWrite5m,
      },
    })),
    {
      type: "end",
      modelUsage: {
        [MODEL]: {
          inputTokens: total.input,
          outputTokens: total.output,
          cacheReadInputTokens: total.cacheRead,
          cacheCreationInputTokens: total.cacheWrite5m,
          modelCalls: items.length,
          ...(nativeUsd !== undefined ? { costUSD: nativeUsd } : {}),
        },
      },
    },
  ]
    .map((row) => JSON.stringify(row))
    .join("\n")
}

test("the observed eighteen-request aggregate keeps its native usage value without a false long context", () => {
  const calls = parse(turn(observed, 18, 0.518674))
  expect(calls).toHaveLength(1)
  expect(calls[0]?.tokens).toEqual(observed)
  expect(calls[0]?.pricing?.grokAggregate).toEqual({ source: "native", usd: 0.518674 })
  expect(calls[0]?.billing).toBe("unknown")
  const row = counted(calls)
  expect(row.calls).toBe(1)
  expect(row.tokens).toEqual(observed)
  expect(row.costUsd).toBeCloseTo(0.518674, 10)
  expect(row.accounting?.nativeUsd).toBeCloseTo(0.518674, 10)
  expect(moneyAmount(row, row.billing, "value")).toMatchObject({ partial: false, reported: false })
  expect(moneyAmount(row, row.billing, "spend")).toMatchObject({ usd: null, partial: true })
  expect(priceParts(MODEL, observed, calls[0]?.pricing)).toBeNull()
})

test("actual request contexts retain mixed short and long pricing rather than using the sum as a prompt", () => {
  const short = { ...zeroTokens(), input: 150_000, cacheRead: 20_000, output: 1000 }
  const long = { ...zeroTokens(), input: 210_000, cacheRead: 10_000, output: 2000 }
  const calls = parse([turn(short, 1, 9, "short"), turn(long, 1, 9, "long")].join("\n"))
  expect(calls.map((call) => call.pricing?.promptTokens)).toEqual([170_000, 220_000])
  expect(calls.every((call) => call.pricing?.grokAggregate === undefined)).toBe(true)
  expect(counted(calls).costUsd).toBeCloseTo(1.19, 10)
  expect(priceOf(MODEL, long, calls[1]?.pricing)).toBeCloseTo(0.874, 10)
})

test("headless genuine request rows are valued before aggregation with computed provenance", () => {
  const text = stream(requests, observed, 9)
  const calls = headlessCalls("grok", MODEL, text, AT)
  expect(calls).toHaveLength(1)
  expect(calls[0]?.tokens).toEqual(observed)
  expect(calls[0]?.pricing?.grokAggregate?.source).toBe("requests")
  expect(priceOf(MODEL, observed, calls[0]?.pricing)).toBeCloseTo(0.518674, 10)
  expect(calls[0]?.reportedUsd).toBe(9)
  const replayed = headlessCalls("grok", MODEL, `${text}\n${text}`, AT)
  expect(replayed).toEqual(calls)
  const end = text.split("\n").at(-1)
  expect(headlessCalls("grok", MODEL, `${text}\n${end}`, AT)).toEqual(calls)
})

test("headless mixed contexts are priced individually and incomplete context uses only the native fallback", () => {
  const short = { ...zeroTokens(), input: 150_000, cacheRead: 20_000, output: 1000 }
  const long = { ...zeroTokens(), input: 210_000, cacheRead: 10_000, output: 2000 }
  const total = { ...zeroTokens(), input: 360_000, cacheRead: 30_000, output: 3000 }
  const text = stream([short, long], total, 9)
  const call = required(headlessCalls("grok", MODEL, text, AT)[0])
  expect(priceOf(MODEL, total, call.pricing)).toBeCloseTo(1.19, 10)
  const partial = required(
    headlessCalls("grok", MODEL, text.split("\n").slice(1).join("\n"), AT)[0],
  )
  expect(partial.pricing?.grokAggregate).toEqual({ source: "native", usd: 9 })
})

test("legacy aggregates without context/value stay unpriced, including small totals", () => {
  for (const tokens of [observed, { ...zeroTokens(), input: 50, output: 2 }]) {
    const call = required(parse(turn(tokens))[0])
    expect(call.pricing?.grokAggregate).toEqual({ source: "unknown" })
    expect(priceOf(MODEL, tokens, call.pricing)).toBeNull()
    const row = counted([call])
    expect(row.tokens).toEqual(tokens)
    expect(row.unpricedTokens).toBe(tokens.input + tokens.output + tokens.cacheRead)
    expect(moneyAmount(row, row.billing, "value")).toMatchObject({ usd: null, partial: true })
  }
  const valuedLegacy = required(parse(turn(observed, undefined, 0.518674))[0])
  expect(priceOf(MODEL, observed, valuedLegacy.pricing)).toBeCloseTo(0.518674, 10)
})

test("replayed durable totals retain the same aggregate identity and tokens exactly once", () => {
  const text = turn(observed, 18, 0.518674)
  const parser = grokUsageParser()
  parser.chunk(`${text}\n${text}\n`)
  parser.chunk(text)
  expect(parser.finish()).toHaveLength(1)
  expect(parser.finish()[0]?.id).toBe("native-prompt:grok-4.7")
  expect(counted(parser.finish()).tokens).toEqual(observed)
})

test("native aggregate fallback validates its source/value and never applies to another vendor", () => {
  for (const grokAggregate of [
    { source: "native" as const, usd: -1 },
    { source: "native" as const, usd: Number.NaN },
    { source: "unknown" as const, usd: 1 },
  ])
    expect(priceOf(MODEL, observed, { grokAggregate })).toBeNull()
  expect(
    priceOf("gpt-6.1-terra", observed, {
      grokAggregate: { source: "native", usd: 1 },
    }),
  ).toBeNull()
})

test("only old Grok usage caches are invalidated by the pricing revision", async () => {
  const { ctx } = memCtx()
  const file = { path: "/grok/updates.jsonl", size: 100, mtimeMs: AT }
  const indexed = { size: 100, mtimeMs: AT, models: [MODEL], calls: [], stride: STRIDE }
  expect(await saveStored(ctx, file, indexed)).toBe(true)
  expect(await loadStored(ctx, file, "claude-code")).toEqual(indexed)
  expect(await loadStored(ctx, file, "codex")).toBeNull() // read again since forked helpers changed
  expect(await loadStored(ctx, file, "grok")).toBeNull()
  expect(await saveStored(ctx, file, indexed, undefined, "grok")).toBe(true)
  expect(await loadStored(ctx, file, "grok")).toEqual(indexed)
})

test("legacy ledger rows retain genuine native provenance, invalidate guessed totals and archive honestly", async () => {
  const { ctx } = memCtx({ env: { HOME: "/home/test" }, clockStart: AT })
  await ctx.fs.mkdir(ctx.home)
  const task = {
    runtimeDir: `${ctx.home}/task`,
    repoId: "p",
    repoRoot: "/repo",
    slug: "grok",
    stage: "plan",
  } as Task
  const base: LedgerCall = {
    call: "grok:session:unknown",
    at: AT,
    task: task.runtimeDir,
    taskId: "p~grok",
    title: "Grok",
    session: "session",
    agent: "grok",
    role: "session",
    label: null,
    model: MODEL,
    ...observed,
    cacheWrite: 0,
    usd: 1.037348,
    helper: null,
  }
  const native = { ...base, call: "grok:session:native", reportedUsd: 0.518674 }
  const zeroNative: LedgerCall & { reportedUsd: number } = {
    ...base,
    ...zeroTokens(),
    cacheWrite: 0,
    call: "grok:session:missing-counters",
    usd: 0.2,
    reportedUsd: 0.2,
    pricing: { grokAggregate: { source: "native", usd: 0.2 } },
  }
  await upsertLedger(ctx, [base, native, zeroNative])
  const rows = await readLedger(ctx)
  expect(rows.find((row) => row.call === base.call)).toMatchObject({
    usd: null,
    pricing: { grokAggregate: { source: "unknown" } },
  })
  expect(rows.find((row) => row.call === native.call)).toMatchObject({
    usd: 0.518674,
    pricing: { grokAggregate: { source: "native", usd: 0.518674 } },
  })
  expect(rows.find((row) => row.call === zeroNative.call)?.usd).toBeCloseTo(0.2, 10)
  const first = await taskCost(ctx, task)
  expect(first.total.usd).toBeCloseTo(0.718674, 10)
  expect(first.total.all).toBe(2 * 627_315)
  expect(first.total.estimateUsd).toBeUndefined()
  expect(first.total.unpriced).toEqual([{ model: MODEL, tokens: 627_315 }])
  await archiveMonths(ctx, ["2026-11"])
  const archived = required((await readTaskLedger(ctx, task.runtimeDir)).archived)
  expect(archived.usd).toBeCloseTo(0.718674, 10)
  expect(archived.estimateUsd).toBeUndefined()
  expect(archived.unpriced).toEqual([{ model: MODEL, tokens: 627_315 }])
})
