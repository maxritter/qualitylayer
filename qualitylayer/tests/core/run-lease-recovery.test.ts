import { expect, test as nativeTest } from "bun:test"
import { join } from "node:path"
import { doctorCmd } from "../../src/cli/commands/lookup.ts"
import { controlRun } from "../../src/core/run/control.ts"
import { acquireRunLeases, pruneCompletedRun, releaseRunLeases } from "../../src/core/run/lease.ts"
import { OWNER_ENV, ownerHash } from "../../src/core/run/processes.ts"
import {
  createRun,
  identityState,
  nextGeneration,
  processIdentity,
  readHost,
  readRun,
  reconcileRuns,
  updateRun,
  writeHost,
} from "../../src/core/run/registry.ts"
import { awaitStopped } from "../../src/core/run/sessions-view.ts"
import { settleDeadHost } from "../../src/core/run/settle.ts"
import { saveStage } from "../../src/core/task/store.ts"
import { world } from "../helpers/lastingWorld.ts"

// These fixtures use POSIX ownership; Windows Job qualification is native-only.
const test = nativeTest.skipIf(process.platform === "win32")

async function fixture(withTask = false) {
  const w = await world()
  const repo = await w.repo("lease-recovery")
  const task = withTask ? await repo.task("finished task with a kept conversation") : null
  const taskKey = `${repo.ref.id}~${task?.slug ?? "finished"}`
  const self = processIdentity(process.pid, "host")
  if (!self) throw new Error("missing fixture process identity")
  const dead = { ...self, pid: 2147483647, processStart: "gone", nativeStart: "gone" }
  const run = createRun(w.home, {
    agent: "codex",
    cwd: repo.dir,
    purpose: { kind: "task", task: taskKey },
    idempotencyKey: "finished",
    nativeSession: "kept-conversation",
  })
  await acquireRunLeases(repo.ctx, run, {
    checkout: repo.dir,
    branch: false,
    task: taskKey,
  })
  const cleanup = {
    complete: false,
    remaining: [],
    unverified: [],
    errors: ["interrupted cleanup"],
    at: new Date().toISOString(),
  }
  updateRun(w.home, run.id, 1, { status: "stopped", host: dead, lead: dead, cleanup })
  const host = {
    protocol: 1 as const,
    run: run.id,
    generation: 1,
    pid: dead.pid,
    processStart: dead.processStart,
    pidDomain: dead.pidDomain,
    socket: "/unused-fixture-socket",
    tokenHash: "synthetic",
    ownerHash: "f".repeat(64),
    agent: run.agent,
    cwd: repo.dir,
    startedAt: run.startedAt,
    status: "stopped" as const,
    lead: dead,
    descendants: [dead],
    cleanup,
  }
  writeHost(w.home, run.id, host)
  const next = createRun(w.home, {
    agent: "codex",
    cwd: repo.dir,
    purpose: { kind: "new-task", request: "next" },
    idempotencyKey: "next",
  })
  const leases = () => Bun.file(join(w.home, "runs", "leases.json")).json()
  return { w, repo, run, next, host, self, leases, task }
}

test("Stop retries unfinished cleanup of a stopped run and releases its checkout", async () => {
  const f = await fixture()
  try {
    const saved = readRun(f.w.home, f.run.id)
    if (!saved) throw new Error("missing fixture run")
    const ended = await controlRun(f.repo.ctx, saved, { action: "stop", generation: 1 })
    expect(ended.cleanup?.complete).toBe(true)
    expect(ended.nativeSession).toBe("kept-conversation")
    expect(await f.leases()).toEqual([])
  } finally {
    await f.w.cleanup()
  }
})

test("new-task admission recovers proven dead terminal generations without resuming them", async () => {
  for (const status of ["stopped", "failed"] as const) {
    const f = await fixture()
    try {
      updateRun(f.w.home, f.run.id, 1, {
        status,
        error: "original failure",
        stoppedAt: "2026-01-01T00:00:00Z",
      })
      await acquireRunLeases(f.repo.ctx, f.next, { checkout: f.repo.dir, branch: true })
      expect(readRun(f.w.home, f.run.id)).toMatchObject({
        generation: 1,
        status,
        cleanup: { complete: true },
        nativeSession: "kept-conversation",
        error: "original failure",
        stoppedAt: "2026-01-01T00:00:00Z",
      })
      expect(readHost(f.w.home, f.run.id)?.cleanup?.complete).toBe(true)
      expect((await f.leases()).map((row: { run: string }) => row.run)).toEqual([f.next.id])
    } finally {
      await f.w.cleanup()
    }
  }
})

test("doctor reports the stopped checkout blocker without writing, and repair uses verified cleanup", async () => {
  const f = await fixture()
  try {
    const before = JSON.stringify(await f.leases())
    const report = await doctorCmd(f.repo.ctx, [])
    expect(report.ok).toBe(true)
    if (!report.ok) throw new Error("doctor failed")
    expect(report.data).toMatchObject({
      consistent: false,
      leases: [{ run: f.run.id, task: `${f.repo.ref.id}~finished` }],
    })
    expect(JSON.stringify(await f.leases())).toBe(before)
    expect(readRun(f.w.home, f.run.id)?.cleanup?.complete).toBe(false)
    const repaired = await doctorCmd(f.repo.ctx, ["--repair"])
    expect(repaired.ok && repaired.data).toMatchObject({ consistent: true, leases: [] })
    expect(await f.leases()).toEqual([])
  } finally {
    await f.w.cleanup()
  }
})

test("a finished or archived task cannot leave a dead run blocking the next branch", async () => {
  for (const archived of [false, true]) {
    const f = await fixture(true)
    try {
      const task = f.task
      if (!task) throw new Error("missing finished fixture task")
      await saveStage(f.repo.ctx, task, "shipped")
      if (archived) await f.repo.ctx.fs.writeFile(join(task.runtimeDir, "archived.json"), "{}")
      const key = `${f.repo.ref.id}~${task.slug}`
      updateRun(f.w.home, f.run.id, 1, {
        task: key,
        cleanup: undefined,
      })
      writeHost(f.w.home, f.run.id, { ...f.host, cleanup: undefined })
      const rows = await f.leases()
      rows[0].task = key
      await Bun.write(join(f.w.home, "runs", "leases.json"), JSON.stringify(rows))

      await acquireRunLeases(f.repo.ctx, f.next, { checkout: f.repo.dir, branch: true })

      expect((await f.leases()).map((row: { run: string }) => row.run)).toEqual([f.next.id])
      expect(readRun(f.w.home, f.run.id)?.nativeSession).toBe("kept-conversation")
    } finally {
      await f.w.cleanup()
    }
  }
})

test("lease refusals name the agent that holds the task, folder or conversation, without ids", async () => {
  const f = await fixture()
  try {
    updateRun(f.w.home, f.run.id, 1, { host: f.self })
    writeHost(f.w.home, f.run.id, {
      ...f.host,
      pid: f.self.pid,
      processStart: f.self.processStart,
      pidDomain: f.self.pidDomain,
    })
    const rows = await f.leases()
    rows[0].session = "kept-conversation"
    await Bun.write(join(f.w.home, "runs", "leases.json"), JSON.stringify(rows))
    for (const input of [
      { checkout: f.repo.dir, branch: true },
      { checkout: f.repo.dir, task: `${f.repo.ref.id}~finished` },
      { checkout: f.repo.dir, session: "kept-conversation" },
    ]) {
      // Named as the person knows it: the task's words, no run or project id.
      const refused = await acquireRunLeases(f.repo.ctx, f.next, input).then(
        () => "",
        (cause: Error) => cause.message,
      )
      expect(refused).toStartWith("The agent on “finished”")
      expect(refused).toContain("that agent first")
      expect(refused).not.toContain(f.run.id)
      expect(refused).not.toContain(f.repo.ref.id)
    }
  } finally {
    await f.w.cleanup()
  }
})

test("doctor names a live checkout holder without treating active work as inconsistent", async () => {
  const f = await fixture()
  try {
    updateRun(f.w.home, f.run.id, 1, { status: "running", host: f.self, cleanup: undefined })
    writeHost(f.w.home, f.run.id, {
      ...f.host,
      pid: f.self.pid,
      processStart: f.self.processStart,
      pidDomain: f.self.pidDomain,
      status: "running",
      cleanup: undefined,
    })
    const before = JSON.stringify(await f.leases())
    const report = await doctorCmd(f.repo.ctx, [])
    expect(report.ok && report.data).toMatchObject({
      consistent: true,
      leases: [],
      checkout_holders: [{ run: f.run.id, task: `${f.repo.ref.id}~finished`, status: "running" }],
    })
    expect(JSON.stringify(await f.leases())).toBe(before)
    expect(identityState(f.self)).toBe("live")
  } finally {
    await f.w.cleanup()
  }
})

test("admission recovers a dead host even when the run still says running", async () => {
  const f = await fixture()
  try {
    updateRun(f.w.home, f.run.id, 1, { status: "running" })
    await acquireRunLeases(f.repo.ctx, f.next, { checkout: f.repo.dir, branch: true })
    expect(readRun(f.w.home, f.run.id)).toMatchObject({
      status: "stopped",
      cleanup: { complete: true },
    })
    expect((await f.leases()).map((row: { run: string }) => row.run)).toEqual([f.next.id])
  } finally {
    await f.w.cleanup()
  }
})

test("matching host-only evidence can prove cleanup when the run has no host identity", async () => {
  const f = await fixture()
  try {
    updateRun(f.w.home, f.run.id, 1, { host: undefined })
    await acquireRunLeases(f.repo.ctx, f.next, { checkout: f.repo.dir, branch: true })
    expect(readRun(f.w.home, f.run.id)?.cleanup?.complete).toBe(true)
    expect((await f.leases()).map((row: { run: string }) => row.run)).toEqual([f.next.id])
  } finally {
    await f.w.cleanup()
  }
})

test("admission does not rewrite a newer run while its previous host record remains", async () => {
  const f = await fixture()
  try {
    const before = updateRun(f.w.home, f.run.id, 1, { status: "validated" })
    writeHost(f.w.home, f.run.id, { ...f.host, generation: 0 })
    await expect(
      acquireRunLeases(f.repo.ctx, f.next, { checkout: f.repo.dir, branch: true }),
    ).rejects.toThrow("still uses this folder")
    expect(readRun(f.w.home, f.run.id)).toEqual(before)
  } finally {
    await f.w.cleanup()
  }
})

test("host-only cleanup never frees live, newer-generation or unverified ownership", async () => {
  for (const state of ["live", "generation", "descendant"] as const) {
    const f = await fixture()
    try {
      updateRun(f.w.home, f.run.id, 1, { host: undefined })
      if (state === "live")
        writeHost(f.w.home, f.run.id, {
          ...f.host,
          pid: f.self.pid,
          processStart: f.self.processStart,
          pidDomain: f.self.pidDomain,
        })
      else if (state === "generation") writeHost(f.w.home, f.run.id, { ...f.host, generation: 2 })
      else
        writeHost(f.w.home, f.run.id, {
          ...f.host,
          descendants: [{ ...f.self, knownBy: "inherited", ownerHash: "0".repeat(64) }],
        })
      const before = JSON.stringify(await f.leases())
      await expect(
        acquireRunLeases(f.repo.ctx, f.next, { checkout: f.repo.dir, branch: true }),
      ).rejects.toThrow("still uses this folder")
      expect(JSON.stringify(await f.leases())).toBe(before)
      expect(readRun(f.w.home, f.run.id)?.cleanup?.complete).toBe(false)
    } finally {
      await f.w.cleanup()
    }
  }
})

test("shipping or archiving never drops a live session checkout lease", async () => {
  for (const archived of [false, true]) {
    const f = await fixture(true)
    try {
      const task = f.task
      if (!task) throw new Error("missing finished fixture task")
      await saveStage(f.repo.ctx, task, "shipped")
      if (archived) await f.repo.ctx.fs.writeFile(join(task.runtimeDir, "archived.json"), "{}")
      const key = `${f.repo.ref.id}~${task.slug}`
      updateRun(f.w.home, f.run.id, 1, {
        task: key,
        host: f.self,
        status: "running",
        cleanup: undefined,
      })
      writeHost(f.w.home, f.run.id, {
        ...f.host,
        pid: f.self.pid,
        processStart: f.self.processStart,
        pidDomain: f.self.pidDomain,
        status: "running",
        cleanup: undefined,
      })
      const rows = await f.leases()
      rows[0].task = key
      await Bun.write(join(f.w.home, "runs", "leases.json"), JSON.stringify(rows))
      const before = JSON.stringify(await f.leases())

      await expect(
        acquireRunLeases(f.repo.ctx, f.next, { checkout: f.repo.dir, branch: true }),
      ).rejects.toThrow("still uses this folder")

      await expect(
        acquireRunLeases(f.repo.ctx, f.next, { checkout: f.repo.dir, branch: true }),
      ).rejects.toThrow("The agent on “finished task with a kept conversation”")
      const report = await doctorCmd(f.repo.ctx, [])
      expect(report.ok && report.data).toMatchObject({
        checkout_holders: [{ run: f.run.id, task: key, needs_attention: false }],
      })
      expect(JSON.stringify(await f.leases())).toBe(before)
      expect(identityState(f.self)).toBe("live")
    } finally {
      await f.w.cleanup()
    }
  }
})

test("a failed run without cleanup evidence retains its live leftover until explicit Stop", async () => {
  const f = await fixture()
  const secret = "a".repeat(64)
  const child = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], {
    env: { HOME: f.w.root, [OWNER_ENV]: secret },
    stdout: "ignore",
    stderr: "ignore",
  })
  try {
    const identity = processIdentity(child.pid, "inherited")
    if (!identity) throw new Error("missing leftover identity")
    identity.ownerHash = ownerHash(secret)
    updateRun(f.w.home, f.run.id, 1, {
      status: "failed",
      cleanup: undefined,
      error: "original launch failure",
    })
    writeHost(f.w.home, f.run.id, {
      ...f.host,
      cleanup: undefined,
      ownerHash: identity.ownerHash,
      descendants: [identity],
    })
    await settleDeadHost(f.w.home, f.run.id, 1)
    expect(identityState(identity)).toBe("live")
    await expect(
      acquireRunLeases(f.repo.ctx, f.next, { checkout: f.repo.dir, branch: true }),
    ).rejects.toThrow("still uses this folder")
    await doctorCmd(f.repo.ctx, ["--repair"])
    expect(identityState(identity)).toBe("live")
    expect(await f.leases()).toHaveLength(1)
    const run = readRun(f.w.home, f.run.id)
    if (!run) throw new Error("missing run")
    expect(
      (await controlRun(f.repo.ctx, run, { action: "stop", generation: 1 })).cleanup?.complete,
    ).toBe(true)
    expect(readRun(f.w.home, f.run.id)).toMatchObject({
      status: "failed",
      error: "original launch failure",
    })
    expect(identityState(identity)).toBe("dead")
    expect(await f.leases()).toEqual([])
  } finally {
    child.kill()
    await child.exited
    await f.w.cleanup()
  }
})

test("an inspection without a host preserves incomplete cleanup and its process witnesses", async () => {
  const f = await fixture()
  try {
    const cleanup = {
      ...f.host.cleanup,
      unverified: [{ ...f.self, knownBy: "inherited" as const, ownerHash: "0".repeat(64) }],
    }
    updateRun(f.w.home, f.run.id, 1, { status: "stopping", cleanup })
    await f.repo.ctx.fs.remove(join(f.w.home, "runs", f.run.id, "host.json"))
    const report = await doctorCmd(f.repo.ctx, ["--repair"])
    expect(report.ok && report.data).toMatchObject({ consistent: false })
    expect(readRun(f.w.home, f.run.id)?.cleanup).toEqual(cleanup)
    expect(await f.leases()).toHaveLength(1)
  } finally {
    await f.w.cleanup()
  }
})

test("a stale cleanup result cannot overwrite a concurrent completed Stop", async () => {
  const f = await fixture()
  try {
    const snapshot = updateRun(f.w.home, f.run.id, 1, { status: "stopping" })
    const pending = reconcileRuns(f.w.home, [snapshot])
    const cleanup = { ...f.host.cleanup, complete: true, errors: [] }
    const newer = updateRun(f.w.home, f.run.id, 1, {
      status: "failed",
      cleanup,
      error: "newer recorded failure",
      stoppedAt: "2026-02-01T00:00:00Z",
    })
    writeHost(f.w.home, f.run.id, { ...f.host, cleanup })
    await pending
    expect(readRun(f.w.home, f.run.id)).toEqual(newer)
    expect(readHost(f.w.home, f.run.id)?.cleanup).toEqual(cleanup)
  } finally {
    await f.w.cleanup()
  }
})

test("dead stopping hosts can finish recovery without an App restart", async () => {
  for (const status of ["stopping"] as const) {
    const f = await fixture()
    try {
      updateRun(f.w.home, f.run.id, 1, { status })
      await acquireRunLeases(f.repo.ctx, f.next, { checkout: f.repo.dir, branch: true })
      expect(readRun(f.w.home, f.run.id)).toMatchObject({
        status: "stopped",
        cleanup: { complete: true },
      })
      expect(readHost(f.w.home, f.run.id)?.cleanup?.complete).toBe(true)
    } finally {
      await f.w.cleanup()
    }
  }
})

test("host-only cleanup evidence protects leases, retention and Resume when the run looks clean", async () => {
  const f = await fixture()
  try {
    updateRun(f.w.home, f.run.id, 1, { cleanup: { ...f.host.cleanup, complete: true, errors: [] } })
    await expect(releaseRunLeases(f.repo.ctx, f.run.id, 1)).rejects.toThrow("lease remains held")
    expect(await pruneCompletedRun(f.repo.ctx, f.run.id, 1)).toBe(false)
    expect(() => nextGeneration(f.w.home, f.run.id, 1)).toThrow("cleanup must finish")
    const unverified = { ...f.self, knownBy: "inherited" as const, ownerHash: "0".repeat(64) }
    writeHost(f.w.home, f.run.id, {
      ...f.host,
      cleanup: { ...f.host.cleanup, complete: true, errors: [] },
      descendants: [unverified],
    })
    await expect(releaseRunLeases(f.repo.ctx, f.run.id, 1)).rejects.toThrow("lease remains held")
    expect(await pruneCompletedRun(f.repo.ctx, f.run.id, 1)).toBe(false)
    expect(() => nextGeneration(f.w.home, f.run.id, 1)).toThrow("cleanup must finish")
  } finally {
    await f.w.cleanup()
  }
})

test("admission and doctor repair preserve live, unverified, missing or mismatched ownership", async () => {
  for (const state of [
    "live",
    "unverified",
    "descendant",
    "generation",
    "lease-generation",
    "missing",
    "missing-run",
  ] as const) {
    const f = await fixture()
    try {
      if (state === "live" || state === "unverified") {
        const identity =
          state === "live"
            ? f.self
            : { ...f.self, knownBy: "inherited" as const, ownerHash: "0".repeat(64) }
        updateRun(f.w.home, f.run.id, 1, { host: identity })
        writeHost(f.w.home, f.run.id, {
          ...f.host,
          pid: f.self.pid,
          processStart: f.self.processStart,
          pidDomain: f.self.pidDomain,
        })
      } else if (state === "descendant") {
        const unverified = { ...f.self, knownBy: "inherited" as const, ownerHash: "0".repeat(64) }
        writeHost(f.w.home, f.run.id, { ...f.host, descendants: [unverified] })
      } else if (state === "generation") writeHost(f.w.home, f.run.id, { ...f.host, generation: 2 })
      else if (state === "lease-generation") {
        const rows = await f.leases()
        rows[0].generation = 2
        await Bun.write(join(f.w.home, "runs", "leases.json"), JSON.stringify(rows))
      } else if (state === "missing-run")
        await f.repo.ctx.fs.remove(join(f.w.home, "runs", f.run.id, "run.json"))
      else await f.repo.ctx.fs.remove(join(f.w.home, "runs", f.run.id, "host.json"))
      const before = JSON.stringify(await f.leases())
      await expect(
        acquireRunLeases(f.repo.ctx, f.next, { checkout: f.repo.dir, branch: true }),
      ).rejects.toThrow("still uses this folder")
      expect(JSON.stringify(await f.leases())).toBe(before)
      if (state !== "missing-run")
        expect(readRun(f.w.home, f.run.id)?.cleanup?.complete).toBe(false)
      const report = await doctorCmd(f.repo.ctx, ["--repair"])
      expect(report.ok && report.data).toMatchObject({
        consistent: false,
        leases: [{ run: f.run.id }],
      })
      expect(JSON.stringify(await f.leases())).toBe(before)
    } finally {
      await f.w.cleanup()
    }
  }
})

test("a stop whose host has written its last record but is still exiting waits for it, then frees the checkout", async () => {
  const f = await fixture()
  const exiting = Bun.spawn(["sleep", "600"], { stdin: "ignore", stdout: "ignore" })
  try {
    const host = processIdentity(exiting.pid, "host")
    if (!host) throw new Error("missing exiting host identity")
    const cleanup = { ...f.host.cleanup, complete: true, errors: [] }
    const { pid, processStart, pidDomain } = host
    writeHost(f.w.home, f.run.id, { ...f.host, pid, processStart, pidDomain, cleanup })
    updateRun(f.w.home, f.run.id, 1, { host, cleanup })
    const run = readRun(f.w.home, f.run.id)
    if (!run) throw new Error("missing run")
    let outcome = "waiting"
    const stopped = awaitStopped(f.repo.ctx, run).then(
      () => {
        outcome = "stopped"
      },
      (cause) => {
        outcome = String(cause)
      },
    )
    await Bun.sleep(100)
    expect(outcome).toBe("waiting")
    expect(await f.leases()).toHaveLength(1)
    exiting.kill()
    await stopped
    expect(outcome).toBe("stopped")
    expect(await f.leases()).toEqual([])
  } finally {
    exiting.kill()
    await exiting.exited
    await f.w.cleanup()
  }
})
