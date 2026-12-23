// What the App asks for plan limits and usage: GET /api/limits, GET /api/usage?period= and the
// cancel of a planned resume, through the real handler over a temp home.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"
import { NATIVE_AGENTS } from "../../src/core/agents/ids.ts"
import { createRun, updateRun } from "../../src/core/run/registry.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { Sessions, sessionCookieName } from "../../src/server/sessions.ts"
import { dropUsageIndex } from "../../src/server/usage.ts"
import { admitted } from "../helpers/admission.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const TOKEN = "test-token-test-token-test-token"
const PORT = 41997
const BASE = `http://127.0.0.1:${PORT}`
const FIXTURES = join(import.meta.dir, "..", "fixtures", "agents")

let repo: TmpRepo
let ctx: Ctx
let handler: Awaited<ReturnType<typeof import("../../src/server/serve.ts")["createHandler"]>>
let paired = ""
/** One line for each time Claude Code's `/usage` was run. */
let runsFile = ""
const claudeRuns = () =>
  existsSync(runsFile) ? readFileSync(runsFile, "utf8").split("\n").filter(Boolean).length : 0

async function call(path: string, init: RequestInit = {}, cookie = "") {
  const headers: Record<string, string> = {
    host: `127.0.0.1:${PORT}`,
    origin: BASE,
    "x-qualitylayer-token": TOKEN,
    ...(cookie === "" ? {} : { cookie }),
  }
  const response = await handler(new Request(`${BASE}${path}`, { ...init, headers }))
  const text = await response.text()
  let body: Record<string, unknown> = {}
  try {
    body = JSON.parse(text) as Record<string, unknown>
  } catch {
    // a refusal is plain text
  }
  return { status: response.status, body, text }
}

const agent = (body: Record<string, unknown>, name: string) =>
  (body as { limits: { agent: string }[] }).limits.find((l) => l.agent === name) as Record<
    string,
    unknown
  >

beforeAll(async () => {
  repo = await tmpRepo()
  // Claude Code's own `/usage`, as a program that prints the recorded report with resets an hour ahead.
  runsFile = join(repo.root, "claude-usage-runs.txt")
  repo.env.QUALITYLAYER_CLAUDE_BIN = fakeExecutable(
    repo.root,
    "claude-usage",
    `import { appendFileSync } from "node:fs"
appendFileSync(${JSON.stringify(runsFile)}, "run\\n")
const text = await Bun.file(${JSON.stringify(join(FIXTURES, "claude-code", "usage-report.jsonl"))}).text()
const soon = new Date(Date.now() + 3_600_000).toISOString()
process.stdout.write(text.replace(/"resets_at": ?"[^"]*"/g, '"resets_at":"' + soon + '"'))`,
  )
  ctx = realCtx({ env: repo.env, cwd: realpathSync(repo.repo) })
  const sessions = new Sessions(ctx)
  paired = `${sessionCookieName(TOKEN)}=${await sessions.start(true)}`
  const { createHandler } = await import("../../src/server/serve.ts")
  const { Hub } = await import("../../src/server/watch.ts")
  handler = createHandler(admitted(ctx), { port: PORT, token: TOKEN, sessions }, new Hub())
  mkdirSync(join(repo.home, ".claude"), { recursive: true })
  mkdirSync(join(repo.home, ".codex"), { recursive: true })
})

afterAll(() => {
  handler.resume.dispose()
  dropUsageIndex()
  repo.cleanup()
})

describe("GET /api/limits", () => {
  test("every agent answers, and one that reports nothing says so", async () => {
    const { body } = await call("/api/limits")
    expect(body.ok).toBe(true)
    const data = body as {
      limits: { agent: string }[]
      resumes: unknown[]
      resumeAfterReset: boolean
    }
    expect(data.limits.map((l) => l.agent)).toHaveLength(NATIVE_AGENTS.length)
    expect(data.resumes).toEqual([])
    expect(data.resumeAfterReset).toBe(true)
    expect(agent(body, "cursor")).toMatchObject({
      state: "unavailable",
      reason: "Not reported by Cursor",
    })
  })

  test("Claude Code's /usage report and Codex's session record are served with source, time and windows", async () => {
    const now = Date.now()
    const day = new Date(now).toISOString().slice(0, 10).split("-")
    const dir = join(repo.home, ".codex", "sessions", ...day)
    mkdirSync(dir, { recursive: true })
    const fresh = readFileSync(
      join(FIXTURES, "codex", "token-count-two-windows.jsonl"),
      "utf8",
    ).replace(/"timestamp":"[^"]*"/, `"timestamp":"${new Date(now - 1000).toISOString()}"`)
    writeFileSync(join(dir, "rollout-2026-10-21T09-00-00-aaaa.jsonl"), fresh)
    // Looking runs nothing; the person's explicit ask is what runs Claude Code.
    expect(agent((await call("/api/limits")).body, "claude-code")).toMatchObject({
      state: "unavailable",
    })
    expect(claudeRuns()).toBe(0)
    const { body } = await call("/api/limits?refresh=1")
    expect(claudeRuns()).toBe(1)
    expect(agent(body, "claude-code")).toMatchObject({ state: "reported", source: "usage-command" })
    const windows = agent(body, "claude-code").windows as {
      label: string
      usedPercent: number
      pacePercent: number
    }[]
    expect(windows.map((w) => [w.label, w.usedPercent])).toEqual([
      ["5 hours", 33],
      ["This week", 67],
      ["This week · Fable", 9],
    ])
    expect(windows[0]?.pacePercent).toBeGreaterThan(0)
    expect(agent(body, "codex")).toMatchObject({
      state: "reported",
      source: "session-record",
      plan: "pro",
    })
  })

  test("the tightest window's share left is what a wake-up checks before it costs a turn", async () => {
    const { tightestLeftFor } = await import("../../src/server/limits.ts")
    // The last reading answers: a wake-up never runs Claude Code to find out.
    await call("/api/limits?refresh=1")
    expect(await tightestLeftFor(ctx, "claude-code")).toBe(33)
    expect(await tightestLeftFor(ctx, "cursor")).toBeNull()
  })

  test("the reading is served from the home after the first ask: a plain read runs nothing, a second ask within a minute neither", async () => {
    const before = claudeRuns()
    for (let n = 0; n < 3; n++) await call("/api/limits")
    await call("/api/limits?refresh=1")
    await call("/api/limits?refresh=1")
    expect(claudeRuns()).toBe(before)
    expect(agent((await call("/api/limits")).body, "claude-code")).toMatchObject({
      state: "reported",
      source: "usage-command",
    })
    expect(existsSync(join(repo.home, ".qualitylayer", "limits", "claude-reading.json"))).toBe(true)
  })

  test("a turn ending asks only when it is a Claude Code turn and the reading is old", async () => {
    const { startLimitTurns } = await import("../../src/server/limits.ts")
    const { Hub } = await import("../../src/server/watch.ts")
    const asked: string[] = []
    const hub = new Hub()
    const stop = startLimitTurns(ctx, hub, {
      account: { read: async () => null },
      claude: {
        cached: async () => null,
        refresh: async () => ({ reason: "unused", cause: "failed" }),
        turnEnded: async () => {
          asked.push("claude-code")
          return true
        },
      },
    })
    const home = join(repo.home, ".qualitylayer")
    const turn = (agentName: "claude-code" | "codex" | "pi") => {
      const run = createRun(home, {
        agent: agentName,
        cwd: repo.repo,
        purpose: { kind: "task", task: "T-9" },
        idempotencyKey: `turn-${agentName}`,
      })
      hub.publish({
        type: "turn-recorded",
        path: join(home, "runs", run.id, "turn-snapshots.json"),
      })
    }
    turn("codex")
    turn("pi")
    hub.publish({ type: "task-changed", path: join(home, "runs", "x", "run.json") })
    hub.publish({ type: "live-changed" })
    expect(asked).toEqual([])
    turn("claude-code")
    expect(asked).toEqual(["claude-code"])
    stop()
  })

  test("a planned resume is listed with its time, and the App cancels it", async () => {
    const home = join(repo.home, ".qualitylayer")
    const run = createRun(home, {
      agent: "claude-code",
      cwd: repo.repo,
      purpose: { kind: "task", task: "T-1" },
      idempotencyKey: "limits-api",
    })
    const resumeAt = Date.now() + 3_600_000
    writeFileSync(
      join(home, "runs", run.id, "limit-resume.json"),
      JSON.stringify({
        version: 1,
        run: run.id,
        generation: run.generation,
        task: "add-export",
        agent: "claude-code",
        window: "5 h",
        stopKey: "row-1",
        resetsAt: resumeAt - 60_000,
        resumeAt,
        sequence: 1,
        state: "scheduled",
      }),
    )
    await handler.resume.start()
    const listed = await call("/api/limits")
    expect((listed.body as { resumes: unknown[] }).resumes).toEqual([
      {
        run: run.id,
        task: "add-export",
        agent: "claude-code",
        window: "5 h",
        resetsAt: resumeAt - 60_000,
        resumeAt,
      },
    ])

    const refused = await call("/api/limits/resume/cancel", {
      method: "POST",
      body: JSON.stringify({ run: run.id }),
    })
    expect(refused.status).toBe(403)
    expect(handler.resume.scheduled()).toHaveLength(1)

    const bad = await call("/api/limits/resume/cancel", { method: "POST", body: "{}" }, paired)
    expect(bad.body.ok).toBe(false)
    const cancelled = await call(
      "/api/limits/resume/cancel",
      { method: "POST", body: JSON.stringify({ run: run.id }) },
      paired,
    )
    expect(cancelled.body).toEqual({ ok: true, cancelled: true })
    expect((await call("/api/limits")).body).toMatchObject({ resumes: [] })
    const again = await call(
      "/api/limits/resume/cancel",
      { method: "POST", body: JSON.stringify({ run: run.id }) },
      paired,
    )
    expect(again.body).toEqual({ ok: true, cancelled: false })
  })

  test("the command line's key cancels the resumes of exactly the task it names", async () => {
    const home = join(repo.home, ".qualitylayer")
    const planned = ["shop~one", "shop~two"].map((task) => {
      const run = createRun(home, {
        agent: "claude-code",
        cwd: repo.repo,
        purpose: { kind: "task", task },
        idempotencyKey: `cancel-${task}`,
      })
      const resumeAt = Date.now() + 3_600_000
      writeFileSync(
        join(home, "runs", run.id, "limit-resume.json"),
        JSON.stringify({
          version: 1,
          run: run.id,
          generation: run.generation,
          task,
          agent: "claude-code",
          window: "5 h",
          stopKey: "row-1",
          resetsAt: resumeAt - 60_000,
          resumeAt,
          sequence: 1,
          state: "scheduled",
        }),
      )
      return run.id
    })
    await handler.resume.start()
    const cancel = (body: unknown) =>
      call("/api/limits/resume/cancel-task", { method: "POST", body: JSON.stringify(body) })
    for (const wrong of [{}, { task: "one" }, { run: planned[0] }, { task: "shop~one", run: "x" }])
      expect((await cancel(wrong)).status).toBe(400)
    // A browser session alone does not open the command line's route.
    const browser = await handler(
      new Request(`${BASE}/api/limits/resume/cancel-task`, {
        method: "POST",
        headers: { host: `127.0.0.1:${PORT}`, origin: BASE, cookie: paired },
        body: JSON.stringify({ task: "shop~one" }),
      }),
    )
    expect(browser.ok).toBe(false)
    expect(handler.resume.scheduled()).toHaveLength(2)

    expect((await cancel({ task: "shop~one" })).body).toEqual({ ok: true, cancelled: 1 })
    expect(handler.resume.scheduled().map((entry) => entry.run)).toEqual([planned[1] as string])
    expect((await cancel({ task: "shop~one" })).body).toEqual({ ok: true, cancelled: 0 })
    expect((await cancel({ task: "shop~two" })).body).toEqual({ ok: true, cancelled: 1 })
  })

  test("a build held on its agent's limit with no resume planned is listed as stopped", async () => {
    const home = join(repo.home, ".qualitylayer")
    const run = createRun(home, {
      agent: "codex",
      cwd: repo.repo,
      purpose: { kind: "task", task: "T-2" },
      idempotencyKey: "limits-api-held",
    })
    updateRun(home, run.id, run.generation, { status: "running" })
    writeFileSync(
      join(home, "runs", run.id, "limit-resume.json"),
      JSON.stringify({
        version: 1,
        run: run.id,
        generation: run.generation,
        task: "map-guide",
        agent: "codex",
        window: null,
        stopKey: "row-2",
        resetsAt: null,
        resumeAt: null,
        stoppedAt: 1_000,
        sequence: 0,
        state: "held",
        reason: "The agent did not say when it resets",
      }),
    )
    await handler.resume.start()
    const body = (await call("/api/limits")).body as { resumes: unknown[]; stopped: unknown[] }
    expect(body.resumes).toEqual([])
    expect(body.stopped).toEqual([
      {
        run: run.id,
        task: "map-guide",
        agent: "codex",
        window: null,
        resetsAt: null,
        resumeAt: null,
        at: 1_000,
      },
    ])
  })
})

describe("GET /api/usage", () => {
  beforeAll(() => {
    const dir = join(repo.home, ".claude", "projects", "-work-app")
    mkdirSync(dir, { recursive: true })
    const row = (id: string, model: string, at: string, input: number, output: number) =>
      JSON.stringify({
        type: "assistant",
        timestamp: at,
        message: {
          id,
          model,
          role: "assistant",
          content: [],
          usage: { input_tokens: input, output_tokens: output },
        },
      })
    const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString()
    const file = join(dir, "s1.jsonl")
    writeFileSync(
      file,
      `${[
        row("m1", "claude-sonnet-5-5", day(1), 1_000_000, 100_000),
        row("m2", "claude-sonnet-5-5", day(20), 500_000, 0),
        row("m3", "mystery-model", day(2), 10, 5),
      ].join("\n")}\n`,
    )
    const when = new Date()
    utimesSync(file, when, when)
    dropUsageIndex()
  })

  test("answers 30 days by default, by agent and model, with a model that has no price listed", async () => {
    const { body } = await call("/api/usage")
    expect(body.ok).toBe(true)
    const usage = body as {
      period: number
      complete: boolean
      agents: {
        agent: string
        state: string
        calls: number
        tokens: { input: number }
        models: { model: string; priced: boolean }[]
      }[]
      totals: { costUsd: number; tokens: { input: number } }
      unpriced: { agent: string; model: string; tokens: number }[]
    }
    expect(usage.period).toBe(30)
    expect(usage.complete).toBe(true)
    const claude = usage.agents.find((a) => a.agent === "claude-code")
    expect(claude?.calls).toBe(3)
    expect(claude?.models.map((m) => [m.model, m.priced]).sort()).toEqual([
      ["claude-sonnet-5-5", true],
      ["mystery-model", false],
    ])
    expect(usage.unpriced.filter((entry) => entry.agent === "claude-code")).toEqual([
      { agent: "claude-code", model: "mystery-model", tokens: 15 },
    ])
    expect(claude?.tokens.input).toBe(1_500_010)
    expect(usage.agents.find((a) => a.agent === "cursor")?.state).toBe("unavailable")
  })

  test("7 days leaves out what is older, and an unknown range is refused", async () => {
    const week = (await call("/api/usage?period=7")).body as {
      agents: { agent: string; calls: number }[]
    }
    expect(week.agents.find((a) => a.agent === "claude-code")?.calls).toBe(2)
    const refused = await call("/api/usage?period=5")
    expect(refused.body).toMatchObject({ ok: false, error: { code: "bad_args" } })
    // The old name of the query and the 90-day range are gone.
    expect((await call("/api/usage?period=90")).body).toMatchObject({ ok: false })
  })

  test("this month, the days of each agent, the period before and how Codex is billed", async () => {
    // Codex signed in with a ChatGPT account: its tokens sit beside the auth mode and are never read.
    writeFileSync(
      join(repo.home, ".codex", "auth.json"),
      JSON.stringify({ auth_mode: "chatgpt", tokens: { access_token: "sk-not-to-be-read" } }),
    )
    const { body, text } = await call("/api/usage?period=month")
    const usage = body as {
      period: string
      days: string[]
      previous: { days: string[]; totals: { calls: number } } | null
      agents: { agent: string; billing: string; daily: { day: string; calls: number }[] }[]
    }
    expect(usage.period).toBe("month")
    expect(usage.days.length).toBeGreaterThan(0)
    expect(usage.previous?.days.length).toBeGreaterThan(0)
    const codex = usage.agents.find((a) => a.agent === "codex")
    expect(codex?.billing).toBe("plan")
    expect(usage.agents.find((a) => a.agent === "cursor")?.billing).toBe("unknown")
    const claude = usage.agents.find((a) => a.agent === "claude-code")
    expect(claude?.daily.map((d) => d.day)).toEqual(usage.days)
    // Nothing of the auth file leaves the server.
    expect(text).not.toContain("sk-not-to-be-read")
  })
})
