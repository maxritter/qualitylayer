// The server's own budget: when it backs off, when it recovers, what it logs, and how the page's
// events and the polls stretch. The decision is pure; the guard is driven with a fake clock and
// fake counters, so no test waits 30 seconds.

import { expect, spyOn, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { realCtx } from "../../src/ctx.ts"
import { docCache } from "../../src/server/doc-cache.ts"
import { cachingGit } from "../../src/server/git-cache.ts"
import {
  cachePullRequest,
  dropPullRequestCache,
  pullRequestCacheSize,
} from "../../src/server/pull-request-poll.ts"
import {
  BUDGET,
  CALM_SAMPLES,
  createGuard,
  type GuardDeps,
  type GuardState,
  isCalm,
  judge,
  LOG_GAP_MS,
  MAX_LEVEL,
  mayLog,
  OVER_SAMPLES,
  overBudget,
  Pace,
  SAMPLE_MS,
  type Sample,
  SERVER_LOG,
  START_STATE,
  startResourceGuard,
  stretchOf,
} from "../../src/server/resource-guard.ts"
import { holdsOpen, TUNING, tuningFor } from "../../src/server/serve.ts"

const idle: Sample = { cpuPercent: 0.2, rssBytes: 120 * 1024 ** 2, gitPerMinute: 0 }
const busy: Sample = { ...idle, cpuPercent: 90 }
const between: Sample = { ...idle, cpuPercent: BUDGET.cpuPercent * 0.8 }

const run = (samples: Sample[], from: GuardState = START_STATE) => {
  let state = from
  const changes: (string | null)[] = []
  for (const sample of samples) {
    const verdict = judge(state, sample)
    state = verdict.state
    changes.push(verdict.change)
  }
  return { state, changes }
}

test("each limit names itself when it is crossed, and an idle server crosses none", () => {
  expect(overBudget(idle)).toEqual([])
  expect(overBudget({ ...idle, cpuPercent: BUDGET.cpuPercent + 1 })).toEqual(["cpu"])
  expect(overBudget({ ...idle, rssBytes: BUDGET.rssBytes + 1 })).toEqual(["memory"])
  expect(overBudget({ ...idle, gitPerMinute: BUDGET.gitPerMinute + 1 })).toEqual(["git"])
  expect(overBudget({ cpuPercent: 100, rssBytes: 4 * 1024 ** 3, gitPerMinute: 12_000 })).toEqual([
    "cpu",
    "memory",
    "git",
  ])
})

test("one busy sample is not enough; several in a row back the server off one level", () => {
  const { state, changes } = run(Array(OVER_SAMPLES - 1).fill(busy))
  expect(changes.every((c) => c === null)).toBe(true)
  expect(state.level).toBe(0)
  const next = run([busy], state)
  expect(next.changes).toEqual(["back-off"])
  expect(next.state.level).toBe(1)
})

test("a sample inside the budget breaks a run of busy ones", () => {
  const { state } = run([busy, busy, idle, busy, busy])
  expect(state.level).toBe(0)
  const between2 = run([busy, busy, between, busy, busy])
  expect(between2.state.level).toBe(0)
})

test("it keeps backing off while over, up to the top level, and stays there", () => {
  const { state, changes } = run(Array(OVER_SAMPLES * (MAX_LEVEL + 3)).fill(busy))
  expect(state.level).toBe(MAX_LEVEL)
  expect(changes.filter((c) => c === "back-off").length).toBe(MAX_LEVEL)
})

test("it recovers one level at a time once calm for several samples, not when merely under", () => {
  const backed = run(Array(OVER_SAMPLES * 2).fill(busy)).state
  expect(backed.level).toBe(2)
  // Under the limit but not well under it: the level stands, so a back-off that works does not flap.
  expect(isCalm(between)).toBe(false)
  expect(run(Array(10).fill(between), backed).state.level).toBe(2)
  const calm = run(Array(CALM_SAMPLES).fill(idle), backed)
  expect(calm.changes.at(-1)).toBe("recover")
  expect(calm.state.level).toBe(1)
  expect(run(Array(CALM_SAMPLES * 2).fill(idle), backed).state.level).toBe(0)
})

test("the stretch doubles with each level", () => {
  expect([0, 1, 2, 3, 9].map(stretchOf)).toEqual([1, 2, 4, 8, 8])
})

test("a line is written at most once in the gap", () => {
  expect(mayLog(1_000, null)).toBe(true)
  expect(mayLog(1_000 + LOG_GAP_MS - 1, 1_000)).toBe(false)
  expect(mayLog(1_000 + LOG_GAP_MS, 1_000)).toBe(true)
})

/** A guard on a fake clock whose process uses the given share of a core and starts git at the given rate. */
function fixture() {
  let now = 1_000_000
  let cpuMicros = 0
  let spawns = 0
  let rss = 100 * 1024 ** 2
  const lines: string[] = []
  let dropped = 0
  const deps: GuardDeps = {
    now: () => now,
    cpuMicros: () => cpuMicros,
    rssBytes: () => rss,
    gitSpawns: () => spawns,
    dropCaches: () => {
      dropped++
    },
    log: (line) => {
      lines.push(line)
    },
  }
  const pace = new Pace()
  const guard = createGuard(deps, pace)
  return {
    pace,
    guard,
    lines,
    dropped: () => dropped,
    /** One sample period in which the process used `cpuPercent` of a core and started `git` processes. */
    period(cpuPercent: number, git = 0, memory = rss) {
      now += SAMPLE_MS
      cpuMicros += (cpuPercent / 100) * SAMPLE_MS * 1000
      spawns += git
      rss = memory
      return guard.tick()
    },
  }
}

test("the guard measures CPU, memory and git from the counters, and slows the pace", () => {
  const f = fixture()
  for (let i = 0; i < OVER_SAMPLES; i++) f.period(80)
  expect(f.guard.state.level).toBe(1)
  expect(f.pace.factor).toBe(2)
  expect(f.dropped()).toBe(1)
  expect(f.lines.length).toBe(1)
  expect(f.lines[0]).toContain("backing off")
  expect(f.lines[0]).toContain("cpu 80%")
  expect(f.lines[0]).toContain("over: cpu")
})

test("git processes and memory count as well, and the log line is rate limited", () => {
  const f = fixture()
  // 1,500 processes in a 30 second sample is 3,000 a minute.
  for (let i = 0; i < OVER_SAMPLES; i++) f.period(1, 1_500)
  expect(f.lines[0]).toContain("over: git")
  for (let i = 0; i < OVER_SAMPLES; i++) f.period(1, 1_500, 2 * 1024 ** 3)
  expect(f.guard.state.level).toBe(2)
  expect(f.pace.factor).toBe(4)
  // The second change came inside the gap: the state moved, the log did not grow.
  expect(f.lines.length).toBe(1)
})

test("calm samples bring the pace back, and the line says so only of a back-off it reported", () => {
  const f = fixture()
  for (let i = 0; i < OVER_SAMPLES; i++) f.period(80)
  for (let i = 0; i < CALM_SAMPLES; i++) f.period(0.5)
  expect(f.guard.state.level).toBe(0)
  expect(f.pace.factor).toBe(1)
  expect(f.lines.length).toBe(2)
  expect(f.lines[1]).toContain("back to normal")
})

test("a back-off the log gap held back is not followed by a step back in the log", () => {
  const f = fixture()
  for (let i = 0; i < OVER_SAMPLES; i++) f.period(80)
  for (let i = 0; i < CALM_SAMPLES; i++) f.period(0.5)
  expect(f.lines.length).toBe(2)
  // Again inside the gap: the state changes both ways, and the log stays as it was.
  for (let i = 0; i < OVER_SAMPLES; i++) f.period(80)
  expect(f.guard.state.level).toBe(1)
  for (let i = 0; i < CALM_SAMPLES; i++) f.period(0.5)
  expect(f.guard.state.level).toBe(0)
  expect(f.lines.length).toBe(2)
})

test("an idle server never changes its pace, writes nothing and drops nothing", () => {
  const f = fixture()
  for (let i = 0; i < 100; i++) f.period(0.3, 0)
  expect(f.pace.factor).toBe(1)
  expect(f.lines).toEqual([])
  expect(f.dropped()).toBe(0)
})

test("a tick that follows at once has nothing to measure", () => {
  const f = fixture()
  expect(f.guard.tick()).toBeNull()
})

test("a memoryPressure event empties the git, document and pull-request caches and writes one line", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-pressure-"))
  const ctx = realCtx({ env: { HOME: root, QUALITYLAYER_HOME: join(root, "home") } })
  const file = join(root, "doc.md")
  writeFileSync(file, "# kept\n")
  await docCache.read(ctx, file, "text", (text) => text)
  cachePullRequest("/repo/task", null, 1)
  let gitDrops = 0
  const git = cachingGit(ctx)
  const dropGit = git.dropCaches
  git.dropCaches = () => {
    gitDrops++
    dropGit()
  }
  expect(docCache.size).toBe(1)
  expect(pullRequestCacheSize()).toBe(1)
  const stop = startResourceGuard(ctx, git, new Pace(), { dropOnMemoryPressure: true })
  const errors = console.error
  console.error = () => {}
  try {
    process.emit("memoryPressure", "warning")
  } finally {
    console.error = errors
    stop()
  }
  expect(docCache.size).toBe(0)
  expect(pullRequestCacheSize()).toBe(0)
  expect(gitDrops).toBe(1)
  const lines = readFileSync(join(root, "home", SERVER_LOG), "utf8")
    .trim()
    .split("\n")
  expect(lines.length).toBe(1)
  expect(lines[0]).toContain("memory pressure (warning)")
  // Stopped, the guard no longer listens.
  process.emit("memoryPressure", "critical")
  expect(gitDrops).toBe(1)
  rmSync(root, { recursive: true, force: true })
})

test("with dropOnMemoryPressure off, a memoryPressure event drops nothing", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-pressure-"))
  const ctx = realCtx({ env: { HOME: root, QUALITYLAYER_HOME: join(root, "home") } })
  cachePullRequest("/repo/task", null, 1)
  const stop = startResourceGuard(ctx, cachingGit(ctx), new Pace(), { dropOnMemoryPressure: false })
  try {
    process.emit("memoryPressure", "warning")
    expect(pullRequestCacheSize()).toBe(1)
  } finally {
    stop()
    dropPullRequestCache()
    rmSync(root, { recursive: true, force: true })
  }
})

test("a stopped guard keeps no timer", () => {
  const root = mkdtempSync(join(tmpdir(), "ql-guard-stop-"))
  const ctx = realCtx({ env: { HOME: root, QUALITYLAYER_HOME: join(root, "home") } })
  const running = new Set<unknown>()
  const start = spyOn(globalThis, "setInterval").mockImplementation((() => {
    const timer = { unref: () => timer }
    running.add(timer)
    return timer
  }) as unknown as typeof setInterval)
  const end = spyOn(globalThis, "clearInterval").mockImplementation((timer) => {
    running.delete(timer)
  })
  try {
    const stop = startResourceGuard(ctx, cachingGit(ctx), new Pace(), {
      dropOnMemoryPressure: false,
    })
    expect(running.size).toBe(1)
    stop()
    expect(running.size).toBe(0)
  } finally {
    start.mockRestore()
    end.mockRestore()
    rmSync(root, { recursive: true, force: true })
  }
})

test("every route that waits is exempt from the idle timeout, and a plain local read is not", () => {
  // The scan of serve.ts: the two streams, every write (git, gh, downloads, network), the team's reads.
  for (const [method, path] of [
    ["GET", "/stream"],
    ["GET", "/api/setup/events"],
    ["GET", "/api/agents/sign-in"],
    ["POST", "/api/setup"],
    ["POST", "/api/update/install"],
    ["POST", "/api/tasks/t1/push"],
    ["POST", "/api/tasks/t1/gate"],
  ] as const)
    expect(holdsOpen(method, path), `${method} ${path}`).toBe(true)
  for (const [method, path] of [
    ["GET", "/api/tasks"],
    ["GET", "/api/tasks/t1"],
    ["GET", "/api/identity"],
    ["GET", "/api/team"],
    ["GET", "/app.js"],
    ["GET", "/"],
  ] as const)
    expect(holdsOpen(method, path), `${method} ${path}`).toBe(false)
})

test("QUALITYLAYER_TUNING sets one setting on or off, under a temp home only", () => {
  const env = (value: string) => ({
    get: (name: string) => (name === "QUALITYLAYER_TUNING" ? value : undefined),
    cwd: () => "/",
  })
  const temp = join(tmpdir(), "ql-tuning-home")
  expect(tuningFor({ env: env(""), home: temp })).toEqual(TUNING)
  expect(tuningFor({ env: env("streamOnlyNoTimeout=1"), home: temp })).toEqual({
    ...TUNING,
    streamOnlyNoTimeout: true,
  })
  expect(
    tuningFor({ env: env("dropOnMemoryPressure=0,streamOnlyNoTimeout=0"), home: temp }),
  ).toEqual({
    streamOnlyNoTimeout: false,
    dropOnMemoryPressure: false,
  })
  expect(tuningFor({ env: env("nonsense=1,dropOnMemoryPressure=2"), home: temp })).toEqual(TUNING)
  expect(
    tuningFor({ env: env("streamOnlyNoTimeout=1"), home: "/Users/someone/.qualitylayer" }),
  ).toEqual(TUNING)
})
