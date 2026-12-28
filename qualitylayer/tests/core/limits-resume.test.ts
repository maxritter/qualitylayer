import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  CONTINUE_MESSAGE,
  LATE_MS,
  LimitResume,
  QUIET_MS,
  RESUME_AFTER_RESET_MS,
  type ResumeDeps,
  settledSequence,
  type Timers,
} from "../../src/core/limits/resume.ts"
import type { RunRecord } from "../../src/core/run/contracts.ts"
import { memCtx } from "../helpers/memCtx.ts"

const FIXTURES = join(import.meta.dir, "..", "fixtures", "agents")
const claudeStop = readFileSync(join(FIXTURES, "claude-code", "limit-stop.jsonl"), "utf8")
const codexStop = readFileSync(join(FIXTURES, "codex", "limit-stop.jsonl"), "utf8")

/** The refusal fixture's reset: 2026-10-06T12:40:00Z. */
const RESET = 1791290400000
const STOPPED = Date.parse("2026-10-06T12:20:00Z")

/** Timers a test runs by hand, in the order they were set. */
function fakeTimers() {
  const pending: { ms: number; action: () => void; at: number }[] = []
  const timers: Timers = {
    set: (ms, action) => {
      const timer = { ms, action, at: pending.length }
      pending.push(timer)
      return timer
    },
    clear: (handle) => {
      const index = pending.indexOf(handle as (typeof pending)[number])
      if (index >= 0) pending.splice(index, 1)
    },
  }
  return { timers, pending }
}

/** Wait for something a timer's action does in the background, for at most two seconds. */
async function until(done: () => boolean) {
  for (let waited = 0; !done() && waited < 2000; waited += 2) await Bun.sleep(2)
}

const identity = { pid: 1, processStart: "x", pidDomain: "posix", knownBy: "lead" } as const
const event = (sequence: number, name: string, extra: object = {}) => ({
  generation: 1,
  sequence,
  at: "2026-10-06T12:17:00.000Z",
  nativeSession: "native",
  event: name,
  caller: identity,
  lead: true,
  ...extra,
})

function run(patch: Partial<RunRecord> = {}): RunRecord {
  return {
    id: "run-1",
    agent: "claude-code",
    cwd: "/work/app",
    purpose: { kind: "task", task: "T-1" },
    generation: 1,
    status: "running",
    startedAt: "2026-10-06T11:00:00.000Z",
    updatedAt: "2026-10-06T12:17:00.000Z",
    idempotencyKey: "k",
    startPhase: "ready",
    task: "add-export",
    nativeSession: "native",
    runEvents: [event(7, "PostToolUse")],
    ...patch,
  } as RunRecord
}

async function machine(options: { enabled?: boolean; record?: string; current?: RunRecord } = {}) {
  const mem = memCtx({ env: { HOME: "/home/u" }, clockStart: STOPPED })
  mem.ctx.home = "/home/u/.qualitylayer"
  const state = {
    run: options.current ?? run(),
    enabled: options.enabled ?? true,
    sent: [] as { run: string; message: string }[],
    failSend: false,
    changes: 0,
  }
  await mem.ctx.fs.writeFile("/t/session.jsonl", options.record ?? claudeStop)
  const { timers, pending } = fakeTimers()
  const deps: ResumeDeps = {
    readRun: (id) => (id === state.run.id ? state.run : null),
    listRuns: () => [state.run],
    transcript: () => "/t/session.jsonl",
    send: async (target, message) => {
      if (state.failSend) throw new Error("no host")
      state.sent.push({ run: target.id, message })
    },
    enabled: async () => state.enabled,
    timers,
    changed: () => {
      state.changes++
    },
  }
  const resume = new LimitResume(mem.ctx, deps)
  const saved = () => {
    const text = mem.fs.files.get("/home/u/.qualitylayer/runs/run-1/limit-resume.json")
    return text === undefined ? null : JSON.parse(text)
  }
  return { mem, state, resume, pending, saved }
}

describe("a build that stopped on a plan limit", () => {
  test("is planned for a minute after the reset, and kept with the run", async () => {
    const { resume, saved, pending, state } = await machine()
    const entry = await resume.check("run-1")
    expect(entry).toMatchObject({
      run: "run-1",
      task: "add-export",
      agent: "claude-code",
      window: "5 hours",
      resetsAt: RESET,
      resumeAt: RESET + RESUME_AFTER_RESET_MS,
      sequence: 7,
      state: "scheduled",
    })
    expect(saved()).toEqual(entry)
    expect(pending).toHaveLength(1)
    expect(pending[0]?.ms).toBe(RESET + RESUME_AFTER_RESET_MS - STOPPED)
    expect(resume.scheduled()).toHaveLength(1)
    expect(state.changes).toBe(1)
  })

  test("nothing is planned when the setting is off, the run is not a task's, or no limit stopped it", async () => {
    const off = await machine({ enabled: false })
    expect(await off.resume.check("run-1")).toMatchObject({
      state: "held",
      resetsAt: RESET,
      resumeAt: null,
      reason: "Turned off in Settings",
    })
    expect(off.resume.scheduled()).toHaveLength(0)
    expect(off.resume.stopped()).toHaveLength(1)
    const terminal = await machine({ current: run({ purpose: { kind: "terminal" } as never }) })
    expect(await terminal.resume.check("run-1")).toBeNull()
    const stopped = await machine({ current: run({ status: "stopped" }) })
    expect(await stopped.resume.check("run-1")).toBeNull()
    const plain = await machine({ record: `${claudeStop.split("\n")[0] as string}\n` })
    expect(await plain.resume.check("run-1")).toBeNull()
    for (const m of [off, terminal, stopped, plain]) expect(m.pending).toHaveLength(0)
  })

  test("the same stop is planned once, however often the run is looked at", async () => {
    const { resume, pending } = await machine()
    await resume.check("run-1")
    expect(await resume.check("run-1")).toBeNull()
    expect(pending).toHaveLength(1)
  })

  test("a Codex build is planned from its usage-limit error", async () => {
    const { resume } = await machine({
      record: codexStop,
      current: run({ agent: "codex" }),
    })
    expect(await resume.check("run-1")).toMatchObject({
      agent: "codex",
      window: "5 hours",
      resetsAt: 1792598400000,
    })
  })

  test("a stop that names no reset time cannot be planned, but is held", async () => {
    const bare = claudeStop.replace(/"quotaLimits":\{[^}]*\},/, "")
    const { resume, pending, saved } = await machine({ record: bare })
    expect(await resume.check("run-1")).toMatchObject({
      state: "held",
      resetsAt: null,
      resumeAt: null,
    })
    expect(saved()).toMatchObject({ state: "held" })
    expect(pending).toHaveLength(0)
    expect(resume.stopped()).toHaveLength(1)
  })

  test("a held stop ends when the session moves on, or no longer counts once the run ends", async () => {
    const m = await machine({ enabled: false })
    await m.resume.check("run-1")
    m.state.run = run({ status: "stopped" })
    expect(m.resume.stopped()).toHaveLength(0)
    m.state.run = run()
    expect(m.resume.stopped()).toHaveLength(1)
    const typed = JSON.stringify({
      type: "user",
      uuid: "typed",
      timestamp: "2026-10-06T12:30:00.000Z",
      message: { role: "user", content: "go on" },
    })
    await m.mem.ctx.fs.append("/t/session.jsonl", `${typed}\n`)
    expect(await m.resume.check("run-1")).toBeNull()
    expect(m.saved()).toMatchObject({ state: "skipped" })
    expect(m.resume.stopped()).toHaveLength(0)
  })

  test("a Codex free-plan stop is planned from the time its message names", async () => {
    const at = "2026-11-11T09:00:00.000Z"
    const record = [
      JSON.stringify({
        timestamp: at,
        type: "event_msg",
        payload: {
          type: "token_count",
          rate_limits: {
            primary: { used_percent: 99.0, window_minutes: 43200, resets_at: 1796228580 },
          },
        },
      }),
      JSON.stringify({
        timestamp: at,
        type: "event_msg",
        payload: {
          type: "error",
          message:
            "You’ve hit your usage limit. Upgrade to Plus to continue using Codex (https://chatgpt.com/explore/plus), or try again at Dec 2nd, 2026 5:23 PM.",
          codex_error_info: "usage_limit_exceeded",
        },
      }),
    ].join("\n")
    const m = await machine({ record, current: run({ agent: "codex" }) })
    const entry = await m.resume.check("run-1")
    const resetsAt = new Date(2026, 11, 2, 17, 23).getTime()
    expect(entry).toMatchObject({ state: "scheduled", resetsAt })
    expect(m.resume.stopped()).toHaveLength(1)
  })
})

describe("when the reset comes", () => {
  async function planned(options: Parameters<typeof machine>[0] = {}) {
    const m = await machine(options)
    await m.resume.check("run-1")
    m.mem.clock.set(RESET + RESUME_AFTER_RESET_MS)
    return m
  }

  test("the agent is told to go on, once", async () => {
    const m = await planned()
    expect(await m.resume.fire("run-1")).toMatchObject({ state: "sent" })
    expect(m.state.sent).toEqual([{ run: "run-1", message: CONTINUE_MESSAGE }])
    expect(m.saved()).toMatchObject({ state: "sent" })
    expect(await m.resume.fire("run-1")).toBeNull()
    expect(m.state.sent).toHaveLength(1)
    expect(m.resume.scheduled()).toHaveLength(0)
  })

  test("a timer that ends before the reset (a window longer than a timer can wait) waits again", async () => {
    const m = await machine()
    await m.resume.check("run-1")
    m.mem.clock.set(RESET)
    expect(await m.resume.fire("run-1")).toBeNull()
    expect(m.state.sent).toEqual([])
    expect(m.resume.scheduled()).toHaveLength(1)
    expect(m.pending.at(-1)?.ms).toBe(RESUME_AFTER_RESET_MS)
  })

  test("the armed timer does it by itself", async () => {
    const m = await planned()
    m.pending[0]?.action()
    await until(() => m.state.sent.length === 1)
    expect(m.state.sent).toHaveLength(1)
  })

  test("nothing is sent when the person typed since: the record no longer ends in the refusal", async () => {
    const m = await planned()
    const typed = JSON.stringify({
      type: "user",
      uuid: "typed",
      timestamp: "2026-10-06T12:30:00.000Z",
      message: { role: "user", content: "wait" },
    })
    await m.mem.ctx.fs.append("/t/session.jsonl", `${typed}\n`)
    await m.resume.fire("run-1")
    expect(m.state.sent).toEqual([])
    expect(m.saved()).toMatchObject({ state: "skipped", reason: expect.stringContaining("wrote") })
  })

  test("nothing is sent when the session did anything since the stop", async () => {
    const m = await planned()
    m.state.run = run({ runEvents: [event(7, "PostToolUse"), event(8, "UserPromptSubmit")] })
    await m.resume.fire("run-1")
    expect(m.state.sent).toEqual([])
    expect(m.saved()).toMatchObject({
      state: "skipped",
      reason: expect.stringContaining("moved on"),
    })
  })

  test("a quiet session's own idle notification is not activity", async () => {
    const m = await planned()
    m.state.run = run({
      runEvents: [
        event(7, "PostToolUse"),
        event(8, "Notification", { notificationType: "idle_prompt" }),
      ],
    })
    await m.resume.fire("run-1")
    expect(m.state.sent).toHaveLength(1)
  })

  test("nothing is sent when the session is gone, restarted or the setting was turned off", async () => {
    const gone = await planned()
    gone.state.run = run({ status: "stopped" })
    await gone.resume.fire("run-1")
    const restarted = await planned()
    restarted.state.run = run({ generation: 2 })
    await restarted.resume.fire("run-1")
    const off = await planned()
    off.state.enabled = false
    await off.resume.fire("run-1")
    for (const m of [gone, restarted, off]) {
      expect(m.state.sent).toEqual([])
      expect(m.saved()).toMatchObject({ state: "skipped" })
    }
  })

  test("a session that cannot be reached is skipped, not retried", async () => {
    const m = await planned()
    m.state.failSend = true
    await m.resume.fire("run-1")
    expect(m.saved()).toMatchObject({
      state: "skipped",
      reason: expect.stringContaining("reached"),
    })
  })

  test("a reset that passed long ago is left alone", async () => {
    const m = await planned()
    m.mem.clock.set(RESET + RESUME_AFTER_RESET_MS + LATE_MS + 1)
    await m.resume.fire("run-1")
    expect(m.state.sent).toEqual([])
    expect(m.saved()).toMatchObject({ state: "skipped" })
  })
})

describe("cancelling and starting again", () => {
  test("cancelled on the task, it is never sent, and the same stop is not planned again", async () => {
    const m = await machine()
    await m.resume.check("run-1")
    expect(await m.resume.cancel("run-1")).toBe(true)
    expect(m.pending).toHaveLength(0)
    expect(m.saved()).toMatchObject({ state: "cancelled" })
    m.mem.clock.set(RESET + RESUME_AFTER_RESET_MS)
    expect(await m.resume.fire("run-1")).toBeNull()
    expect(await m.resume.check("run-1")).toBeNull()
    expect(m.state.sent).toEqual([])
    expect(await m.resume.cancel("run-1")).toBe(false)
  })

  test("a server that restarts arms the plan the last one kept", async () => {
    const m = await machine()
    await m.resume.check("run-1")
    const again = new LimitResume(m.mem.ctx, {
      readRun: () => m.state.run,
      listRuns: () => [m.state.run],
      transcript: () => "/t/session.jsonl",
      send: async (target, message) => {
        m.state.sent.push({ run: target.id, message })
      },
      enabled: async () => true,
      timers: fakeTimers().timers,
    })
    await again.start()
    expect(again.scheduled()).toHaveLength(1)
    m.mem.clock.set(RESET + RESUME_AFTER_RESET_MS)
    await again.fire("run-1")
    expect(m.state.sent).toHaveLength(1)
  })

  test("a run is looked at once its events have been quiet, and each event starts the wait again", async () => {
    const m = await machine()
    m.resume.observe("run-1")
    m.resume.observe("run-1")
    m.resume.observe("run-1")
    expect(m.pending).toHaveLength(1)
    expect(m.pending[0]?.ms).toBe(QUIET_MS)
    m.pending[0]?.action()
    await until(() => m.resume.scheduled().length === 1)
    expect(m.resume.scheduled()).toHaveLength(1)
  })

  test("dispose leaves no timer", async () => {
    const m = await machine()
    await m.resume.check("run-1")
    m.resume.observe("run-1")
    m.resume.dispose()
    expect(m.pending).toHaveLength(0)
  })
})

describe("settledSequence", () => {
  test("ignores the idle notification, a subagent's end and compacting behind the last real event", () => {
    const events = [
      event(3, "Stop"),
      event(4, "Notification", { notificationType: "idle_prompt" }),
      event(5, "SubagentStop"),
      event(6, "SessionStart"),
    ]
    expect(settledSequence(run({ runEvents: events }))).toBe(3)
    expect(settledSequence(run({ runEvents: [] }))).toBe(0)
  })
})
