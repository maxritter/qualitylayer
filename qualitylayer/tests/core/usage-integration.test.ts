import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { dailyMoney, readingOptions, selectedReadings } from "../../src/core/cost/display.ts"
import { priceOf, zeroTokens } from "../../src/core/cost/prices.ts"
import { UsageIndex } from "../../src/core/cost/usage.ts"
import { importCursorExport } from "../../src/core/cost/usage-cursor.ts"
import { usageSnapshot } from "../../src/core/cost/usage-snapshot.ts"
import { DEFAULT_USAGE_DISPLAY } from "../../src/core/usage-display.ts"
import { limitFaces } from "../../src/ui/sidebar/limits-face.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { present } from "../helpers/present.ts"

const now = Date.parse("2026-10-21T13:00:00Z")
const header =
  "Date,Model,Input (w/o Cache Write),Input (w/ Cache Write),Cache Read,Output Tokens,Cost,Request ID"
const csv = (amount: string) =>
  `${header}\n2026-10-21T08:00:00Z,gpt-6.1-sol,100,0,50,20,${amount},request-one\n`
function machine() {
  const mem = memCtx({ env: { HOME: "/home/u" }, clockStart: now })
  mem.ctx.home = "/home/u/.qualitylayer"
  return mem
}

describe("native records and provider export accounting", () => {
  test("Grok's published rates reproduce its native USD fixture and preserve long-context boundaries", () => {
    const tokens = { ...zeroTokens(), input: 16836, cacheRead: 5504, output: 29 }
    expect(priceOf("grok-4.7", tokens)).toBeCloseTo(0.036598, 9)
    expect(priceOf("grok-4.7", { ...zeroTokens(), input: 200000 })).toBeCloseTo(0.8, 9)
    expect(priceOf("grok-4.7", { ...zeroTokens(), input: 199999 })).toBeCloseTo(0.399998, 9)
    expect(
      priceOf("openai-codex/gpt-6.1-sol", { ...zeroTokens(), input: 1000000 }, { promptTokens: 0 }),
    ).toBe(2)
    expect(priceOf("claude-haiku-5.5", { ...zeroTokens(), input: 100000 })).toBe(0.01)
    expect(
      priceOf(
        "gemini-3.8-flash-high",
        { ...zeroTokens(), input: 1000000 },
        { at: Date.UTC(2026, 11, 31) },
      ),
    ).toBe(0.75)
    expect(
      priceOf(
        "gemini-3.8-flash-high",
        { ...zeroTokens(), input: 1000000 },
        { at: Date.UTC(2027, 0, 1) },
      ),
    ).toBe(1.5)
  })
  test("provider reimport replaces a covered range without duplicate calls or stale cached money", async () => {
    const mem = machine()
    await mem.ctx.fs.writeFile("/export.csv", csv("$0.12"))
    await importCursorExport(mem.ctx, "/export.csv", now - 86400000, now)
    const index = new UsageIndex()
    const first = await index.read(mem.ctx, 7)
    const cursor = present(
      first.agents.find((agent) => agent.agent === "cursor"),
      'first.agents.find((agent) => agent.agent === "cursor")',
    )
    expect(cursor.state).toBe("counted")
    expect(cursor.accounting?.spendUsd).toBe(0.12)
    expect(cursor.partial).toContain("snapshot")
    await mem.ctx.fs.writeFile("/export.csv", csv("$0.24"))
    await importCursorExport(mem.ctx, "/export.csv", now - 86400000, now)
    const second = await index.read(mem.ctx, 7)
    const updated = present(
      second.agents.find((agent) => agent.agent === "cursor"),
      'second.agents.find((agent) => agent.agent === "cursor")',
    )
    expect(updated.calls).toBe(1)
    expect(updated.accounting?.spendUsd).toBe(0.24)
    expect(dailyMoney(second, "spend", now).usd).toBeCloseTo(0.24)
  })
  test("damaged existing imports are retained on failure", async () => {
    const mem = machine()
    await mem.ctx.fs.writeFile("/export.csv", csv("Included"))
    await importCursorExport(mem.ctx, "/export.csv", now - 86400000, now)
    const destination = present(
      [...mem.fs.files.keys()].find((path) => path.endsWith("-cursor.jsonl")),
      "the Cursor file",
    )
    await mem.ctx.fs.writeFile(destination, "broken export")
    await expect(importCursorExport(mem.ctx, "/export.csv", now - 86400000, now)).rejects.toThrow()
    expect(await mem.ctx.fs.readFile(destination)).toBe("broken export")
  })
  test("concurrent imports retain both nonoverlapping ranges", async () => {
    const mem = machine()
    await mem.ctx.fs.writeFile("/one.csv", csv("$0.12"))
    await mem.ctx.fs.writeFile(
      "/two.csv",
      csv("$0.24").replace("2026-10-21", "2026-10-20").replace("request-one", "request-two"),
    )
    await Promise.all([
      importCursorExport(mem.ctx, "/one.csv", now - 86400000, now),
      importCursorExport(mem.ctx, "/two.csv", now - 2 * 86400000, now - 86400000),
    ])
    const cursor = present(
      (await new UsageIndex().read(mem.ctx, 7)).agents.find((agent) => agent.agent === "cursor"),
      "the agent in the usage report",
    )
    expect(cursor.calls).toBe(2)
    expect(cursor.accounting?.spendUsd).toBeCloseTo(0.36)
  })
  test("a Grok backup is not a second session and Antigravity unknown rates remain partial", async () => {
    const mem = machine()
    const grok = readFileSync(
      new URL("../fixtures/agents/grok/updates.jsonl", import.meta.url),
      "utf8",
    )
    await mem.ctx.fs.writeFile("/home/u/.grok/sessions/project/session/updates.jsonl", grok)
    await mem.ctx.fs.writeFile("/home/u/.grok/sessions/project/session/backup.jsonl", grok)
    await mem.ctx.fs.writeFile(
      "/home/u/.gemini/antigravity-cli/brain/session/.system_generated/logs/transcript_full.jsonl",
      readFileSync(
        new URL("../fixtures/agents/antigravity/transcript.jsonl", import.meta.url),
        "utf8",
      ),
    )
    const usage = await new UsageIndex().read(mem.ctx, 7)
    const row = present(
      usage.agents.find((agent) => agent.agent === "grok"),
      'usage.agents.find((agent) => agent.agent === "grok")',
    )
    expect(row.accounting?.nativeUsd).toBeGreaterThan(0)
    expect(row.calls).toBe(2)
    expect(row.accounting?.nativeUsd).toBeCloseTo(0.060546, 9)
    expect(
      usage.agents.find((agent) => agent.agent === "antigravity")?.unpricedTokens,
    ).toBeGreaterThan(0)
    expect(dailyMoney(usage, "value", now).partial).toBe(true)
    expect(dailyMoney(usage, "value", now + 86400000).usd).toBeNull()
  })
  test("auto selection pins a real named window and a reset is unknown rather than zero", () => {
    const limits = [
      {
        agent: "claude-code" as const,
        name: "Claude Code",
        state: "reported" as const,
        cause: null,
        source: "usage-command" as const,
        at: now,
        plan: null,
        reason: null,
        windows: [
          {
            label: "This week",
            minutes: 10080,
            usedPercent: 7,
            resetsAt: now + 1000,
            pacePercent: null,
            reached: false,
          },
        ],
      },
    ]
    const options = readingOptions(limits, null)
    expect(selectedReadings(DEFAULT_USAGE_DISPLAY, options)[0]?.label).toBe("This week (%)")
    const reset = usageSnapshot(DEFAULT_USAGE_DISPLAY, limits, null, now + 2000)
    expect(
      usageSnapshot({ ...DEFAULT_USAGE_DISPLAY, percent: "remaining" }, limits, null, now).items[0]
        ?.text,
    ).toBe("93 %")
    expect(reset.items[0]?.text).toBe("?")
    expect(reset.items[0]?.description).toContain("This week")
    expect(limitFaces(limits, now + 2000)).toEqual([])
  })
})
