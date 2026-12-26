import { Database } from "bun:sqlite"
import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { NATIVE_AGENTS } from "../../src/core/agents/ids.ts"
import { type Usage, UsageIndex } from "../../src/core/cost/usage.ts"
import { importCursorExport } from "../../src/core/cost/usage-cursor.ts"
import { opencodeCalls, opencodeCandidates } from "../../src/core/cost/usage-opencode.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { present } from "../helpers/present.ts"

// Not under /home: macOS mounts it through autofs, and every real-disk realpath of a made-up path
// there waits about 10 ms for the automounter.
const HOME = "/fake-home/u"
const NOW = Date.parse("2026-10-21T12:00:00Z")
const DAY = 24 * 60 * 60_000
const FIXTURES = join(import.meta.dir, "..", "fixtures", "agents")

function machine(env: Record<string, string> = {}) {
  const mem = memCtx({ env: { HOME, ...env }, clockStart: NOW })
  mem.ctx.home = `${HOME}/.qualitylayer`
  const reads: string[] = []
  const readFile = mem.ctx.fs.readFile
  mem.ctx.fs.readFile = async (path) => {
    // What a restarted server finds in the home's index is not a transcript read.
    if (!path.includes("/.qualitylayer/usage/") && !path.endsWith("/auth.json")) reads.push(path)
    return readFile(path)
  }
  return { ...mem, reads }
}
type Machine = ReturnType<typeof machine>

const iso = (daysAgo: number, extra = 0) => new Date(NOW - daysAgo * DAY + extra).toISOString()

/** One line of a Claude Code transcript: an assistant message with its usage. */
const claudeRow = (
  id: string,
  model: string,
  at: string,
  usage: { input?: number; output?: number; read?: number; write?: number },
) =>
  JSON.stringify({
    type: "assistant",
    timestamp: at,
    message: {
      id,
      model,
      role: "assistant",
      content: [],
      usage: {
        input_tokens: usage.input ?? 0,
        output_tokens: usage.output ?? 0,
        cache_read_input_tokens: usage.read ?? 0,
        cache_creation_input_tokens: usage.write ?? 0,
        cache_creation: {
          ephemeral_5m_input_tokens: usage.write ?? 0,
          ephemeral_1h_input_tokens: 0,
        },
      },
    },
  })

async function file(mem: Machine, path: string, rows: string[], ageDays = 0) {
  await mem.ctx.fs.writeFile(path, `${rows.join("\n")}\n`)
  mem.fs.mtimes.set(path, NOW - ageDays * DAY)
}

const claude = (name: string) => `${HOME}/.claude/projects/-work-app/${name}.jsonl`
const codexFile = (day: string, name: string) =>
  `${HOME}/.codex/sessions/2026/10/${day}/rollout-2026-10-${day}T09-00-00-${name}.jsonl`

const row = (usage: Usage, agent: string) => usage.agents.find((a) => a.agent === agent)

describe("usage by agent and model", () => {
  test("counts a Claude transcript's tokens and prices them at list price", async () => {
    const mem = machine()
    await file(mem, claude("s1"), [
      claudeRow("m1", "claude-sonnet-5-5", iso(1), { input: 1_000_000, output: 100_000 }),
      claudeRow("m2", "claude-opus-5-5", iso(2), { input: 500_000, read: 2_000_000 }),
    ])
    const usage = await new UsageIndex().read(mem.ctx, 7)
    const claudeUsage = row(usage, "claude-code")
    expect(claudeUsage?.state).toBe("counted")
    expect(claudeUsage?.calls).toBe(2)
    const sonnet = claudeUsage?.models.find((m) => m.model === "claude-sonnet-5-5")
    expect(sonnet?.tokens.input).toBe(1_000_000)
    // $2 per million input and $10 per million output.
    expect(sonnet?.costUsd).toBeCloseTo(2 + 1, 6)
    expect(sonnet?.priced).toBe(true)
    // $4 per million input, $0.20 per million cache read.
    expect(claudeUsage?.models.find((m) => m.model === "claude-opus-5-5")?.costUsd).toBeCloseTo(
      2 + 0.4,
      6,
    )
    expect(usage.totals.calls).toBe(2)
    expect(usage.totals.costUsd).toBeCloseTo(3 + 2.4, 6)
    expect(usage.complete).toBe(true)
    expect(usage.note).toBe("usage value from agent records and model prices")
  })

  test("a message repeated by lines or by a resumed session's file counts once", async () => {
    const mem = machine()
    const first = claudeRow("m1", "claude-sonnet-5-5", iso(1), { input: 1000, output: 10 })
    const later = claudeRow("m1", "claude-sonnet-5-5", iso(1), { input: 1000, output: 40 })
    await file(mem, claude("s1"), [first, later])
    await file(mem, claude("s1-resumed"), [
      later,
      claudeRow("m2", "claude-sonnet-5-5", iso(0), { output: 5 }),
    ])
    const usage = await new UsageIndex().read(mem.ctx, 7)
    const sonnet = row(usage, "claude-code")?.models[0]
    expect(sonnet?.calls).toBe(2)
    expect(sonnet?.tokens.input).toBe(1000)
    expect(sonnet?.tokens.output).toBe(45)
  })

  test("a subagent's transcript beside its session is counted", async () => {
    const mem = machine()
    await file(mem, claude("s1"), [claudeRow("m1", "claude-sonnet-5-5", iso(1), { output: 7 })])
    await file(mem, `${HOME}/.claude/projects/-work-app/s1/subagents/agent-a.jsonl`, [
      claudeRow("sub1", "claude-haiku-5-5", iso(1), { output: 11 }),
    ])
    const usage = await new UsageIndex().read(mem.ctx, 7)
    expect(
      row(usage, "claude-code")
        ?.models.map((m) => m.model)
        .sort(),
    ).toEqual(["claude-haiku-5-5", "claude-sonnet-5-5"])
  })

  test("Codex's cumulative totals become the calls between them, by the model in force", async () => {
    const mem = machine()
    const total = (input: number, output: number) => ({
      input_tokens: input,
      cached_input_tokens: 0,
      output_tokens: output,
    })
    const rows = [
      JSON.stringify({ type: "turn_context", payload: { model: "gpt-6.1-sol" } }),
      ...[total(1000, 100), total(3000, 300)].map((u, n) =>
        JSON.stringify({
          timestamp: iso(1, n * 1000),
          type: "event_msg",
          payload: { type: "token_count", info: { total_token_usage: u } },
        }),
      ),
    ]
    await file(mem, codexFile("20", "a"), rows)
    const usage = await new UsageIndex().read(mem.ctx, 7)
    const codex = row(usage, "codex")
    expect(codex?.calls).toBe(2)
    expect(codex?.models[0]).toMatchObject({ model: "gpt-6.1-sol", priced: true })
    expect(codex?.tokens.input).toBe(3000)
    expect(codex?.tokens.output).toBe(300)
  })

  test("Copilot's usage records are the calls, with cached tokens taken out of the input", async () => {
    const mem = machine()
    const record = (model: string, at: string, usage: object) =>
      JSON.stringify({
        type: "session.usage_record",
        timestamp: at,
        data: { usage: { model, ...usage } },
      })
    await file(mem, `${HOME}/.copilot/session-state/s1/events.jsonl`, [
      JSON.stringify({ type: "user.message", timestamp: iso(1), data: { content: "hi" } }),
      record("claude-sonnet-5.5", iso(1), {
        inputTokens: 1000,
        outputTokens: 50,
        cacheReadTokens: 600,
        cacheWriteTokens: 300,
      }),
      record("claude-sonnet-5.5", iso(1, 1000), { inputTokens: 200, outputTokens: 10 }),
      record("mai-code-1.1-flash", iso(0), { inputTokens: 40, outputTokens: 4 }),
      "not json {",
    ])
    const usage = await new UsageIndex().read(mem.ctx, 7)
    const copilot = row(usage, "copilot")
    expect(copilot?.state).toBe("counted")
    expect(copilot?.calls).toBe(3)
    expect(copilot?.models.find((m) => m.model === "claude-sonnet-5.5")?.tokens).toMatchObject({
      input: 100 + 200,
      output: 60,
      cacheRead: 600,
      cacheWrite5m: 300,
    })
    expect(copilot?.billing).toBe("plan")
    const cached = [...mem.fs.files.keys()].filter((path) => path.includes("/.qualitylayer/usage/"))
    expect(cached).toHaveLength(1)
    for (const path of cached) {
      const previous = JSON.parse(await mem.ctx.fs.readFile(path))
      previous.schema = 3
      await mem.ctx.fs.writeFile(path, JSON.stringify(previous))
    }
    const restarted = await new UsageIndex().read(mem.ctx, 7)
    expect(row(restarted, "copilot")?.calls).toBe(3)
    expect(mem.reads.filter((path) => path.endsWith("/events.jsonl"))).toHaveLength(2)
  })

  test("a model with no price is counted and listed, and adds nothing to the cost", async () => {
    const mem = machine()
    await file(mem, claude("s1"), [
      claudeRow("m1", "claude-sonnet-5-5", iso(1), { input: 1_000_000 }),
      claudeRow("m2", "mystery-model-9", iso(1), { input: 400, output: 100 }),
    ])
    const usage = await new UsageIndex().read(mem.ctx, 7)
    expect(
      row(usage, "claude-code")?.models.find((m) => m.model === "mystery-model-9"),
    ).toMatchObject({
      priced: false,
      costUsd: 0,
      calls: 1,
    })
    expect(usage.unpriced).toEqual([
      { agent: "claude-code", model: "mystery-model-9", tokens: 500 },
    ])
    expect(usage.totals.costUsd).toBeCloseTo(2, 6)
    expect(usage.totals.tokens.input).toBe(1_000_400)
  })

  test("an agent whose usage is not read says so", async () => {
    const usage = await new UsageIndex().read(machine().ctx, 30)
    expect(usage.agents.map((a) => a.agent)).toHaveLength(NATIVE_AGENTS.length)
    expect(row(usage, "cursor")).toMatchObject({
      state: "unavailable",
      reason: "Provider usage export required",
      calls: 0,
    })
  })
})

describe("the range and what is read", () => {
  test("a file untouched since before the range is never opened, and old calls in a new file are left out", async () => {
    const mem = machine()
    await file(
      mem,
      claude("old"),
      [claudeRow("o1", "claude-sonnet-5-5", iso(20), { output: 1 })],
      20,
    )
    await file(mem, claude("new"), [
      claudeRow("n1", "claude-sonnet-5-5", iso(1), { output: 2 }),
      claudeRow("n0", "claude-sonnet-5-5", iso(12), { output: 4 }),
    ])
    const week = await new UsageIndex().read(mem.ctx, 7)
    expect(row(week, "claude-code")?.tokens.output).toBe(2)
    expect(mem.reads).toEqual([claude("new")])
    const month = await new UsageIndex().read(mem.ctx, 30)
    expect(row(month, "claude-code")?.tokens.output).toBe(7)
  })

  test("an unchanged file is not read again, a changed one is", async () => {
    const mem = machine()
    await file(mem, claude("s1"), [claudeRow("m1", "claude-sonnet-5-5", iso(1), { output: 3 })])
    const index = new UsageIndex()
    await index.read(mem.ctx, 7)
    await index.read(mem.ctx, 30)
    expect(mem.reads).toHaveLength(1)
    await file(mem, claude("s1"), [
      claudeRow("m1", "claude-sonnet-5-5", iso(1), { output: 3 }),
      claudeRow("m2", "claude-sonnet-5-5", iso(0), { output: 4 }),
    ])
    const usage = await index.read(mem.ctx, 7)
    expect(mem.reads).toHaveLength(2)
    expect(row(usage, "claude-code")?.tokens.output).toBe(7)
  })

  test.each(["read error", "premature EOF"])(
    "%s leaves the last successful index intact and retries the changed file",
    async (failure) => {
      const mem = machine()
      const path = claude("retained")
      await file(mem, path, [claudeRow("m1", "claude-sonnet-5-5", iso(1), { output: 3 })])
      const index = new UsageIndex()
      const before = await index.read(mem.ctx, 7)
      const stored = present(
        [...mem.fs.files.keys()].find((name) => name.includes("/.qualitylayer/usage/")),
        "the recorded file under .qualitylayer",
      )
      const originalStored = mem.fs.files.get(stored)
      await file(mem, path, [
        claudeRow("m1", "claude-sonnet-5-5", iso(1), { output: 3 }),
        claudeRow("m2", "claude-sonnet-5-5", iso(0), { output: 4 }),
      ])
      const read =
        mem.ctx.fs.readByteRange ??
        (async (name: string, start: number, length: number) =>
          Buffer.from(await mem.ctx.fs.readFile(name)).subarray(start, start + length))
      mem.ctx.fs.readByteRange = async (name, start, length) => {
        if (name !== path) return read(name, start, length)
        if (failure === "read error") throw new Error("Source temporarily unavailable")
        return Buffer.alloc(0)
      }
      const failed = await index.read(mem.ctx, 7)
      expect(row(failed, "claude-code")?.tokens.output).toBe(3)
      expect(row(failed, "claude-code")?.partial).toContain("could not be read")
      expect(failed).toMatchObject({ complete: true, pendingFiles: 0 })
      expect(index.size).toBe(1)
      expect(mem.fs.files.get(stored)).toBe(originalStored)
      expect(row(before, "claude-code")?.tokens.output).toBe(3)
      mem.ctx.fs.readByteRange = read
      const recovered = await index.read(mem.ctx, 7)
      expect(row(recovered, "claude-code")?.tokens.output).toBe(7)
      expect(index.size).toBe(2)
    },
  )

  test("discovery failure preserves history, while successful emptiness and deletion clear it", async () => {
    const mem = machine()
    const path = claude("discovery")
    await file(mem, path, [claudeRow("m1", "claude-sonnet-5-5", iso(1), { output: 3 })])
    const index = new UsageIndex()
    await index.read(mem.ctx, 7)
    const entries = mem.ctx.fs.entries
    mem.ctx.fs.entries = async (dir) => {
      if (dir === `${HOME}/.claude/projects`)
        throw Object.assign(new Error("Permission denied"), { code: "EACCES" })
      return entries(dir)
    }
    const failed = await index.read(mem.ctx, 7)
    expect(row(failed, "claude-code")?.calls).toBe(1)
    expect(row(failed, "claude-code")?.partial).toContain("could not be read")
    expect(index.size).toBe(1)
    mem.ctx.fs.entries = entries
    expect(row(await index.read(mem.ctx, 7), "claude-code")?.calls).toBe(1)
    await file(mem, path, [])
    mem.fs.files.set(path, "")
    expect(row(await index.read(mem.ctx, 7), "claude-code")?.calls).toBe(0)
    await file(mem, path, [claudeRow("m1", "claude-sonnet-5-5", iso(1), { output: 3 })])
    expect(row(await index.read(mem.ctx, 7), "claude-code")?.calls).toBe(1)
    await mem.ctx.fs.remove(path)
    expect(row(await index.read(mem.ctx, 7), "claude-code")?.calls).toBe(0)
    expect(index.size).toBe(0)
  })

  test.each(["deleted", "directory"])(
    "a listed file replaced by %s clears when the next listing confirms it is gone",
    async (replacement) => {
      const mem = machine()
      const path = claude("metadata-race")
      await file(mem, path, [claudeRow("m1", "claude-sonnet-5-5", iso(1), { output: 3 })])
      const index = new UsageIndex()
      await index.read(mem.ctx, 7)
      const stat = mem.ctx.fs.stat
      mem.ctx.fs.stat = async (name) => {
        if (name !== path) return stat?.(name) ?? null
        await mem.ctx.fs.remove(path)
        if (replacement === "directory") await mem.ctx.fs.mkdir(path)
        return null
      }
      const ambiguous = await index.read(mem.ctx, 7)
      expect(row(ambiguous, "claude-code")?.calls).toBe(1)
      expect(row(ambiguous, "claude-code")?.partial).toContain("could not be read")
      mem.ctx.fs.stat = stat
      const removed = await index.read(mem.ctx, 7)
      expect(row(removed, "claude-code")?.calls).toBe(0)
      expect(row(removed, "claude-code")?.partial).toBeUndefined()
      expect(index.size).toBe(0)
    },
  )

  test.each(["read", "discovery", "metadata"])(
    "one provider's %s failure retains its history while another provider advances",
    async (failure) => {
      const mem = machine()
      const path = claude("isolated-failure")
      const grokPath = `${HOME}/.grok/sessions/project/session/updates.jsonl`
      const grok = readFileSync(join(FIXTURES, "grok", "updates.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((line) => {
          const row = JSON.parse(line)
          if (row.params?._meta) row.params._meta.agentTimestampMs = NOW - 60_000
          return JSON.stringify(row)
        })
        .join("\n")
      await file(mem, path, [claudeRow("m1", "claude-sonnet-5-5", iso(1), { output: 3 })])
      await file(mem, grokPath, grok.trim().split("\n"))
      const index = new UsageIndex()
      expect(row(await index.read(mem.ctx, 7), "grok")?.calls).toBe(2)
      const stored = present(
        [...mem.fs.files.keys()].find(
          (name) =>
            name.includes("/.qualitylayer/usage/") &&
            JSON.parse(present(mem.fs.files.get(name), "mem.fs.files.get(name)")).path === path,
        ),
        "the recorded file under .qualitylayer",
      )
      const originalStored = mem.fs.files.get(stored)
      await file(mem, path, [
        claudeRow("m1", "claude-sonnet-5-5", iso(1), { output: 3 }),
        claudeRow("m2", "claude-sonnet-5-5", iso(0), { output: 4 }),
      ])
      const extra = grok
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
        .find((entry) => entry.params?.update?.usage)
      extra.params.update.prompt_id += "-new"
      extra.params._meta.agentTimestampMs = NOW - 1000
      await file(mem, grokPath, [...grok.trim().split("\n"), JSON.stringify(extra)])
      const entries = mem.ctx.fs.entries
      const stat = mem.ctx.fs.stat
      const read =
        mem.ctx.fs.readByteRange ??
        (async (name: string, start: number, length: number) =>
          Buffer.from(await mem.ctx.fs.readFile(name)).subarray(start, start + length))
      if (failure === "discovery")
        mem.ctx.fs.entries = async (dir) => {
          if (dir === `${HOME}/.claude/projects`)
            throw Object.assign(new Error("Permission denied"), { code: "EACCES" })
          return entries(dir)
        }
      else if (failure === "metadata")
        mem.ctx.fs.stat = async (name) => (name === path ? null : (stat?.(name) ?? null))
      else
        mem.ctx.fs.readByteRange = async (name, start, length) => {
          if (name === path) throw new Error("Source unavailable")
          return read(name, start, length)
        }
      const mixed = await index.read(mem.ctx, 7)
      expect(row(mixed, "claude-code")?.tokens.output).toBe(3)
      expect(row(mixed, "claude-code")?.partial).toContain("could not be read")
      expect(row(mixed, "grok")?.calls).toBe(3)
      expect(row(mixed, "grok")?.partial).toBeUndefined()
      expect(mem.fs.files.get(stored)).toBe(originalStored)
      expect(mixed).toMatchObject({ complete: true, pendingFiles: 0 })
      mem.ctx.fs.entries = entries
      mem.ctx.fs.stat = stat
      mem.ctx.fs.readByteRange = read
      expect(row(await index.read(mem.ctx, 7), "claude-code")?.tokens.output).toBe(7)
    },
  )

  test("failed discovery in another configured folder cannot restore the previous source", async () => {
    const mem = machine()
    const path = claude("source-change")
    await file(mem, path, [claudeRow("m1", "claude-sonnet-5-5", iso(1), { output: 3 })])
    const index = new UsageIndex()
    await index.read(mem.ctx, 7)
    const get = mem.ctx.env.get
    mem.ctx.env.get = (name) => (name === "CLAUDE_CONFIG_DIR" ? "/other-profile" : get(name))
    const entries = mem.ctx.fs.entries
    mem.ctx.fs.entries = async (dir) => {
      if (dir === "/other-profile/projects")
        throw Object.assign(new Error("Permission denied"), { code: "EACCES" })
      return entries(dir)
    }
    const switched = await index.read(mem.ctx, 7)
    expect(row(switched, "claude-code")).toMatchObject({ state: "unavailable", calls: 0 })
    expect(index.size).toBe(0)
  })

  test("Cursor coverage failure does not discard its history or block another agent", async () => {
    const mem = machine()
    const header =
      "Date,Model,Input (w/o Cache Write),Input (w/ Cache Write),Cache Read,Output Tokens,Cost,Request ID"
    await mem.ctx.fs.writeFile(
      "/export.csv",
      `${header}\n2026-10-21T08:00:00Z,gpt-6.1-sol,100,0,50,20,$0.12,request-one\n`,
    )
    await importCursorExport(mem.ctx, "/export.csv", NOW - DAY, NOW)
    const path = claude("healthy-with-cursor")
    await file(mem, path, [claudeRow("m1", "claude-sonnet-5-5", iso(1), { output: 3 })])
    const index = new UsageIndex()
    expect(row(await index.read(mem.ctx, 7), "cursor")?.calls).toBe(1)
    await file(mem, path, [
      claudeRow("m1", "claude-sonnet-5-5", iso(1), { output: 3 }),
      claudeRow("m2", "claude-sonnet-5-5", iso(0), { output: 4 }),
    ])
    const entries = mem.ctx.fs.entries
    mem.ctx.fs.entries = async (dir) => {
      if (dir === `${mem.ctx.home}/usage-imports`)
        throw Object.assign(new Error("Permission denied"), { code: "EACCES" })
      return entries(dir)
    }
    const mixed = await index.read(mem.ctx, 7)
    expect(row(mixed, "cursor")?.calls).toBe(1)
    expect(row(mixed, "cursor")?.partial).toContain("could not be read")
    expect(row(mixed, "claude-code")?.tokens.output).toBe(7)
  })

  test("one request works for its time budget and the next carries on, until the answer is complete", async () => {
    const mem = machine()
    for (const name of ["a", "b", "c"])
      await file(mem, claude(name), [
        claudeRow(`m-${name}`, "claude-sonnet-5-5", iso(1), { output: 10 }),
      ])
    const index = new UsageIndex({ budgetMs: 0, clock: () => 0 })
    const first = await index.read(mem.ctx, 7)
    expect(first).toMatchObject({ complete: false, pendingFiles: 2 })
    expect(row(first, "claude-code")?.tokens.output).toBe(10)
    const second = await index.read(mem.ctx, 7)
    expect(second).toMatchObject({ complete: false, pendingFiles: 1 })
    const third = await index.read(mem.ctx, 7)
    expect(third).toMatchObject({ complete: true, pendingFiles: 0 })
    expect(row(third, "claude-code")?.tokens.output).toBe(30)
  })

  test("slow failures respect the budget and do not starve healthy files or other providers", async () => {
    const mem = machine()
    const paths = ["a", "b", "c", "healthy"].map(claude)
    const failing = paths.slice(0, 3)
    for (const [n, path] of paths.entries())
      await file(mem, path, [claudeRow(`old-${n}`, "claude-sonnet-5-5", iso(1), { output: 1 })])
    const header =
      "Date,Model,Input (w/o Cache Write),Input (w/ Cache Write),Cache Read,Output Tokens,Cost,Request ID"
    const csv = (cost: string) =>
      `${header}\n2026-10-21T08:00:00Z,gpt-6.1-sol,100,0,50,20,${cost},request-one\n`
    await mem.ctx.fs.writeFile("/export.csv", csv("$0.12"))
    await importCursorExport(mem.ctx, "/export.csv", NOW - DAY, NOW)
    let spent = 0
    const index = new UsageIndex({ budgetMs: 10, clock: () => spent })
    expect(row(await index.read(mem.ctx, 7), "claude-code")?.calls).toBe(4)
    for (const [n, path] of paths.entries())
      await file(mem, path, [
        claudeRow(`old-${n}`, "claude-sonnet-5-5", iso(1), { output: 1 }),
        claudeRow(`new-${n}`, "claude-sonnet-5-5", iso(0), { output: 2 }),
      ])
    await mem.ctx.fs.writeFile("/export.csv", csv("$0.24"))
    await importCursorExport(mem.ctx, "/export.csv", NOW - DAY, NOW)
    const read = async (name: string, start: number, length: number) =>
      Buffer.from(await mem.ctx.fs.readFile(name)).subarray(start, start + length)
    let attempts = 0
    mem.ctx.fs.readByteRange = async (name, start, length) => {
      if (failing.includes(name)) {
        attempts++
        spent += 11
        throw new Error("Slow unavailable source")
      }
      return read(name, start, length)
    }
    const first = await index.read(mem.ctx, 7)
    expect(attempts).toBe(1)
    expect(spent).toBe(11)
    expect(row(first, "claude-code")?.calls).toBe(4)
    expect(row(first, "cursor")?.accounting?.spendUsd).toBe(0.12)
    expect(first.pendingFiles).toBe(4)
    for (const request of [2, 3]) {
      const deferred = await index.read(mem.ctx, 7)
      expect(attempts).toBe(request)
      expect(spent).toBe(request * 11)
      expect(row(deferred, "claude-code")?.calls).toBe(4)
      expect(deferred.pendingFiles).toBe(5 - request)
    }
    const advanced = await index.read(mem.ctx, 7)
    expect(attempts).toBe(4)
    expect(spent).toBe(44)
    expect(row(advanced, "claude-code")?.calls).toBe(5)
    expect(row(advanced, "cursor")?.accounting?.spendUsd).toBe(0.24)
    expect(advanced).toMatchObject({ complete: true, pendingFiles: 0 })
    await file(mem, present(paths[1], "paths[1]"), [])
    mem.fs.files.set(present(paths[1], "paths[1]"), "")
    const cleared = await index.read(mem.ctx, 7)
    expect(row(cleared, "claude-code")?.calls).toBe(4)
    expect(row(cleared, "cursor")?.accounting?.spendUsd).toBe(0.24)
    expect(attempts).toBe(5)
    mem.ctx.fs.readByteRange = read
    const recovered = await index.read(mem.ctx, 7)
    expect(row(recovered, "claude-code")?.calls).toBe(6)
    expect(row(recovered, "claude-code")?.partial).toBeUndefined()
  })

  test("a recovered failed file gets a turn while another file stays unreadable", async () => {
    const mem = machine()
    const [a, b] = [claude("retry-a"), claude("retry-b")] as [string, string]
    await file(mem, a, [claudeRow("old-a", "claude-sonnet-5-5", iso(1), { output: 1 })])
    await file(mem, b, [claudeRow("old-b", "claude-sonnet-5-5", iso(1), { output: 1 })])
    let spent = 0
    const index = new UsageIndex({ budgetMs: 10, clock: () => spent })
    await index.read(mem.ctx, 7)
    const stored = present(
      [...mem.fs.files.keys()].find(
        (name) =>
          name.includes("/.qualitylayer/usage/") &&
          JSON.parse(present(mem.fs.files.get(name), "mem.fs.files.get(name)")).path === a,
      ),
      "the recorded file under .qualitylayer",
    )
    const originalStored = mem.fs.files.get(stored)
    for (const [path, id] of [
      [a, "a"],
      [b, "b"],
    ])
      await file(mem, present(path, "path"), [
        claudeRow(`old-${id}`, "claude-sonnet-5-5", iso(1), { output: 1 }),
        claudeRow(`new-${id}`, "claude-sonnet-5-5", iso(0), { output: 2 }),
      ])
    const attempts: string[] = []
    let bFailed = false
    mem.ctx.fs.readByteRange = async (path, start, length) => {
      attempts.push(path)
      if (path === a || (path === b && !bFailed)) {
        if (path === b) bFailed = true
        spent += 11
        throw new Error("Unavailable source")
      }
      return Buffer.from(await mem.ctx.fs.readFile(path)).subarray(start, start + length)
    }
    const first = await index.read(mem.ctx, 7)
    expect(attempts).toEqual([a])
    expect(first.pendingFiles).toBe(1)
    const second = await index.read(mem.ctx, 7)
    expect(attempts).toEqual([a, b])
    expect(second).toMatchObject({ complete: true, pendingFiles: 0 })
    const third = await index.read(mem.ctx, 7)
    expect(attempts).toEqual([a, b, a])
    expect(row(third, "claude-code")?.calls).toBe(2)
    const recovered = await index.read(mem.ctx, 7)
    expect(attempts.slice(3)).toEqual([b, a])
    expect(row(recovered, "claude-code")?.calls).toBe(3)
    expect(row(recovered, "claude-code")?.tokens.output).toBe(4)
    expect(row(recovered, "claude-code")?.partial).toContain("could not be read")
    expect(recovered).toMatchObject({ complete: true, pendingFiles: 0 })
    expect(mem.fs.files.get(stored)).toBe(originalStored)
    expect(spent).toBe(44)
  })

  test("a file over the size cap is skipped and counted, never read", async () => {
    const mem = machine()
    await file(mem, claude("big"), [claudeRow("m1", "claude-sonnet-5-5", iso(1), { output: 3 })])
    const usage = await new UsageIndex({ fileMaxBytes: 10 }).read(mem.ctx, 7)
    expect(usage.skippedFiles).toBe(1)
    expect(usage.complete).toBe(true)
    expect(mem.reads).toEqual([])
    expect(usage.totals.calls).toBe(0)
  })

  test("the index holds at most its cap of calls; a file that does not fit is capped, not pending forever", async () => {
    const mem = machine()
    await file(mem, claude("a"), [
      claudeRow("a1", "claude-sonnet-5-5", iso(1), { output: 1 }),
      claudeRow("a2", "claude-sonnet-5-5", iso(1), { output: 1 }),
    ])
    await file(mem, claude("b"), [
      claudeRow("b1", "claude-sonnet-5-5", iso(1), { output: 1 }),
      claudeRow("b2", "claude-sonnet-5-5", iso(1), { output: 1 }),
    ])
    const index = new UsageIndex({ callsMax: 3 })
    const usage = await index.read(mem.ctx, 7)
    expect(index.size).toBeLessThanOrEqual(3)
    expect(usage).toMatchObject({ cappedFiles: 1, pendingFiles: 0, complete: true })
    // Asking again cannot add it: the answer stays the same and stays complete.
    expect(await index.read(mem.ctx, 7)).toMatchObject({
      cappedFiles: 1,
      pendingFiles: 0,
      complete: true,
    })
  })

  test("capped files are told apart from files still waiting for their turn", async () => {
    const mem = machine()
    for (const name of ["a", "b", "c"])
      await file(mem, claude(name), [
        claudeRow(`${name}1`, "claude-sonnet-5-5", iso(1), { output: 1 }),
        claudeRow(`${name}2`, "claude-sonnet-5-5", iso(1), { output: 1 }),
      ])
    const index = new UsageIndex({ callsMax: 2, budgetMs: 0, clock: () => 0 })
    const first = await index.read(mem.ctx, 7)
    expect(first).toMatchObject({ pendingFiles: 2, cappedFiles: 0, complete: false })
    const second = await index.read(mem.ctx, 7)
    expect(second).toMatchObject({ pendingFiles: 1, cappedFiles: 1, complete: false })
    const third = await index.read(mem.ctx, 7)
    expect(third).toMatchObject({ pendingFiles: 0, cappedFiles: 2, complete: true })
  })

  test("requests that overlap are answered one after another, so nothing is counted twice", async () => {
    const mem = machine()
    for (const name of ["a", "b"])
      await file(mem, claude(name), [
        claudeRow(`${name}1`, "claude-sonnet-5-5", iso(1), { output: 5 }),
        claudeRow(`${name}2`, "claude-sonnet-5-5", iso(1), { output: 5 }),
      ])
    const alone = new UsageIndex()
    await alone.read(mem.ctx, 7)
    const index = new UsageIndex()
    const answers = await Promise.all([
      index.read(mem.ctx, 7),
      index.read(mem.ctx, 30),
      index.read(mem.ctx, 7),
    ])
    expect(index.size).toBe(alone.size)
    expect(index.size).toBe(4)
    for (const usage of answers) {
      expect(usage.totals.calls).toBe(4)
      expect(row(usage, "claude-code")?.tokens.output).toBe(20)
    }
    // Each file was read once, not once per request.
    expect(mem.reads).toHaveLength(2)
  })

  test("a request that fails does not stop the ones after it", async () => {
    const mem = machine()
    await file(mem, claude("a"), [claudeRow("a1", "claude-sonnet-5-5", iso(1), { output: 5 })])
    const index = new UsageIndex()
    const broken = { ...mem.ctx, clock: undefined } as unknown as typeof mem.ctx
    const [bad, good] = await Promise.allSettled([index.read(broken, 7), index.read(mem.ctx, 7)])
    expect(bad.status).toBe("rejected")
    expect(good.status).toBe("fulfilled")
  })

  test("files older than the longest range are let go of", async () => {
    const mem = machine()
    await file(mem, claude("s1"), [claudeRow("m1", "claude-sonnet-5-5", iso(1), { output: 3 })])
    const index = new UsageIndex()
    await index.read(mem.ctx, 7)
    expect(index.size).toBe(1)
    mem.clock.set(NOW + 100 * DAY)
    await index.read(mem.ctx, 7)
    expect(index.size).toBe(0)
  })
})

describe("the index kept in the home", () => {
  const stored = (mem: Machine) =>
    [...mem.fs.files.keys()].filter((path) => path.startsWith("/fake-home/u/.qualitylayer/usage/"))
  const transcriptReads = (mem: Machine) => mem.reads.filter((path) => path.includes("/projects/"))

  async function twoSessions(mem: Machine) {
    await file(mem, claude("a"), [claudeRow("a1", "claude-sonnet-5-5", iso(1), { output: 10 })], 1)
    await file(mem, claude("b"), [claudeRow("b1", "claude-sonnet-5-5", iso(2), { output: 20 })], 2)
  }

  test("a restarted server reuses it: the transcripts are not read again and the answer is the same", async () => {
    const mem = machine()
    await twoSessions(mem)
    const first = await new UsageIndex().read(mem.ctx, 7)
    expect(transcriptReads(mem)).toHaveLength(2)
    expect(stored(mem)).toHaveLength(2)
    const restarted = await new UsageIndex().read(mem.ctx, 7)
    expect(transcriptReads(mem)).toHaveLength(2)
    expect(restarted.agents).toEqual(first.agents)
    expect(restarted.totals).toEqual(first.totals)
  })

  test("a transcript that changed is read again, and its new entry replaces the old", async () => {
    const mem = machine()
    await twoSessions(mem)
    await new UsageIndex().read(mem.ctx, 7)
    await file(
      mem,
      claude("a"),
      [
        claudeRow("a1", "claude-sonnet-5-5", iso(1), { output: 10 }),
        claudeRow("a2", "claude-sonnet-5-5", iso(0), { output: 5 }),
      ],
      0,
    )
    const usage = await new UsageIndex().read(mem.ctx, 7)
    expect(transcriptReads(mem)).toHaveLength(3)
    expect(row(usage, "claude-code")?.tokens.output).toBe(35)
    expect(stored(mem)).toHaveLength(2)
    await new UsageIndex().read(mem.ctx, 7)
    expect(transcriptReads(mem)).toHaveLength(3)
  })

  test("entries of transcripts older than the longest range are pruned", async () => {
    const mem = machine()
    await twoSessions(mem)
    const index = new UsageIndex()
    await index.read(mem.ctx, 7)
    await file(mem, claude("c"), [claudeRow("c1", "claude-sonnet-5-5", iso(0), { output: 1 })], 0)
    mem.clock.set(NOW + 91 * DAY)
    mem.fs.mtimes.set(claude("c"), NOW + 90 * DAY)
    await index.read(mem.ctx, 7)
    expect(stored(mem)).toHaveLength(1)
    expect(mem.fs.files.get(stored(mem)[0] as string)).toContain(claude("c"))
  })

  test("the folder keeps at most its cap of files and bytes, the newest transcripts first", async () => {
    const mem = machine()
    await twoSessions(mem)
    await new UsageIndex({ stored: { files: 1 } }).read(mem.ctx, 7)
    expect(stored(mem)).toHaveLength(1)
    const kept = stored(mem)[0] as string
    expect(mem.fs.files.get(kept)).toContain(claude("a"))
    const byBytes = machine()
    await twoSessions(byBytes)
    await new UsageIndex({ stored: { bytes: 1 } }).read(byBytes.ctx, 7)
    expect(stored(byBytes)).toHaveLength(0)
  })

  test("an index past the per-file cap is not kept, but the answer is still counted", async () => {
    const mem = machine()
    await twoSessions(mem)
    const usage = await new UsageIndex({ stored: { fileBytes: 10 } }).read(mem.ctx, 7)
    expect(stored(mem)).toHaveLength(0)
    expect(row(usage, "claude-code")?.tokens.output).toBe(30)
  })

  test("an entry that does not match its transcript, or is damaged, is not trusted", async () => {
    const mem = machine()
    await twoSessions(mem)
    await new UsageIndex().read(mem.ctx, 7)
    for (const path of stored(mem)) mem.fs.files.set(path, "{ damaged")
    const usage = await new UsageIndex().read(mem.ctx, 7)
    expect(transcriptReads(mem)).toHaveLength(4)
    expect(row(usage, "claude-code")?.tokens.output).toBe(30)
  })
})

describe("OpenCode's usage, read from its database", () => {
  /** An OpenCode database in a real folder (SQLite is not in the in-memory file system). */
  function opencode() {
    const root = mkdtempSync(join(tmpdir(), "ql-usage-opencode-"))
    const path = join(root, "opencode.db")
    const db = new Database(path)
    db.exec(
      "CREATE TABLE session_v2(id TEXT PRIMARY KEY, parent_id TEXT, directory TEXT); CREATE TABLE session_message(id TEXT PRIMARY KEY, session_id TEXT, type TEXT, seq INTEGER, time_created INTEGER, time_updated INTEGER, data TEXT)",
    )
    const session = db.query("INSERT INTO session_v2 VALUES (?, ?, ?)")
    const message = db.query("INSERT INTO session_message VALUES (?, ?, 'assistant', ?, ?, ?, ?)")
    let seq = 0
    return {
      path,
      session: (id: string, parent: string | null = null) => session.run(id, parent, "/repo"),
      call(
        id: string,
        sessionId: string,
        at: number,
        tokens: { input: number; output: number; cache?: { read?: number; write?: number } },
        extra: { model?: string; completed?: boolean } = {},
      ) {
        message.run(
          id,
          sessionId,
          ++seq,
          at,
          at,
          JSON.stringify({
            model: { id: extra.model ?? "gpt-6.1-sol" },
            time: extra.completed === false ? { created: at } : { completed: at + 1 },
            tokens,
          }),
        )
      },
      close() {
        db.close()
      },
      cleanup() {
        db.close()
        rmSync(root, { recursive: true, force: true })
      },
    }
  }

  const readWith = (db: ReturnType<typeof opencode>, days: 7 | 30 = 7) => {
    const mem = machine({ OPENCODE_DB: db.path })
    return { mem, run: (index: UsageIndex) => index.read(mem.ctx, days) }
  }

  test("database failures preserve the index, while successful emptiness and deletion clear it", async () => {
    const db = opencode()
    try {
      db.session("lead")
      db.call("a1", "lead", NOW - DAY, { input: 100, output: 10 })
      db.close()
      const valid = readFileSync(db.path)
      const { mem, run } = readWith(db)
      const index = new UsageIndex()
      expect(row(await run(index), "opencode")?.calls).toBe(1)
      writeFileSync(db.path, "temporarily unreadable database")
      const failed = await run(index)
      expect(row(failed, "opencode")?.calls).toBe(1)
      expect(row(failed, "opencode")?.partial).toContain("could not be read")
      expect(index.size).toBe(1)
      writeFileSync(db.path, valid)
      expect(row(await run(index), "opencode")?.calls).toBe(1)
      const candidate = present(
        opencodeCandidates(mem.ctx, 0)[0],
        "opencodeCandidates(mem.ctx, 0)[0]",
      )
      writeFileSync(db.path, "unavailable between discovery and reading")
      expect(() => opencodeCalls(mem.ctx, candidate)).toThrow("could not be read")
      writeFileSync(db.path, valid)
      expect(opencodeCalls(mem.ctx, candidate)).toHaveLength(1)
      const empty = new Database(db.path)
      empty.exec("DELETE FROM session_message")
      empty.close()
      expect(row(await run(index), "opencode")?.calls).toBe(0)
      writeFileSync(db.path, valid)
      expect(row(await run(index), "opencode")?.calls).toBe(1)
      rmSync(db.path)
      expect(opencodeCalls(mem.ctx, candidate)).toEqual([])
      expect(row(await run(index), "opencode")?.calls).toBe(0)
      expect(index.size).toBe(0)
    } finally {
      db.cleanup()
    }
  })

  test("each completed call of a session in the range counts once, by model, priced", async () => {
    const db = opencode()
    try {
      db.session("lead")
      db.session("helper", "lead")
      db.call("a1", "lead", NOW - DAY, { input: 100, output: 50, cache: { read: 1000 } })
      db.call("a2", "lead", NOW - DAY + 5, { input: 10, output: 5 }, { model: "mystery-model-9" })
      db.call("h1", "helper", NOW - DAY, { input: 7, output: 3 })
      // Not finished, and from before the range: neither is counted.
      db.call("p1", "lead", NOW - DAY + 9, { input: 999, output: 9 }, { completed: false })
      db.session("old")
      db.call("o1", "old", NOW - 20 * DAY, { input: 5, output: 5 })
      db.close()
      const { run } = readWith(db)
      const usage = await run(new UsageIndex())
      const found = row(usage, "opencode")
      expect(found).toMatchObject({ state: "counted", reason: null, calls: 3 })
      expect(found?.tokens).toMatchObject({ input: 117, output: 58, cacheRead: 1000 })
      expect(found?.models.map((m) => [m.model, m.calls, m.priced])).toEqual([
        ["gpt-6.1-sol", 2, true],
        ["mystery-model-9", 1, false],
      ])
      expect(usage.unpriced).toEqual([{ agent: "opencode", model: "mystery-model-9", tokens: 15 }])
      // A wider range holds the older session too.
      const wide = await readWith(db, 30).run(new UsageIndex())
      expect(row(wide, "opencode")?.calls).toBe(4)
    } finally {
      db.cleanup()
    }
  })

  test("a session that gained a message is read again, an unchanged one is held", async () => {
    const db = opencode()
    try {
      db.session("lead")
      db.call("a1", "lead", NOW - DAY, { input: 100, output: 1 })
      db.close()
      const { run } = readWith(db)
      const index = new UsageIndex()
      expect(row(await run(index), "opencode")?.calls).toBe(1)
      expect(row(await run(index), "opencode")?.calls).toBe(1)
      const again = new Database(db.path)
      again.query("INSERT INTO session_message VALUES ('a2', 'lead', 'assistant', 9, ?, ?, ?)").run(
        NOW - DAY + 10,
        NOW - DAY + 10,
        JSON.stringify({
          model: { id: "gpt-6.1-sol" },
          time: { completed: 1 },
          tokens: { input: 5, output: 1 },
        }),
      )
      again.close()
      const usage = await run(index)
      expect(row(usage, "opencode")?.calls).toBe(2)
      expect(usage.complete).toBe(true)
    } finally {
      db.cleanup()
    }
  })

  test("a call read while it ran is counted once OpenCode finishes it in its existing row", async () => {
    const db = opencode()
    try {
      db.session("lead")
      db.call("a1", "lead", NOW - DAY, { input: 100, output: 1 })
      db.call("a2", "lead", NOW - DAY + 5, { input: 0, output: 0 }, { completed: false })
      db.close()
      const { run } = readWith(db)
      const index = new UsageIndex()
      // Read while the second call is unfinished: only the first counts. The count is kept.
      const during = await run(index)
      expect(row(during, "opencode")?.calls).toBe(1)
      // The call finishes: the same row, the same count of messages, a later time_updated.
      const writer = new Database(db.path)
      writer.query("UPDATE session_message SET time_updated = ?, data = ? WHERE id = 'a2'").run(
        NOW - DAY + 60_000,
        JSON.stringify({
          model: { id: "gpt-6.1-sol" },
          time: { completed: NOW - DAY + 60_000 },
          tokens: { input: 40, output: 8 },
        }),
      )
      writer.close()
      const after = await run(index)
      expect(row(after, "opencode")?.calls).toBe(2)
      expect(row(after, "opencode")?.tokens).toMatchObject({ input: 140, output: 9 })
      // And a restarted server, which keeps what it stored, has the finished call too.
      const restarted = await run(new UsageIndex())
      expect(row(restarted, "opencode")?.tokens).toMatchObject({ input: 140, output: 9 })
    } finally {
      db.cleanup()
    }
  })

  test("the newest sessions come first when more than the cap are listed", async () => {
    const db = opencode()
    try {
      for (const [id, daysAgo] of [
        ["older", 3],
        ["newest", 1],
        ["middle", 2],
      ] as const) {
        db.session(id)
        db.call(`${id}-call`, id, NOW - daysAgo * DAY, { input: 1, output: 1 })
      }
      db.close()
      const mem = machine({ OPENCODE_DB: db.path })
      const listed = opencodeCandidates(mem.ctx, 0).map((c) => c.path.split("#").at(-1))
      expect(listed).toEqual(["newest", "middle", "older"])
    } finally {
      db.cleanup()
    }
  })

  test("no database is no usage, and the agent is still counted rather than unavailable", async () => {
    const mem = machine({ OPENCODE_DB: "/no/such/opencode.db" })
    const usage = await new UsageIndex().read(mem.ctx, 7)
    expect(row(usage, "opencode")).toMatchObject({ state: "counted", calls: 0 })
    expect(row(usage, "cursor")?.state).toBe("unavailable")
  })
})
