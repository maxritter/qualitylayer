import { expect, spyOn, test } from "bun:test"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { RunPurpose, RunRecord } from "../../src/core/run/contracts.ts"
import { controlRun } from "../../src/core/run/control.ts"
import { launchSpec } from "../../src/core/run/launch-spec.ts"
import { acquireRunLeases } from "../../src/core/run/lease.ts"
import { recoverInterruptedRuns } from "../../src/core/run/recovery.ts"
import * as registry from "../../src/core/run/registry.ts"
import {
  createRun,
  identityState,
  processIdentity,
  readHost,
  readLaunch,
  readRun,
  updateRun,
  writeHost,
  writeLaunch,
} from "../../src/core/run/registry.ts"
import { realCtx } from "../../src/ctx.ts"
import { RunAttachments } from "../../src/server/runs.ts"
import { Sessions, sessionCookieName } from "../../src/server/sessions.ts"
import { admitted } from "../helpers/admission.ts"
import { fakePtyAgent } from "../helpers/ptyAgent.ts"
import { BINARY, tmpRepo } from "../helpers/tmpRepo.ts"

async function fixture() {
  const repo = await tmpRepo()
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const self = processIdentity(process.pid, "host")
  if (!self) throw new Error("missing fixture process identity")
  const dead = { ...self, pid: 2147483647, processStart: "gone", nativeStart: "gone" }
  const run = createRun(ctx.home, {
    agent: "claude-code",
    cwd: repo.repo,
    purpose: { kind: "task", task: "synthetic~task", phase: "planning" },
    nativeSession: "saved-native",
    idempotencyKey: "recovery",
    settings: { perm: "own", typeFrom: "keyPaired", onQuit: "keep", windowMode: "fold" },
  })
  const record = updateRun(ctx.home, run.id, 1, { status: "running", host: dead })
  writeHost(ctx.home, run.id, {
    protocol: 1,
    run: run.id,
    generation: 1,
    pid: dead.pid,
    processStart: dead.processStart,
    pidDomain: dead.pidDomain,
    // A Windows run is cleaned up through its Job. The dead host's Job went with it: no such Job
    // exists, which is what the cleanup of a vanished Job reads as an ended tree.
    ...(process.platform === "win32"
      ? { windowsJob: `Local\\QualityLayer-${dead.pid}-${run.id}-1-${"a".repeat(48)}` }
      : {}),
    socket: "/unused-fixture-socket",
    tokenHash: "synthetic",
    ownerHash: "f".repeat(64),
    agent: run.agent,
    cwd: repo.repo,
    startedAt: run.startedAt,
    status: "running",
    descendants: [],
  })
  const transcript = join(repo.home, ".claude", "projects", "synthetic", "saved-native.jsonl")
  mkdirSync(join(transcript, ".."), { recursive: true })
  writeFileSync(transcript, "synthetic saved native session\n")
  return { repo, ctx, run: record, self, transcript }
}

async function waitForHostExit(host: RunRecord["host"]) {
  const deadline = Date.now() + 20_000
  while (host && identityState(host) !== "dead") {
    if (Date.now() >= deadline)
      throw new Error(`Synthetic recovery host ${host.pid} did not finish teardown`)
    await Bun.sleep(10)
  }
}

test(
  "startup recovery resumes two conversations in their existing checkout, retaining planning authority and branch-change guards",
  async () => {
    const { repo, ctx, run } = await fixture()
    const branch = (await repo.git(["branch", "--show-current"])).trim()
    updateRun(ctx.home, run.id, 1, { branch })
    const other = createRun(ctx.home, {
      agent: run.agent,
      cwd: run.cwd,
      purpose: { kind: "task", task: "synthetic~other", phase: "planning" },
      nativeSession: "saved-other",
      idempotencyKey: "other-recovery",
      settings: run.settings,
    })
    updateRun(ctx.home, other.id, 1, { branch, status: "running", host: run.host })
    const deadHost = await Bun.file(join(ctx.home, "runs", run.id, "host.json")).json()
    writeHost(ctx.home, other.id, { ...deadHost, run: other.id })
    writeFileSync(
      join(repo.home, ".claude", "projects", "synthetic", "saved-other.jsonl"),
      "synthetic saved session\n",
    )
    const binary = fakePtyAgent(repo.root)
    let preparations = 0
    await acquireRunLeases(ctx, run, {
      checkout: run.cwd,
      task: "synthetic~task",
      session: run.nativeSession,
    })
    await acquireRunLeases(ctx, other, {
      checkout: run.cwd,
      task: "synthetic~other",
      session: other.nativeSession,
    })
    const options = {
      prepareResume: async (current: RunRecord) => {
        preparations++
        const spec = launchSpec({
          agent: current.agent,
          purpose: current.purpose,
          stage: "plan",
          resume: true,
          continue: true,
          session: current.nativeSession,
          managed: true,
        })
        return {
          binary: { path: binary, version: "synthetic" },
          launch: {
            argv: [binary, ...spec.args],
            cwd: repo.repo,
            env: { ...repo.env, QUALITYLAYER_RUN: current.id },
            cols: 80,
            rows: 24,
            colors: { fg: 0, bg: 0xffffff, cursor: 0 },
          },
        }
      },
      hostCommand: (id: string) => [BINARY, "agent-host", "--run", id],
    }
    try {
      await Promise.all([
        recoverInterruptedRuns(ctx, options),
        recoverInterruptedRuns(ctx, options),
      ])
      await recoverInterruptedRuns(ctx, options)
      const resumed = readRun(ctx.home, run.id) as RunRecord
      expect(resumed).toMatchObject({
        id: run.id,
        generation: 2,
        status: "running",
        nativeSession: "saved-native",
        purpose: run.purpose,
        recovery: { generation: 1, state: "attempted" },
      })
      expect(preparations).toBe(2)
      expect(readRun(ctx.home, other.id)).toMatchObject({
        generation: 2,
        status: "running",
        nativeSession: "saved-other",
        branch,
      })
      expect(readLaunch(ctx.home, run.id).argv).toContain("--resume")
      expect(readLaunch(ctx.home, run.id).argv.at(-1)).toBe(
        "Using QualityLayer, continue planning task synthetic~task",
      )
      const leases = await Bun.file(join(ctx.home, "runs", "leases.json")).json()
      expect(leases).toHaveLength(2)
      expect(
        leases.every(
          (row: { branch: boolean; generation: number }) =>
            row.branch === false && row.generation === 2,
        ),
      ).toBe(true)
      const changing = createRun(ctx.home, {
        agent: run.agent,
        cwd: run.cwd,
        purpose: { kind: "new-task", request: "change branch" },
        idempotencyKey: "change-branch",
      })
      await expect(
        acquireRunLeases(ctx, changing, { checkout: run.cwd, branch: true }),
      ).rejects.toThrow("branch cannot change")
    } finally {
      for (const id of [run.id, other.id]) {
        const current = readRun(ctx.home, id)
        if (current?.status === "running")
          await controlRun(ctx, current, { action: "stop", generation: current.generation })
      }
      repo.cleanup()
    }
    // Two real hosts start in it: 27 s on a Windows runner, which allows 30 s elsewhere.
  },
  process.platform === "win32" ? 90_000 : 30_000,
)

test("explicit Stop cancels automatic recovery after passive checkout cleanup", async () => {
  const { repo, ctx, run } = await fixture()
  let preparations = 0
  try {
    await acquireRunLeases(ctx, run, { checkout: run.cwd, task: "synthetic~task" })
    const next = createRun(ctx.home, {
      agent: "claude-code",
      cwd: run.cwd,
      purpose: { kind: "new-task", request: "another task" },
      idempotencyKey: "another",
    })
    await acquireRunLeases(ctx, next, { checkout: run.cwd })
    const interrupted = readRun(ctx.home, run.id) as RunRecord
    expect(interrupted).toMatchObject({ status: "stopped", recovery: { state: "pending" } })
    // The request can carry a snapshot from before passive cleanup published its claim.
    await controlRun(ctx, run, { action: "stop", generation: run.generation })
    await recoverInterruptedRuns(ctx, {
      prepareResume: async () => {
        preparations++
        throw new Error("an explicitly stopped conversation must not resume")
      },
    })
    expect(preparations).toBe(0)
    expect(readRun(ctx.home, run.id)).toMatchObject({
      status: "stopped",
      recovery: { state: "cancelled" },
    })
  } finally {
    repo.cleanup()
  }
})

test("pending passive cleanup recovers on the first startup after cleanup finishes", async () => {
  const { repo, ctx, run } = await fixture()
  let preparations = 0
  try {
    const cleanup = {
      complete: false,
      remaining: [run.host as NonNullable<RunRecord["host"]>],
      unverified: [],
      errors: [],
      at: new Date().toISOString(),
    }
    updateRun(ctx.home, run.id, run.generation, {
      status: "stopping",
      cleanup,
      recovery: { generation: run.generation, state: "pending", at: cleanup.at },
    })
    const host = await Bun.file(join(ctx.home, "runs", run.id, "host.json")).json()
    writeHost(ctx.home, run.id, { ...host, status: "stopping", cleanup })
    await recoverInterruptedRuns(ctx, {
      prepareResume: async () => {
        preparations++
        throw new Error("fixture stopped before launching a native client")
      },
    })
    expect(preparations).toBe(1)
    expect(readRun(ctx.home, run.id)).toMatchObject({
      status: "stopped",
      cleanup: { complete: true },
      recovery: { generation: run.generation, state: "attempted" },
    })
  } finally {
    repo.cleanup()
  }
})

for (const action of ["stop", "interrupt"] as const)
  test(`${action} during recovery cleanup retains its cancellation claim`, async () => {
    const { repo, ctx, run } = await fixture()
    let injected = false
    let preparations = 0
    const reconcile = registry.reconcileRuns
    const observer = spyOn(registry, "reconcileRuns").mockImplementation(async (...args) => {
      const result = await reconcile(...args)
      if (!injected && args[0] === ctx.home) {
        injected = true
        const current = readRun(ctx.home, run.id) as RunRecord
        await controlRun(ctx, current, { action, generation: current.generation })
      }
      return result
    })
    try {
      await recoverInterruptedRuns(ctx, {
        prepareResume: async () => {
          preparations++
          throw new Error("a cancelled recovery must not prepare another launch")
        },
      })
      expect(injected).toBe(true)
      expect(preparations).toBe(0)
      expect(readRun(ctx.home, run.id)).toMatchObject({
        generation: 1,
        status: "stopped",
        recovery: { generation: 1, state: "cancelled" },
      })
    } finally {
      observer.mockRestore()
      repo.cleanup()
    }
  })

test("Stop during automatic resume preparation prevents the next generation", async () => {
  const { repo, ctx, run } = await fixture()
  let preparations = 0
  try {
    await recoverInterruptedRuns(ctx, {
      prepareResume: async (current) => {
        preparations++
        await controlRun(ctx, current, { action: "stop", generation: current.generation })
        return {
          binary: { path: process.execPath, version: "synthetic" },
          launch: {
            argv: [process.execPath, "--version"],
            cwd: repo.repo,
            env: repo.env,
            cols: 80,
            rows: 24,
            colors: { fg: 0, bg: 0xffffff, cursor: 0 },
          },
        }
      },
    })
    expect(preparations).toBe(1)
    expect(readRun(ctx.home, run.id)).toMatchObject({
      generation: 1,
      status: "stopped",
      recovery: { generation: 1, state: "cancelled" },
    })
  } finally {
    repo.cleanup()
  }
})

test("live or inconsistent host witnesses never launch or reconcile another process", async () => {
  for (const state of ["live", "unknown"] as const) {
    const { repo, ctx, run, self } = await fixture()
    let preparations = 0
    try {
      updateRun(ctx.home, run.id, 1, { host: self })
      if (state === "live") {
        const host = await Bun.file(join(ctx.home, "runs", run.id, "host.json")).json()
        writeHost(ctx.home, run.id, {
          ...host,
          pid: self.pid,
          processStart: self.processStart,
          pidDomain: self.pidDomain,
        })
      }
      await recoverInterruptedRuns(ctx, {
        prepareResume: async () => {
          preparations++
          throw new Error("must not launch")
        },
      })
      const current = readRun(ctx.home, run.id)
      expect(current?.generation).toBe(1)
      expect(current?.status).toBe("running")
      expect(preparations).toBe(0)
      expect(current?.recovery).toBeUndefined()
      if (state === "unknown") expect(current?.error).toContain("ownership could not be confirmed")
    } finally {
      repo.cleanup()
    }
  }
})

test("raw shells, Other, intentional stops and paused intent never restart automatically", async () => {
  const cases: Partial<RunRecord>[] = [
    { purpose: { kind: "terminal", shell: true } },
    { agent: "other" },
    { status: "stopped" },
    { status: "failed" },
    { status: "stopping" },
    { settings: { perm: "own", typeFrom: "keyPaired", onQuit: "stop", windowMode: "fold" } },
    {
      intent: {
        version: 1,
        target: "human-review",
        driver: "hook",
        task: "synthetic~task",
        nativeSession: "saved-native",
        armedAt: "old",
        state: "paused",
      },
    },
  ]
  for (const patch of cases) {
    const { repo, ctx, run } = await fixture()
    try {
      // Purpose is immutable in production; seed this fixture before the recovery transaction.
      if (patch.purpose) {
        const path = join(ctx.home, "runs", run.id, "run.json")
        writeFileSync(path, JSON.stringify({ ...run, purpose: patch.purpose as RunPurpose }))
      } else updateRun(ctx.home, run.id, 1, patch)
      let launches = 0
      await recoverInterruptedRuns(ctx, {
        prepareResume: async () => {
          launches++
          throw new Error("must not launch")
        },
      })
      expect(launches).toBe(0)
      expect(readRun(ctx.home, run.id)?.generation).toBe(1)
      expect(readRun(ctx.home, run.id)?.recovery).toBeUndefined()
      // A stop a crash interrupted still finishes its cleanup, so the run can be resumed by hand.
      if (patch.status === "stopping") expect(readRun(ctx.home, run.id)?.status).toBe("stopped")
    } finally {
      repo.cleanup()
    }
  }
}, 30000)

test("missing transcript, preparation and host failures stay recoverable without startup retry", async () => {
  for (const failure of ["missing", "prepare", "host"] as const) {
    const { repo, ctx, run } = await fixture()
    let preparations = 0
    try {
      if (failure === "missing") updateRun(ctx.home, run.id, 1, { nativeSession: "missing-native" })
      const options = {
        prepareResume: async () => {
          preparations++
          if (failure !== "host") throw new Error("synthetic preparation failure")
          return {
            binary: { path: "/missing-synthetic-agent", version: "synthetic" },
            launch: {
              argv: ["/missing-synthetic-agent"],
              cwd: repo.repo,
              env: repo.env,
              cols: 80,
              rows: 24,
              colors: { fg: 0, bg: 0xffffff, cursor: 0 },
            },
          }
        },
        hostCommand: (id: string) => [BINARY, "agent-host", "--run", id],
      }
      await recoverInterruptedRuns(ctx, options)
      await recoverInterruptedRuns(ctx, options)
      const current = readRun(ctx.home, run.id)
      expect(current?.status).toBe(failure === "host" ? "failed" : "stopped")
      expect(current?.generation).toBe(failure === "host" ? 2 : 1)
      expect(current?.recovery).toMatchObject({ generation: 1, state: "attempted" })
      if (failure !== "host")
        expect(current?.error).toContain(
          failure === "missing" ? "native session is gone" : "synthetic preparation failure",
        )
      else expect(current?.error).toBeTruthy()
      expect(preparations).toBe(failure === "missing" ? 0 : 1)
    } finally {
      const host = readRun(ctx.home, run.id)?.host
      // Failed status is published before the host finishes its CLI reply and exits.
      await waitForHostExit(host)
      repo.cleanup()
    }
  }
})

test("an interrupted pending claim survives startup, but a live native holder still blocks Resume", async () => {
  const { repo, ctx, run, self } = await fixture()
  try {
    updateRun(ctx.home, run.id, 1, {
      recovery: { generation: 1, state: "pending", at: "old-startup" },
    })
    const sessions = join(repo.home, ".claude", "sessions")
    mkdirSync(sessions, { recursive: true })
    writeFileSync(
      join(sessions, "holder.json"),
      JSON.stringify({
        pid: self.pid,
        procStart: self.processStart,
        pidDomain: self.pidDomain,
        sessionId: run.nativeSession,
      }),
    )
    let preparations = 0
    const options = {
      prepareResume: async () => {
        preparations++
        throw new Error("must not launch")
      },
    }
    await recoverInterruptedRuns(ctx, options)
    await recoverInterruptedRuns(ctx, options)
    expect(preparations).toBe(0)
    expect(readRun(ctx.home, run.id)).toMatchObject({
      status: "stopped",
      generation: 1,
      nativeSession: run.nativeSession,
      recovery: { generation: 1, state: "attempted" },
    })
    expect(readRun(ctx.home, run.id)?.error).toContain("alive in another terminal")
  } finally {
    repo.cleanup()
  }
})

test("watcher lists do not trigger recovery; authorized repeated lists share a single startup sweep", async () => {
  const { repo, ctx, run } = await fixture()
  const sessions = new Sessions(ctx)
  const token = "synthetic-recovery-key"
  const watcher = await sessions.start(false)
  const app = await sessions.start(true)
  const handler = new RunAttachments(admitted(ctx), { port: 31231, token, sessions })
  const lock = ctx.fs.withLock
  let sweeps = 0
  let finishSweep = () => {}
  const swept = new Promise<void>((resolve) => {
    finishSweep = resolve
  })
  ctx.fs.withLock = (path, action, options) => {
    if (/[\\/]recovery\.lock$/.test(path)) {
      sweeps++
      return lock(path, action, options).finally(finishSweep)
    }
    return lock(path, action, options)
  }
  const list = (session: string) =>
    handler.route(
      new Request("http://127.0.0.1:31231/api/agent-runs", {
        headers: { host: "127.0.0.1:31231", cookie: `${sessionCookieName(token)}=${session}` },
      }),
    )
  try {
    updateRun(ctx.home, run.id, 1, { nativeSession: "missing-native" })
    writeLaunch(ctx.home, run.id, {
      argv: ["/bin/echo"],
      cwd: repo.repo,
      env: repo.env,
      cols: 80,
      rows: 24,
      colors: { fg: 0, bg: 0xffffff, cursor: 0 },
    })
    await list("")
    expect((await list(watcher)).status).toBe(200)
    expect(sweeps).toBe(0)
    expect(readRun(ctx.home, run.id)?.status).toBe("running")
    await Promise.all([list(app), list(app)])
    await swept
    // The sweep's lock is released once it has claimed the run; closing its cleanup may follow.
    for (let i = 0; i < 200 && readRun(ctx.home, run.id)?.status !== "stopped"; i++)
      await Bun.sleep(25)
    const attempted = readRun(ctx.home, run.id)
    expect(
      attempted?.status,
      JSON.stringify({
        cleanup: attempted?.cleanup,
        hostCleanup: readHost(ctx.home, run.id)?.cleanup,
        error: attempted?.error,
        recovery: attempted?.recovery,
        sweeps,
      }),
    ).toBe("stopped")
    await list(app)
    expect(readRun(ctx.home, run.id)?.recovery).toEqual(attempted?.recovery)
    expect(readRun(ctx.home, run.id)?.generation).toBe(1)
    expect(sweeps).toBe(1)
  } finally {
    handler.dispose()
    repo.cleanup()
  }
})
