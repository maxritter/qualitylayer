import { expect, spyOn, test } from "bun:test"
import { existsSync, rmSync } from "node:fs"
import { Server } from "node:net"
import { join } from "node:path"
import type { ProcessIdentity, RunRecord } from "../../src/core/run/contracts.ts"
import { controlRun } from "../../src/core/run/control.ts"
import { runAgentHost } from "../../src/core/run/host.ts"
import { recoverInterruptedRuns } from "../../src/core/run/recovery.ts"
import {
  connectHost,
  createRun,
  type HostConnection,
  identityState,
  readHost,
  readRun,
  runDir,
  updateRun,
  writeHost,
  writeLaunch,
} from "../../src/core/run/registry.ts"
import { connectOrRevive } from "../../src/core/run/settle.ts"
import { realCtx } from "../../src/ctx.ts"
import { fakePtyAgent } from "../helpers/ptyAgent.ts"
import { BINARY, tmpRepo } from "../helpers/tmpRepo.ts"
import { budget } from "../helpers/windowsBudget.ts"

const windows = process.platform === "win32"

async function until(check: () => boolean, ms = budget(10000)) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error("crash recovery evidence timed out")
    await Bun.sleep(20)
  }
}

/**
 * A running run whose machine lost power: host and agent die without cleanup, the restart empties
 * /tmp with the host socket, and a root-owned process this user cannot read now holds the old PIDs.
 */
async function crashedRun() {
  const repo = await tmpRepo()
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const home = ctx.home
  const run = createRun(home, {
    agent: "codex",
    cwd: repo.repo,
    purpose: { kind: "new-task", request: "crash" },
    idempotencyKey: "crash",
  })
  writeLaunch(home, run.id, {
    argv: [fakePtyAgent(repo.root), "--trusted"],
    cwd: repo.repo,
    env: { HOME: repo.home, PATH: process.env.PATH ?? "", QUALITYLAYER_RUN: run.id },
    cols: 80,
    rows: 24,
    colors: { fg: 0, bg: 0xffffff, cursor: 0 },
  })
  const host = Bun.spawn([BINARY, "agent-host", "--run", run.id], {
    cwd: repo.repo,
    env: repo.env,
    stdout: "ignore",
    stderr: "pipe",
  })
  const cleanup = async () => {
    if (host.exitCode === null) host.kill("SIGKILL")
    await host.exited
    repo.cleanup()
  }
  try {
    await until(() => readRun(home, run.id)?.status === "running" && !!readHost(home, run.id)?.lead)
    const record = readHost(home, run.id)
    if (!record?.lead) throw new Error("fixture host has no lead")
    // Windows has no process groups: the lead and the host are ended one by one, and the host's
    // pipe goes with its process (nothing removes it like a /tmp cleanup removes a socket file).
    if (windows) process.kill(record.lead.pid, "SIGKILL")
    else process.kill(-record.lead.pid, "SIGKILL")
    process.kill(host.pid, "SIGKILL")
    await host.exited
    await until(() => identityState(record.lead as NonNullable<typeof record.lead>) === "dead")
    if (!windows) rmSync(record.socket, { force: true })
    // The restart gave these numbers to other programs: a live process stands in for each, started
    // at another time than the recorded one (a Windows identity is its process's start time).
    const reused = <T extends ProcessIdentity>(identity: T): T =>
      windows
        ? { ...identity, pid: process.pid, processStart: "previous-boot:100" }
        : {
            ...identity,
            pid: 1,
            ...(identity.pgid === undefined ? {} : { pgid: 1 }),
            nativeStart:
              process.platform === "linux" ? "linux:previous-boot:100" : "darwin:1000000000:0",
          }
    const lead = reused(record.lead)
    // The host record and the run name the same host (recovery refuses a run whose two disagree).
    writeHost(home, run.id, {
      ...record,
      ...(windows ? { pid: process.pid, processStart: "previous-boot:100" } : { pid: 1 }),
      lead,
      descendants: (record.descendants ?? []).map(reused),
    })
    const saved = readRun(home, run.id) as RunRecord
    updateRun(home, run.id, run.generation, {
      host: reused(saved.host as ProcessIdentity),
      lead,
    })
    expect(existsSync(join(runDir(home, run.id), "token"))).toBe(true)
    return { ctx, home, run: readRun(home, run.id) as RunRecord, cleanup }
  } catch (cause) {
    await cleanup()
    throw cause
  }
}

function ended(home: string, id: string) {
  const run = readRun(home, id) as RunRecord
  expect(run.cleanup?.complete).toBe(true)
  expect(run.status).toBe("stopped")
  expect(existsSync(join(runDir(home, id), "token"))).toBe(false)
}

// A Windows host listens on a named pipe, which no /tmp cleanup removes, and has no SIGUSR2 to
// listen again on: it never advertises revival, and connectOrRevive is a plain connect to it.
test("a starting host advertises socket revival only after its signal handler is installed", async () => {
  const repo = await tmpRepo()
  const home = repo.env.QUALITYLAYER_HOME as string
  const run = createRun(home, {
    agent: "codex",
    cwd: repo.repo,
    purpose: { kind: "new-task", request: "startup socket capability" },
    idempotencyKey: "startup-socket-capability",
  })
  writeLaunch(home, run.id, {
    argv: [fakePtyAgent(repo.root), "--trusted"],
    cwd: repo.repo,
    env: { HOME: repo.home, PATH: process.env.PATH ?? "", QUALITYLAYER_RUN: run.id },
    cols: 80,
    rows: 24,
    colors: { fg: 0, bg: 0xffffff, cursor: 0 },
  })
  const original = Server.prototype.listen
  let release: (() => void) | undefined
  const listen = spyOn(Server.prototype, "listen").mockImplementation(function (
    this: Server,
    ...args: unknown[]
  ) {
    release = () => {
      Reflect.apply(original, this, args)
    }
    return this
  })
  const running = runAgentHost(home, run.id)
  let connection: HostConnection | undefined
  try {
    await until(() => release !== undefined)
    const pending = readHost(home, run.id)
    expect(pending?.status).toBe("starting")
    expect(pending?.socketRevive).toBeUndefined()
    expect(existsSync(pending?.socket ?? "")).toBe(false)
    await expect(connectOrRevive(home, run.id)).rejects.toMatchObject({ code: "ENOENT" })
    release?.()
    release = undefined
    await until(() => readHost(home, run.id)?.status === "running")
    expect(readHost(home, run.id)?.socketRevive).toBe(windows ? undefined : true)
    connection = await connectOrRevive(home, run.id)
    expect(connection.ready.generation).toBe(run.generation)
  } finally {
    release?.()
    listen.mockRestore()
    if (!connection) {
      await until(() => readHost(home, run.id)?.status === "running")
      connection = await connectHost(home, run.id)
    }
    connection.send({ type: "control", action: "stop", generation: run.generation })
    expect(await running).toBe(0)
    connection.close()
    repo.cleanup()
  }
})

test("a live host whose socket a /tmp cleanup removed listens again; an older host is never signalled", async () => {
  const repo = await tmpRepo()
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const home = ctx.home
  const run = createRun(home, {
    agent: "codex",
    cwd: repo.repo,
    purpose: { kind: "new-task", request: "socket removed" },
    idempotencyKey: "socket-removed",
  })
  writeLaunch(home, run.id, {
    argv: [fakePtyAgent(repo.root), "--trusted"],
    cwd: repo.repo,
    env: { HOME: repo.home, PATH: process.env.PATH ?? "", QUALITYLAYER_RUN: run.id },
    cols: 80,
    rows: 24,
    colors: { fg: 0, bg: 0xffffff, cursor: 0 },
  })
  const host = Bun.spawn([BINARY, "agent-host", "--run", run.id], {
    cwd: repo.repo,
    env: repo.env,
    stdout: "ignore",
    stderr: "pipe",
  })
  let attached: HostConnection | undefined
  try {
    await until(() => readRun(home, run.id)?.status === "running" && !!readHost(home, run.id)?.lead)
    const record = readHost(home, run.id)
    if (!record) throw new Error("fixture host is missing")
    expect(record.socketRevive).toBe(windows ? undefined : true)
    attached = await connectHost(home, run.id)
    let replayed = false
    let resized = false
    attached.onFrame((frame) => {
      if (frame.type === "replay-end") replayed = true
      if (frame.type === "status" && frame.cols === 91 && frame.rows === 27) resized = true
    })
    attached.send({ type: "attach", generation: run.generation })
    await until(() => replayed)
    if (windows) {
      // The pipe stays while its host lives, so connectOrRevive is a plain connect to it.
      const again = await connectOrRevive(home, run.id)
      expect(again.ready.run).toBe(run.id)
      again.close()
    } else {
      rmSync(record.socket, { force: true })
      await expect(connectHost(home, run.id)).rejects.toMatchObject({ code: "ENOENT" })
      // A host from before socket revival would die of the signal: it is left alone.
      writeHost(home, run.id, { ...record, socketRevive: undefined })
      await expect(connectOrRevive(home, run.id)).rejects.toMatchObject({ code: "ENOENT" })
      expect(host.exitCode).toBeNull()
      writeHost(home, run.id, record)
      const revived = await connectOrRevive(home, run.id)
      expect(revived.ready.run).toBe(run.id)
      revived.close()
    }
    attached.send({ type: "resize", cols: 91, rows: 27 })
    await until(() => resized)
    expect(attached.socket.destroyed).toBe(false)
    const stopped = await controlRun(ctx, readRun(home, run.id) as RunRecord, {
      action: "stop",
      generation: run.generation,
    })
    expect(stopped.status).toBe("stopped")
    await host.exited
    expect(existsSync(record.socket)).toBe(false)
  } finally {
    attached?.close()
    if (host.exitCode === null) host.kill("SIGKILL")
    await host.exited
    repo.cleanup()
  }
})

test("startup recovery settles every run a crash left without a host", async () => {
  const { ctx, home, run, cleanup } = await crashedRun()
  try {
    await recoverInterruptedRuns(ctx, {
      prepareResume: async () => {
        throw new Error("synthetic: no resume in this check")
      },
    })
    ended(home, run.id)
  } finally {
    await cleanup()
  }
})

test("Stop on a run whose host died with its machine ends it instead of failing to connect", async () => {
  const { ctx, home, run, cleanup } = await crashedRun()
  try {
    const stopped = await controlRun(ctx, run, { action: "stop", generation: run.generation })
    expect(stopped.status).toBe("stopped")
    ended(home, run.id)
  } finally {
    await cleanup()
  }
})

test("Resume on a run whose host died with its machine proceeds to the relaunch", async () => {
  const { ctx, home, run, cleanup } = await crashedRun()
  try {
    await expect(
      controlRun(
        ctx,
        run,
        { action: "resume", generation: run.generation, mode: "continue" },
        {
          prepareResume: async () => {
            throw new Error("synthetic: reached the relaunch")
          },
        },
      ),
    ).rejects.toThrow(/synthetic: reached the relaunch|native session is gone/)
    ended(home, run.id)
  } finally {
    await cleanup()
  }
})
