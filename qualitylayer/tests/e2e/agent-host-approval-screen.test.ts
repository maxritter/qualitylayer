import { expect, test as nativeTest, spyOn } from "bun:test"
import * as fs from "node:fs"
import { Server } from "node:net"
import { join } from "node:path"
import { APPROVAL_SETTLE_MS } from "../../src/core/run/approval-screen.ts"
import { runAgentHost } from "../../src/core/run/host.ts"
import {
  connectHost,
  createRun,
  readRun,
  updateRun,
  writeLaunch,
} from "../../src/core/run/registry.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

const test = nativeTest
async function until(check: () => boolean, what: string) {
  const end = Date.now() + 10_000
  while (!check()) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`)
    await Bun.sleep(20)
  }
}

const caller = {
  pid: 1,
  processStart: "start",
  pidDomain: "darwin" as const,
  knownBy: "lead" as const,
}

function approvalResources() {
  const originalWatch = fs.watch
  const watchers: { watcher: fs.FSWatcher; closes: ReturnType<typeof spyOn> }[] = []
  const watching = spyOn(fs, "watch").mockImplementation(((...args: unknown[]) => {
    const watcher = Reflect.apply(originalWatch, fs, args) as fs.FSWatcher
    watchers.push({ watcher, closes: spyOn(watcher, "close") })
    return watcher
  }) as typeof fs.watch)
  const timers = spyOn(globalThis, "setTimeout")
  const cleared = spyOn(globalThis, "clearTimeout")
  const pendingTimer = () =>
    timers.mock.calls
      .flatMap((call, index) => {
        const delay = call[1]
        return typeof delay === "number" &&
          delay > APPROVAL_SETTLE_MS - 2000 &&
          delay <= APPROVAL_SETTLE_MS
          ? [timers.mock.results[index]?.value]
          : []
      })
      .at(-1)
  return {
    pendingTimer,
    assertClosed(timer: unknown) {
      expect(watchers.length).toBeGreaterThan(0)
      // The observer registers before the host's idle and snapshot watchers.
      expect(watchers[0]?.closes).toHaveBeenCalledTimes(1)
      expect(cleared.mock.calls.some((call) => call[0] === timer)).toBe(true)
    },
    restore() {
      for (const { watcher, closes } of watchers) {
        watcher.close()
        closes.mockRestore()
      }
      for (const result of timers.mock.results)
        if (result.type === "return") clearTimeout(result.value)
      watching.mockRestore()
      timers.mockRestore()
      cleared.mockRestore()
    },
  }
}

test("a pre-spawn host failure closes its actual watcher and cancels the pending approval timer", async () => {
  const fixture = await tmpRepo()
  const home = fixture.env.QUALITYLAYER_HOME as string
  const run = createRun(home, {
    agent: "codex",
    cwd: fixture.repo,
    purpose: { kind: "task", task: "demo~task" },
    idempotencyKey: "missing-codex",
  })
  writeLaunch(home, run.id, {
    argv: [join(fixture.root, "missing-codex-executable")],
    cwd: fixture.repo,
    env: fixture.env,
    cols: 100,
    rows: 24,
    colors: { fg: 0, bg: 0xffffff, cursor: 0 },
  })
  const at = new Date().toISOString()
  updateRun(home, run.id, run.generation, {
    firstPromptAt: at,
    eventSequence: 1,
    waitSince: at,
    runEvents: [
      {
        generation: run.generation,
        sequence: 1,
        at,
        nativeSession: "codex-session",
        event: "PermissionRequest",
        caller,
        lead: true,
      },
    ],
  })
  const observed = approvalResources()
  try {
    await expect(runAgentHost(home, run.id)).rejects.toThrow()
    const timer = observed.pendingTimer()
    expect(timer).toBeDefined()
    observed.assertClosed(timer)
    expect(readRun(home, run.id)?.waitSince).toBe(at)
  } finally {
    observed.restore()
    fixture.cleanup()
  }
})

test("a socket startup failure disposes approval resources before host teardown", async () => {
  const fixture = await tmpRepo()
  const home = fixture.env.QUALITYLAYER_HOME as string
  const agent = fakeExecutable(
    fixture.root,
    "codex-listen-failure",
    `process.stdin.setRawMode(true);process.stdin.resume();process.stdin.on("data",b=>{if(b.includes(3))process.exit(0)});`,
  )
  const run = createRun(home, {
    agent: "codex",
    cwd: fixture.repo,
    purpose: { kind: "task", task: "demo~task" },
    idempotencyKey: "listen-failure",
  })
  writeLaunch(home, run.id, {
    argv: [agent],
    cwd: fixture.repo,
    env: fixture.env,
    cols: 100,
    rows: 24,
    colors: { fg: 0, bg: 0xffffff, cursor: 0 },
  })
  const at = new Date().toISOString()
  updateRun(home, run.id, run.generation, {
    firstPromptAt: at,
    eventSequence: 1,
    waitSince: at,
    runEvents: [
      {
        generation: run.generation,
        sequence: 1,
        at,
        nativeSession: "codex-session",
        event: "PermissionRequest",
        caller,
        lead: true,
      },
    ],
  })
  const observed = approvalResources()
  const listen = spyOn(Server.prototype, "listen").mockImplementation(() => {
    throw new Error("fictional socket startup failure")
  })
  try {
    await expect(runAgentHost(home, run.id)).rejects.toThrow("fictional socket startup failure")
    const timer = observed.pendingTimer()
    expect(timer).toBeDefined()
    observed.assertClosed(timer)
    expect(readRun(home, run.id)?.waitSince).toBe(at)
  } finally {
    listen.mockRestore()
    observed.restore()
    fixture.cleanup()
  }
})

// Codex's PermissionRequest hook ran for a command its Auto review approved: the command runs, Codex
// shows its working line once and prints nothing more. The host reads that still screen when Auto
// review has had its time and ends the run's wait; a newer event leaves its own wait alone.
test("the host ends a Codex permission wait its screen shows was approved", async () => {
  const fixture = await tmpRepo()
  const home = fixture.env.QUALITYLAYER_HOME as string
  const agent = fakeExecutable(
    fixture.root,
    "codex-working",
    `
process.stdin.setRawMode(true);process.stdin.resume();
setTimeout(()=>process.stdout.write("• Running qualitylayer gate wait\\r\\n\\r\\n• Working (3s • esc to interrupt)\\r\\n\\r\\n› Ask Codex to do anything\\r\\n\\r\\n  ← for agents · ? for shortcuts   ⚠ 1 warning · f2 to view"),200);
process.stdin.on("data",b=>{if(b.includes(3))process.exit(0)});
`,
  )
  const run = createRun(home, {
    agent: "codex",
    cwd: fixture.repo,
    purpose: { kind: "task", task: "demo~task" },
    idempotencyKey: "codex-working",
  })
  writeLaunch(home, run.id, {
    argv: [agent],
    cwd: fixture.repo,
    env: fixture.env,
    cols: 100,
    rows: 24,
    colors: { fg: 0, bg: 0xffffff, cursor: 0 },
  })
  const requested = (sequence: number, ago: number) => {
    const at = new Date(Date.now() - ago).toISOString()
    updateRun(home, run.id, run.generation, {
      firstPromptAt: at,
      eventSequence: sequence,
      waitSince: at,
      runEvents: [
        {
          generation: run.generation,
          sequence,
          at,
          nativeSession: "codex-session",
          event: "PermissionRequest",
          caller,
          lead: true,
        },
      ],
    })
  }
  requested(1, 6_000)
  const observed = approvalResources()
  const running = runAgentHost(home, run.id)
  try {
    await until(() => readRun(home, run.id)?.waitSince === undefined, "the wait to end")
    // A fresh request starts its own wait; the screen reads it only once it has settled.
    requested(2, 0)
    await Bun.sleep(1500)
    expect(readRun(home, run.id)?.waitSince).toBeDefined()
  } finally {
    try {
      const timer = observed.pendingTimer()
      const stop = await connectHost(home, run.id)
      try {
        stop.send({ type: "control", action: "stop", generation: run.generation })
        await running
      } finally {
        stop.close()
      }
      expect(timer).toBeDefined()
      observed.assertClosed(timer)
    } finally {
      observed.restore()
      fixture.cleanup()
    }
  }
})
