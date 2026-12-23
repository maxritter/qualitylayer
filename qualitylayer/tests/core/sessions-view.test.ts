// What Settings › Sessions reads and decides: the memory of a host's process tree, which sessions
// count as idle (and why a blocking state keeps one), the view's rows, and the deadline of
// `sessions.idleStop` on a fake clock. Stopping a real host is tests/e2e/sessions-idle-stop.test.ts.

import { expect, test } from "bun:test"
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { RunRecord } from "../../src/core/run/contracts.ts"
import { IDLE_STOP_MS, IdleDeadline, SETTLE_MS } from "../../src/core/run/idle-deadline.ts"
import { createRun, updateRun } from "../../src/core/run/registry.ts"
import {
  MemoryTable,
  type ProcessMemory,
  parsePsMemory,
  sessionsView,
  sessionVerdict,
  stopIfIdle,
  treeBytes,
} from "../../src/core/run/sessions-view.ts"
import { keyOf } from "../../src/core/task/binding.ts"
import { parseWindowsMemory } from "../../src/core/windows-processes.ts"
import { realCtx } from "../../src/ctx.ts"
import { startIdleDeadline } from "../../src/server/agent-sessions.ts"
import { Hub } from "../../src/server/watch.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { withGh, writePullRequest } from "../helpers/watchedPr.ts"

const KIB = 1024
const MB = 1024 * KIB

const PS = `  PID  PPID    RSS
    1     0   9000
  100     1  50000
  101   100  20000
  102   101   3000
  103   100    400
  200     1  70000
  201   200   1000
`

test("a ps table is read in KiB and bad lines are dropped", () => {
  const rows = parsePsMemory(PS)
  expect(rows).toHaveLength(7)
  expect(rows[1]).toEqual({ pid: 100, ppid: 1, bytes: 50000 * KIB })
  expect(parsePsMemory("not a table\n\n 5 x 7\n")).toEqual([])
})

test("a host's memory is the host and every descendant, each once, and nothing else", () => {
  const rows = parsePsMemory(PS)
  expect(treeBytes(rows, 100)).toBe((50000 + 20000 + 3000 + 400) * KIB)
  expect(treeBytes(rows, 102)).toBe(3000 * KIB)
  expect(treeBytes(rows, 999)).toBeNull()
  // A table that loops back must not count a process twice or never finish.
  const loop: ProcessMemory[] = [
    { pid: 10, ppid: 12, bytes: 1 },
    { pid: 11, ppid: 10, bytes: 2 },
    { pid: 12, ppid: 11, bytes: 4 },
  ]
  expect(treeBytes(loop, 10)).toBe(7)
})

test("the Windows process query's rows are checked, and a lone process is one row", () => {
  expect(parseWindowsMemory('[{"pid":4,"ppid":0,"bytes":1000},{"pid":"x"}]')).toEqual([
    { pid: 4, ppid: 0, bytes: 1000 },
  ])
  expect(parseWindowsMemory('{"pid":4,"ppid":0,"bytes":1000}')).toEqual([
    { pid: 4, ppid: 0, bytes: 1000 },
  ])
  expect(parseWindowsMemory("not json")).toBeNull()
})

test.skipIf(process.platform === "win32")(
  "a real tree of processes is summed from one ps read",
  async () => {
    const parent = Bun.spawn(["sh", "-c", "sleep 30 & sleep 30 & wait"], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    })
    const read = () =>
      parsePsMemory(Bun.spawnSync(["ps", "-axo", "pid=,ppid=,rss="]).stdout.toString())
    let children: ProcessMemory[] = []
    try {
      const end = Date.now() + 20_000
      while (children.length < 2 && Date.now() < end) {
        await Bun.sleep(20)
        children = read().filter((row) => row.ppid === parent.pid)
      }
      expect(children).toHaveLength(2)
      const rows = read()
      const own = rows.find((row) => row.pid === parent.pid)
      if (!own) throw new Error("the parent is not in the table")
      const expected = own.bytes + children.reduce((sum, child) => sum + child.bytes, 0)
      const sum = treeBytes(rows, parent.pid)
      expect(sum).toBeGreaterThan(0)
      // The same processes can grow between two reads; the tree is the parent and its two children.
      expect(Math.abs((sum ?? 0) - expected)).toBeLessThan(4 * MB)
    } finally {
      for (const child of children) process.kill(child.pid)
      parent.kill()
      await parent.exited
    }
  },
)

test("the process table is read once for a few seconds, then again", () => {
  let reads = 0
  const table = new MemoryTable(() => {
    reads++
    return []
  }, 5000)
  table.rows(1000)
  table.rows(5999)
  expect(reads).toBe(1)
  table.rows(6000)
  expect(reads).toBe(2)
  table.drop()
  table.rows(6001)
  expect(reads).toBe(3)
})

const identity = { pid: 1, processStart: "fixture", pidDomain: "posix", knownBy: "lead" } as const

async function fixture() {
  const repo = await tmpRepo()
  const home = repo.env.QUALITYLAYER_HOME as string
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const made = createRun(home, {
    agent: "codex",
    cwd: repo.repo,
    purpose: { kind: "terminal" },
    idempotencyKey: "sessions-fixture",
  })
  const dir = join(repo.home, ".codex", "sessions", "2026", "10", "21")
  mkdirSync(dir, { recursive: true })
  const transcript = join(dir, "rollout-fixture-fixture-native.jsonl")
  writeFileSync(transcript, "{}\n")
  const stopAt = new Date(Date.now() - 5 * 3_600_000).toISOString()
  const settled: Partial<RunRecord> = {
    status: "running",
    nativeSession: "fixture-native",
    firstPromptAt: stopAt,
    lastPrompt: { generation: made.generation, sequence: 1 },
    runEvents: [
      {
        generation: made.generation,
        sequence: 2,
        at: stopAt,
        nativeSession: "fixture-native",
        event: "Stop",
        caller: identity,
        lead: true,
        accepted: true,
      },
    ],
  }
  const run = updateRun(home, made.id, made.generation, settled)
  const runtime = join(home, "task-runtime")
  mkdirSync(runtime)
  return { repo, home, ctx, run, runtime, transcript }
}

test("only a settled turn with nothing open is idle, and every blocking state says what it is", async () => {
  const f = await fixture()
  try {
    expect(await sessionVerdict(f.ctx, f.run)).toEqual({ state: "idle", idle: true })
    const bound = { ...f.run, taskRuntimeDir: f.runtime }
    const blockers: [string, Record<string, unknown>][] = [
      ["gate.json", { decision: "pending", target: "03-plan.md" }],
      ["question.json", { id: "q1", question: "Choose", asked: Date.now(), choices: [] }],
      ["needs.json", { needs: [{ state: "open", waiting: Date.now() }] }],
    ]
    for (const [name, content] of blockers) {
      const path = join(f.runtime, name)
      writeFileSync(path, JSON.stringify(content))
      expect(await sessionVerdict(f.ctx, bound)).toEqual({ state: "needs-you", idle: false })
      expect(await stopIfIdle(f.ctx, bound)).toBeNull()
      unlinkSync(path)
    }
    expect(await sessionVerdict(f.ctx, bound)).toEqual({ state: "idle", idle: true })
    // A helper of the session that has not ended keeps it working, not waiting for a person.
    const helpers = join(f.runtime, "live", keyOf("fixture-native"), "agents")
    mkdirSync(helpers, { recursive: true })
    writeFileSync(
      join(helpers, "reviewer.json"),
      JSON.stringify({
        id: "reviewer",
        words: "reading",
        started: Date.now() - 1000,
        stopped: null,
      }),
    )
    const working = { ...bound, firstPromptAt: new Date(Date.now() - 60_000).toISOString() }
    expect(await sessionVerdict(f.ctx, working)).toEqual({ state: "working", idle: false })
    expect(await stopIfIdle(f.ctx, working)).toBeNull()
  } finally {
    f.repo.cleanup()
  }
})

test("an open turn, a wait for the person and a missing transcript each keep the session", async () => {
  const f = await fixture()
  try {
    const stop = f.run.runEvents?.[0]
    if (!stop) throw new Error("fixture has no Stop")
    const typing = {
      ...f.run,
      runEvents: [stop, { ...stop, sequence: 3, event: "TerminalInput", lead: false }],
    }
    expect(await sessionVerdict(f.ctx, typing)).toEqual({ state: "working", idle: false })
    expect(await stopIfIdle(f.ctx, typing)).toBeNull()
    const prompted = {
      ...f.run,
      runEvents: [{ ...stop, event: "UserPromptSubmit", accepted: false }],
    }
    expect(await stopIfIdle(f.ctx, prompted)).toBeNull()
    const waiting = { ...f.run, waitSince: new Date(Date.now() - 60_000).toISOString() }
    expect(await sessionVerdict(f.ctx, waiting)).toEqual({ state: "needs-you", idle: false })
    expect(await stopIfIdle(f.ctx, waiting)).toBeNull()
    unlinkSync(f.transcript)
    const lost = f.run
    expect(await sessionVerdict(f.ctx, lost)).toEqual({
      state: "idle",
      idle: false,
      keptOpen:
        "Its conversation record is not on this computer, so a stopped session could not be resumed.",
    })
    expect(await stopIfIdle(f.ctx, lost)).toBeNull()
    expect(await stopIfIdle(f.ctx, { ...f.run, agent: "other" })).toBeNull()
  } finally {
    f.repo.cleanup()
  }
})

test("the view lists running sessions with memory, a total and the idle count", async () => {
  const f = await fixture()
  try {
    updateRun(f.home, f.run.id, f.run.generation, {
      host: { ...identity, pid: 100, knownBy: "host" },
    })
    const second = createRun(f.home, {
      agent: "claude-code",
      cwd: f.repo.repo,
      purpose: { kind: "terminal" },
      idempotencyKey: "sessions-second",
    })
    updateRun(f.home, second.id, second.generation, {
      status: "running",
      host: { ...identity, pid: 200, knownBy: "host" },
    })
    const shell = createRun(f.home, {
      agent: "claude-code",
      cwd: f.repo.repo,
      purpose: { kind: "terminal", shell: true },
      idempotencyKey: "sessions-shell",
    })
    updateRun(f.home, shell.id, shell.generation, { status: "running" })
    const stopped = createRun(f.home, {
      agent: "claude-code",
      cwd: f.repo.repo,
      purpose: { kind: "terminal" },
      idempotencyKey: "sessions-stopped",
    })
    updateRun(f.home, stopped.id, stopped.generation, { status: "stopped" })
    const view = await sessionsView(
      f.ctx,
      async (run) => ({
        task: `for ${run.agent}`,
        taskId: null,
        project: { id: "web", name: "Web" },
        step: null,
      }),
      new MemoryTable(() => parsePsMemory(PS)),
    )
    expect(view.sessions.map((row) => row.run)).toEqual([f.run.id, second.id])
    const [first, other] = view.sessions
    expect(first).toMatchObject({
      agent: "codex",
      task: "for codex",
      project: { id: "web", name: "Web" },
      state: "idle",
      words: "Idle",
      idle: true,
      memoryBytes: (50000 + 20000 + 3000 + 400) * KIB,
    })
    expect(first?.lastTurnAt).toBe(Date.parse(f.run.runEvents?.[0]?.at ?? ""))
    expect(other).toMatchObject({
      agent: "claude-code",
      state: "working",
      idle: false,
      lastTurnAt: null,
    })
    expect(other?.memoryBytes).toBe((70000 + 1000) * KIB)
    expect(view.totalBytes).toBe((50000 + 20000 + 3000 + 400 + 70000 + 1000) * KIB)
    expect(view.idleCount).toBe(1)
  } finally {
    f.repo.cleanup()
  }
})

test("a settled session that cannot be stopped says why, and a stoppable or working one says nothing", async () => {
  const f = await fixture()
  try {
    const describe = async () => ({ task: "T", taskId: null, project: null, step: null })
    const table = new MemoryTable(() => parsePsMemory(PS))
    const before = await sessionsView(f.ctx, describe, table)
    expect(before.sessions[0]).toMatchObject({ words: "Idle", idle: true, keptOpen: null })
    unlinkSync(f.transcript)
    const after = await sessionsView(f.ctx, describe, table)
    expect(after.sessions[0]).toMatchObject({
      state: "idle",
      words: "Idle · kept open",
      idle: false,
      keptOpen: expect.stringContaining("conversation record"),
    })
    expect(after.idleCount).toBe(0)
  } finally {
    f.repo.cleanup()
  }
})

test("a session whose host is not in the process table has no memory figure", async () => {
  const f = await fixture()
  try {
    updateRun(f.home, f.run.id, f.run.generation, {
      host: { ...identity, pid: 31337, knownBy: "host" },
    })
    const none = async () => ({ task: "t", taskId: null, project: null, step: null })
    const view = await sessionsView(f.ctx, none, new MemoryTable(() => parsePsMemory(PS)))
    expect(view.sessions[0]?.memoryBytes).toBeNull()
    expect(view.totalBytes).toBe(0)
    const unreadable = await sessionsView(f.ctx, none, new MemoryTable(() => null))
    expect(unreadable.sessions[0]?.memoryBytes).toBeNull()
  } finally {
    f.repo.cleanup()
  }
})

test("a working session says which slice of the build it is on, read only for a working one", async () => {
  const f = await fixture()
  try {
    const second = createRun(f.home, {
      agent: "claude-code",
      cwd: f.repo.repo,
      purpose: { kind: "terminal" },
      idempotencyKey: "sessions-slice",
    })
    updateRun(f.home, second.id, second.generation, {
      status: "running",
      host: { ...identity, pid: 200, knownBy: "host" },
    })
    const asked: string[] = []
    const view = await sessionsView(
      f.ctx,
      async (run) => ({
        task: `for ${run.agent}`,
        taskId: "t",
        project: null,
        step: "Implement",
        slice: async () => {
          asked.push(run.id)
          return { at: 6, of: 11 }
        },
      }),
      new MemoryTable(() => parsePsMemory(PS)),
    )
    const idle = view.sessions.find((row) => row.run === f.run.id)
    const working = view.sessions.find((row) => row.run === second.id)
    expect(working?.words).toBe("Working · slice 6 of 11")
    expect(idle?.words).toBe("Idle")
    expect(asked).toEqual([second.id])
  } finally {
    f.repo.cleanup()
  }
})

test("a working session without build progress, or whose progress cannot be read, says only Working", async () => {
  const f = await fixture()
  try {
    updateRun(f.home, f.run.id, f.run.generation, {
      host: { ...identity, pid: 100, knownBy: "host" },
    })
    const second = createRun(f.home, {
      agent: "claude-code",
      cwd: f.repo.repo,
      purpose: { kind: "terminal" },
      idempotencyKey: "sessions-slice-none",
    })
    updateRun(f.home, second.id, second.generation, { status: "running" })
    for (const slice of [async () => null, async () => Promise.reject(new Error("unreadable"))]) {
      const view = await sessionsView(
        f.ctx,
        async () => ({ task: "t", taskId: "t", project: null, step: null, slice }),
        new MemoryTable(() => parsePsMemory(PS)),
      )
      expect(view.sessions.find((row) => row.run === second.id)?.words).toBe("Working")
    }
  } finally {
    f.repo.cleanup()
  }
})

// A fake clock: timers run when the test moves time, never on their own.
function clock(start = Date.parse("2026-10-21T08:00:00Z")) {
  let now = start
  const timers = new Map<number, { at: number; action: () => void }>()
  let next = 1
  return {
    now: () => now,
    timers: {
      set: (ms: number, action: () => void) => {
        timers.set(next, { at: now + ms, action })
        return next++
      },
      clear: (handle: unknown) => {
        timers.delete(handle as number)
      },
    },
    pending: () => timers.size,
    async advance(ms: number) {
      const end = now + ms
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.at <= end)
          .sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        timers.delete(due[0])
        now = Math.max(now, due[1].at)
        due[1].action()
        // The deadline reads the setting and the record before it acts.
        for (let i = 0; i < 20; i++) await Promise.resolve()
      }
      now = end
    },
  }
}

function idleRun(at: number, patch: Partial<RunRecord> = {}): RunRecord {
  return {
    id: "run-1",
    agent: "claude-code",
    cwd: "/repo",
    purpose: { kind: "terminal" },
    generation: 1,
    status: "running",
    startedAt: new Date(at).toISOString(),
    updatedAt: new Date(at).toISOString(),
    idempotencyKey: "deadline",
    startPhase: "ready",
    nativeSession: "native",
    lastPrompt: { generation: 1, sequence: 1 },
    runEvents: [
      {
        generation: 1,
        sequence: 2,
        at: new Date(at).toISOString(),
        nativeSession: "native",
        event: "Stop",
        caller: identity,
        lead: true,
        accepted: true,
      },
    ],
    ...patch,
  }
}

function deadline(
  c: ReturnType<typeof clock>,
  run: () => RunRecord | null,
  period: () => number | undefined,
) {
  const stops: string[] = []
  let changed = 0
  const watch = new IdleDeadline({
    readRun: () => run(),
    listRuns: () => [run()].filter((row) => row !== null),
    period: async () => period(),
    stop: async (row) => {
      stops.push(row.id)
      return { run: row.id, generation: row.generation, stopped: true }
    },
    now: c.now,
    timers: c.timers,
    changed: () => {
      changed++
    },
  })
  return { watch, stops, changed: () => changed }
}

test("an idle session is stopped once the chosen period has passed since its last event, not before", async () => {
  const c = clock()
  const run = idleRun(c.now())
  const d = deadline(
    c,
    () => run,
    () => IDLE_STOP_MS["2h"],
  )
  d.watch.observe(run.id)
  await c.advance(SETTLE_MS)
  await c.advance(IDLE_STOP_MS["2h"] - SETTLE_MS - 1)
  expect(d.stops).toEqual([])
  await c.advance(1)
  expect(d.stops).toEqual(["run-1"])
  expect(d.changed()).toBe(1)
  await c.advance(IDLE_STOP_MS["24h"])
  expect(d.stops).toEqual(["run-1"])
  d.watch.dispose()
})

test("each period of the setting is its own deadline and Never has none", async () => {
  for (const [period, ms] of [
    ["2h", 2 * 3_600_000],
    ["8h", 8 * 3_600_000],
    ["24h", 24 * 3_600_000],
  ] as const) {
    const c = clock()
    const run = idleRun(c.now())
    const d = deadline(
      c,
      () => run,
      () => IDLE_STOP_MS[period],
    )
    d.watch.observe(run.id)
    await c.advance(ms - 1)
    expect(d.stops).toEqual([])
    await c.advance(1)
    expect(d.stops).toEqual(["run-1"])
    d.watch.dispose()
  }
  const c = clock()
  const run = idleRun(c.now())
  const never = deadline(
    c,
    () => run,
    () => undefined,
  )
  never.watch.observe(run.id)
  await c.advance(IDLE_STOP_MS["24h"] * 3)
  expect(never.stops).toEqual([])
  expect(c.pending()).toBe(0)
})

test("a new event moves the deadline, and activity ends it", async () => {
  const c = clock()
  let run: RunRecord | null = idleRun(c.now())
  const d = deadline(
    c,
    () => run,
    () => IDLE_STOP_MS["2h"],
  )
  d.watch.observe("run-1")
  await c.advance(3_600_000)
  // The agent finished another turn an hour later: the two hours count from there.
  run = idleRun(c.now())
  d.watch.observe("run-1")
  await c.advance(IDLE_STOP_MS["2h"] - 1)
  expect(d.stops).toEqual([])
  await c.advance(1)
  expect(d.stops).toEqual(["run-1"])
  // The person types in the window: the session is no longer idle and has no deadline.
  const typing = idleRun(c.now())
  const last = typing.runEvents?.[0]
  if (!last) throw new Error("no event")
  run = {
    ...typing,
    runEvents: [last, { ...last, sequence: 3, event: "TerminalInput", lead: false }],
  }
  d.stops.length = 0
  d.watch.observe("run-1")
  await c.advance(IDLE_STOP_MS["24h"])
  expect(d.stops).toEqual([])
  expect(c.pending()).toBe(0)
  d.watch.dispose()
})

test("a longer period chosen later is honoured and a stopped or removed run is forgotten", async () => {
  const c = clock()
  let period = IDLE_STOP_MS["2h"]
  let run: RunRecord | null = idleRun(c.now())
  const d = deadline(
    c,
    () => run,
    () => period,
  )
  d.watch.observe("run-1")
  await c.advance(SETTLE_MS)
  period = IDLE_STOP_MS["8h"]
  await c.advance(IDLE_STOP_MS["2h"])
  expect(d.stops).toEqual([])
  await c.advance(IDLE_STOP_MS["8h"] - IDLE_STOP_MS["2h"])
  expect(d.stops).toEqual(["run-1"])
  d.stops.length = 0
  run = idleRun(c.now(), { status: "stopped" })
  d.watch.observe("run-1")
  await c.advance(IDLE_STOP_MS["24h"])
  expect(d.stops).toEqual([])
  run = null
  d.watch.observe("run-1")
  await c.advance(IDLE_STOP_MS["24h"])
  expect(d.stops).toEqual([])
  expect(c.pending()).toBe(0)
})

test("start looks at every running session and dispose leaves no timer", async () => {
  const c = clock()
  const run = idleRun(c.now() - 3 * 3_600_000)
  const d = deadline(
    c,
    () => run,
    () => IDLE_STOP_MS["2h"],
  )
  d.watch.start()
  expect(c.pending()).toBe(1)
  // Already past its deadline when the server starts: it is stopped as soon as the record is quiet.
  await c.advance(SETTLE_MS)
  expect(d.stops).toEqual(["run-1"])
  d.watch.observe("run-1")
  expect(c.pending()).toBe(1)
  d.watch.dispose()
  expect(c.pending()).toBe(0)
  d.watch.observe("run-1")
  expect(c.pending()).toBe(0)
})

test("a session that was blocked at its deadline is not reported stopped", async () => {
  const c = clock()
  const run = idleRun(c.now())
  let changed = 0
  const watch = new IdleDeadline({
    readRun: () => run,
    listRuns: () => [run],
    period: async () => IDLE_STOP_MS["2h"],
    stop: async () => null,
    now: c.now,
    timers: c.timers,
    changed: () => {
      changed++
    },
  })
  watch.observe("run-1")
  await c.advance(IDLE_STOP_MS["2h"])
  expect(changed).toBe(0)
  expect(c.pending()).toBe(0)
  watch.dispose()
})

test("the server looks at a session when its run files change, and stops looking when it ends", async () => {
  const c = clock()
  const run = idleRun(c.now())
  const d = deadline(
    c,
    () => run,
    () => IDLE_STOP_MS["2h"],
  )
  const hub = new Hub()
  const end = startIdleDeadline(d.watch, hub)
  await c.advance(SETTLE_MS)
  await c.advance(IDLE_STOP_MS["2h"])
  expect(d.stops).toEqual(["run-1"])
  d.stops.length = 0
  hub.publish({ type: "task-changed", path: "/home/runs/run-1/run.json" })
  hub.publish({ type: "run-changed" })
  expect(c.pending()).toBe(0)
  hub.publish({ type: "run-changed", path: "/home/runs/run-1/run.json" })
  expect(c.pending()).toBe(1)
  end()
  expect(c.pending()).toBe(0)
  hub.publish({ type: "run-changed", path: "/home/runs/run-1/run.json" })
  expect(c.pending()).toBe(0)
})

// A pull request that is watched keeps no session alive: the wake-up resumes a stopped one instead.
test("an open, watched pull request does not keep a session from Stop idle or the idleStop deadline", async () => {
  const f = await fixture()
  try {
    const ctx = realCtx({ env: withGh(f.repo.root, f.repo.env), cwd: f.repo.repo })
    writePullRequest(f.runtime, "open")
    const run = updateRun(f.home, f.run.id, f.run.generation, { taskRuntimeDir: f.runtime })
    expect(await sessionVerdict(ctx, run)).toEqual({ state: "idle", idle: true })
    const describe = async () => ({ task: "T", taskId: null, project: null, step: null })
    const view = await sessionsView(ctx, describe, new MemoryTable(() => parsePsMemory(PS)))
    expect(view.sessions[0]).toMatchObject({ words: "Idle", idle: true, keptOpen: null })
    expect(view.idleCount).toBe(1)
    // Stop idle reaches the host (this fixture has none), where a kept session would return null.
    expect(await stopIfIdle(ctx, run)).toMatchObject({ reason: "Its host does not answer" })
    // So does the deadline: the 2 h period is long past for a last event five hours ago.
    const c = clock(Date.now())
    const reached: unknown[] = []
    const watch = new IdleDeadline({
      readRun: () => run,
      listRuns: () => [run],
      period: async () => IDLE_STOP_MS["2h"],
      stop: async (row) => {
        const outcome = await stopIfIdle(ctx, row)
        reached.push(outcome)
        return outcome
      },
      now: c.now,
      timers: c.timers,
    })
    watch.observe(run.id)
    await c.advance(SETTLE_MS + 1)
    const end = Date.now() + 20_000
    while (reached.length === 0 && Date.now() < end) await Bun.sleep(10)
    expect(reached[0]).toMatchObject({ reason: "Its host does not answer" })
    watch.dispose()
  } finally {
    f.repo.cleanup()
  }
})
