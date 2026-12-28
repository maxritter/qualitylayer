import { expect, spyOn, test } from "bun:test"
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { RunRecord } from "../../src/core/run/contracts.ts"
import {
  idleRunBlocked,
  idleRunBoundary,
  idleStateStamp,
  RUN_IDLE_MS,
  reserveIdleStop,
  watchIdleRun,
} from "../../src/core/run/idle.ts"
import { createRun, runDir, updateRun } from "../../src/core/run/registry.ts"
import { realCtx } from "../../src/ctx.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { withGh, writePullRequest } from "../helpers/watchedPr.ts"

const identity = { pid: 1, processStart: "fixture", pidDomain: "posix", knownBy: "lead" } as const
function completed(run: RunRecord): RunRecord {
  return {
    ...run,
    status: "running",
    nativeSession: "fixture-native",
    lastPrompt: { generation: run.generation, sequence: 1 },
    runEvents: [
      {
        generation: run.generation,
        sequence: 2,
        at: new Date().toISOString(),
        nativeSession: "fixture-native",
        event: "Stop",
        caller: identity,
        lead: true,
        accepted: true,
      },
    ],
  }
}
async function fixture() {
  const repo = await tmpRepo()
  const home = repo.env.QUALITYLAYER_HOME as string
  const run = completed(
    createRun(home, {
      agent: "codex",
      cwd: repo.repo,
      purpose: { kind: "terminal" },
      idempotencyKey: "idle-fixture",
    }),
  )
  const dir = join(repo.home, ".codex", "sessions", "2026", "10", "21")
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, "rollout-fixture-fixture-native.jsonl"), "{}\n")
  updateRun(home, run.id, run.generation, run)
  const stop = run.runEvents?.[0]
  if (!stop) throw new Error("Missing fixture Stop")
  return { repo, home, run, stop, ctx: realCtx({ env: repo.env, cwd: repo.repo }) }
}

test("idle requires a settled native lead turn, never just old output or an old process", async () => {
  const f = await fixture()
  try {
    expect(RUN_IDLE_MS).toBe(15 * 60_000)
    for (const agent of ["claude-code", "codex", "pi", "opencode"] as const)
      expect(idleRunBoundary({ ...f.run, agent })).toBe(2)
    for (const patch of [
      { agent: "other" as const },
      { status: "stopped" as const },
      { nativeSession: undefined },
      { waitSince: new Date().toISOString() },
      { terminalPrompt: "permission" as const },
      { lastPrompt: undefined },
      { runEvents: [] },
      { runEvents: [{ ...f.stop, accepted: false }] },
      { runEvents: [{ ...f.stop, event: "PermissionRequest" }] },
      { runEvents: [{ ...f.stop, event: "PreToolUse" }] },
      { runEvents: [{ ...f.stop, at: "invalid" }] },
    ])
      expect(idleRunBoundary({ ...f.run, ...patch })).toBeUndefined()
    for (const notificationType of ["permission_prompt", "unknown", undefined])
      expect(
        idleRunBoundary({
          ...f.run,
          runEvents: [f.stop, { ...f.stop, sequence: 3, event: "Notification", notificationType }],
        }),
      ).toBeUndefined()
    expect(
      idleRunBoundary({
        ...f.run,
        runEvents: [
          f.stop,
          { ...f.stop, sequence: 3, event: "Notification", notificationType: "idle_prompt" },
          { ...f.stop, sequence: 4, event: "SubagentStop" },
        ],
      }),
    ).toBe(2)
    // Claude Code compacts a session that has waited about an hour: a helper ends and it starts again.
    const compacted = [
      { ...f.stop, sequence: 3, event: "SubagentStop" },
      { ...f.stop, sequence: 4, event: "SessionStart", accepted: undefined },
    ]
    expect(idleRunBoundary({ ...f.run, runEvents: [f.stop, ...compacted] })).toBe(2)
    for (const patch of [{ nativeSession: "another-session" }, { lead: false }])
      expect(
        idleRunBoundary({
          ...f.run,
          runEvents: [f.stop, { ...f.stop, sequence: 3, event: "SessionStart", ...patch }],
        }),
      ).toBeUndefined()
    // Compacting in the middle of a turn ends nothing.
    expect(
      idleRunBoundary({
        ...f.run,
        runEvents: [f.stop, { ...f.stop, sequence: 3, event: "PostToolUse" }, ...compacted],
      }),
    ).toBeUndefined()
    const intent = {
      version: 1,
      target: "human-review",
      driver: "hook",
      task: "task",
      nativeSession: "fixture-native",
      armedAt: new Date().toISOString(),
    } as const
    for (const state of ["active", "waiting"] as const)
      expect(idleRunBoundary({ ...f.run, intent: { ...intent, state } })).toBeUndefined()
  } finally {
    f.repo.cleanup()
  }
})

test("idle protects saved questions, approvals and human-only needs", async () => {
  const f = await fixture()
  const dir = join(f.home, "task-runtime")
  mkdirSync(dir)
  try {
    expect(await idleRunBlocked(f.ctx, f.run)).toBe(false)
    expect(await idleRunBlocked(f.ctx, { ...f.run, nativeSession: "missing" })).toBe(true)
    const run = { ...f.run, taskRuntimeDir: dir }
    for (const [name, content] of [
      ["gate.json", { decision: "pending", target: "01-plan.md" }],
      ["question.json", { id: "q1", question: "Choose", asked: Date.now(), choices: [] }],
      ["needs.json", { needs: [{ state: "open", waiting: Date.now() }] }],
    ] as const) {
      const file = join(dir, name)
      writeFileSync(file, JSON.stringify(content))
      expect(await idleRunBlocked(f.ctx, run)).toBe(true)
      unlinkSync(file)
    }
    expect(await idleRunBlocked(f.ctx, run)).toBe(false)
  } finally {
    f.repo.cleanup()
  }
})

test("idle deadline survives detachment but rechecks new turns and pending work before stopping", async () => {
  const f = await fixture()
  let attached = true,
    blocked = false,
    checks = 0
  let stopped!: (sequence: number) => void
  const result = new Promise<number>((resolve) => {
    stopped = resolve
  })
  const monitor = watchIdleRun({
    home: f.home,
    id: f.run.id,
    generation: f.run.generation,
    attached: () => attached,
    timeoutMs: 30,
    blocked: async () => {
      checks++
      return blocked
    },
    stop: stopped,
  })
  try {
    expect(checks).toBe(0)
    attached = false
    blocked = true
    monitor.changed()
    await new Promise<void>((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error("idle state not inspected")), 1000)
      const timer = setInterval(() => {
        if (checks) {
          clearTimeout(deadline)
          clearInterval(timer)
          resolve()
        }
      }, 5)
    })
    blocked = false
    updateRun(f.home, f.run.id, f.run.generation, {
      runEvents: [{ ...f.stop, event: "PreToolUse" }],
    })
    monitor.changed()
    expect(idleRunBoundary({ ...f.run, runEvents: [] })).toBeUndefined()
    updateRun(f.home, f.run.id, f.run.generation, f.run)
    monitor.changed()
    expect(await result).toBe(2)
  } finally {
    monitor.dispose()
    f.repo.cleanup()
  }
})

test("a task state change during eligibility inspection invalidates the locked idle reservation", async () => {
  const f = await fixture()
  const dir = join(f.home, "task-runtime")
  mkdirSync(dir)
  const run = { ...f.run, taskRuntimeDir: dir }
  updateRun(f.home, run.id, run.generation, run)
  try {
    const stamp = idleStateStamp(run)
    expect(await idleRunBlocked(f.ctx, run)).toBe(false)
    writeFileSync(join(dir, "gate.json"), JSON.stringify({ decision: "pending", target: "final" }))
    expect(() => reserveIdleStop(f.home, run.id, run.generation, 2, stamp)).toThrow(
      "session changed",
    )
    expect(idleRunBoundary(run)).toBe(2)
    expect(await idleRunBlocked(f.ctx, run)).toBe(true)
    unlinkSync(join(dir, "gate.json"))
    reserveIdleStop(f.home, run.id, run.generation, 2, idleStateStamp(run))
  } finally {
    f.repo.cleanup()
  }
})

test("settling a pending gate reconsiders idle cleanup without a run record write", async () => {
  const f = await fixture()
  const runtime = join(f.home, "idle-gate-runtime")
  mkdirSync(runtime)
  const gate = join(runtime, "gate.json")
  writeFileSync(gate, JSON.stringify({ decision: "pending", target: "final" }))
  const run = updateRun(f.home, f.run.id, f.run.generation, { taskRuntimeDir: runtime })
  const runFile = join(runDir(f.home, run.id), "run.json")
  const before = readFileSync(runFile, "utf8")
  let blocked!: () => void
  const inspected = new Promise<void>((resolve) => {
    blocked = resolve
  })
  let stopped!: (sequence: number) => void
  const stoppedAt = new Promise<number>((resolve) => {
    stopped = resolve
  })
  const within = async <T>(answer: Promise<T>): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        answer,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("Idle cleanup did not reconsider the settled gate")),
            500,
          )
        }),
      ])
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }
  const monitor = watchIdleRun({
    home: f.home,
    id: run.id,
    generation: run.generation,
    attached: () => false,
    timeoutMs: 30,
    blocked: async (current) => {
      const held = await idleRunBlocked(f.ctx, current)
      if (held) blocked()
      return held
    },
    stop: stopped,
  })
  try {
    await within(inspected)
    writeFileSync(gate, JSON.stringify({ decision: "approved", target: "final" }))
    expect(await within(stoppedAt)).toBe(2)
    expect(readFileSync(runFile, "utf8")).toBe(before)
  } finally {
    monitor.dispose()
    f.repo.cleanup()
  }
})

test("the 15-minute rule of a detached session stops it though its pull request is watched", async () => {
  const f = await fixture()
  const runtime = join(f.home, "task-runtime")
  const ctx = realCtx({ env: withGh(f.repo.root, f.repo.env), cwd: f.repo.repo })
  const bound = updateRun(f.home, f.run.id, f.run.generation, { taskRuntimeDir: runtime })
  writePullRequest(runtime, "open")
  expect(await idleRunBlocked(ctx, bound)).toBe(false)
  let stopped = 0
  const monitor = watchIdleRun({
    home: f.home,
    id: f.run.id,
    generation: f.run.generation,
    attached: () => false,
    timeoutMs: 30,
    blocked: (run) => idleRunBlocked(ctx, run),
    stop: () => {
      stopped++
    },
  })
  try {
    const end = Date.now() + 20_000
    while (stopped === 0 && Date.now() < end) await Bun.sleep(10)
    expect(stopped).toBe(1)
  } finally {
    monitor.dispose()
    f.repo.cleanup()
  }
})

test("the planner is told only once nobody has typed for the whole quiet time, however late the last key came", async () => {
  const f = await fixture()
  const told: number[] = []
  updateRun(f.home, f.run.id, f.run.generation, {
    handedOff: {
      agent: "codex",
      session: "k",
      at: new Date().toISOString(),
      sequence: 2,
      told: false,
    },
  })
  const startedAt = Date.now()
  let now = startedAt
  let quietAt = now + 120
  const scheduled: { at: number; fire: () => void }[] = []
  const held: ReturnType<typeof setTimeout>[] = []
  const original = globalThis.setTimeout
  const clock = spyOn(Date, "now").mockImplementation(() => now)
  const timers = spyOn(globalThis, "setTimeout").mockImplementation(((
    callback: Parameters<typeof setTimeout>[0],
    delay?: number,
  ) => {
    const timer = original(() => {}, 60 * 60_000)
    timer.unref()
    held.push(timer)
    scheduled.push({
      at: now + Number(delay ?? 0),
      fire: () => {
        clearTimeout(timer)
        if (typeof callback === "function") callback()
      },
    })
    return timer
  }) as typeof setTimeout)
  const monitor = watchIdleRun({
    home: f.home,
    id: f.run.id,
    generation: f.run.generation,
    attached: () => true,
    blocked: async () => true,
    timeoutMs: 60 * 60_000,
    stop: () => {},
    tell: () => told.push(Date.now() - startedAt),
    quietAt: () => quietAt,
  })
  try {
    expect(scheduled.map((timer) => timer.at)).toEqual([startedAt + 120])
    now = startedAt + 119
    quietAt = now + 250
    const second = quietAt
    now = startedAt + 120
    scheduled.shift()?.fire()
    expect(told).toEqual([])
    expect(scheduled.map((timer) => timer.at)).toEqual([second])

    // Even an early timer callback must recheck the current quiet deadline.
    now = second - 1
    scheduled.shift()?.fire()
    expect(told).toEqual([])
    expect(scheduled.map((timer) => timer.at)).toEqual([second])
    now = second
    scheduled.shift()?.fire()
    expect(told).toEqual([second - startedAt])
    expect(scheduled).toHaveLength(0)
  } finally {
    monitor.dispose()
    for (const timer of held) clearTimeout(timer)
    timers.mockRestore()
    clock.mockRestore()
    f.repo.cleanup()
  }
})
