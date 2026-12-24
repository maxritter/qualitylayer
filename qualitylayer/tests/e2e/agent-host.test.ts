import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test as nativeTest,
  spyOn,
} from "bun:test"
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { connect, Server, Socket } from "node:net"
import { join } from "node:path"
import { createHeadlessTerminal } from "restty/headless"
import { lockPath as gateLockPath } from "../../src/core/gate/lock.ts"
import { powershell } from "../../src/core/platform.ts"
import type { ProcessIdentity } from "../../src/core/run/contracts.ts"
import { runAgentHost } from "../../src/core/run/host.ts"
import {
  nativeProcess,
  OWNER_ENV,
  ownerHash,
  processOwnerHash,
} from "../../src/core/run/processes.ts"
import {
  encodeFrame,
  FrameDecoder,
  type HostFrame,
  LIMITS,
  PROTOCOL_VERSION,
} from "../../src/core/run/protocol.ts"
import * as runRegistry from "../../src/core/run/registry.ts"
import {
  cleanupOwned,
  connectHost,
  createRun,
  type HostConnection,
  identityState,
  processIdentity,
  readHost,
  readRun,
  reconcileRuns,
  runDir,
  signalOwned,
  updateRun,
  writeHost,
  writeLaunch,
} from "../../src/core/run/registry.ts"
import { screenText } from "../../src/core/run/restore.ts"
import { typedMessage } from "../../src/core/run/send-message.ts"
import { windowsJobMembers } from "../../src/core/run/windows.ts"
import { realCtx } from "../../src/ctx.ts"
import { TerminalReceiver } from "../../src/ui/agent-window/transport.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { nativeProcessEvidence } from "../helpers/nativeProcessEvidence.ts"
import { fakePtyAgent } from "../helpers/ptyAgent.ts"
import { type StalledViewer, stalledViewer } from "../helpers/stalledViewer.ts"
import { BINARY, ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"
import { budget } from "../helpers/windowsBudget.ts"

// The tests that push megabytes through a host to cross its byte limits (the late attachments, the
// replays, the slow viewer) take their agent's output over pipes in this process on Windows, where
// ConPTY renders a screen instead of passing the bytes (see `launch`).
const floodsPiped = process.platform === "win32"

// The hosts run in this process: each is over before the next test starts. A host's Stop ends every
// program of its Job for up to six seconds, and a test that starts one of its own meanwhile (a `git init`
// of the next fixture was ended with exit 1) is one of them.
const hostings: Promise<unknown>[] = []
afterEach(async () => {
  await Promise.race([Promise.allSettled(hostings.splice(0)), Bun.sleep(budget(20_000))])
})

const test = (name: string, body: () => unknown) => nativeTest(name, body as () => Promise<unknown>)

/**
 * Tests that each launch a host of their own and share nothing in this process (no spy, no
 * module state) are registered together at the end of the file and run side by side. Their
 * time is mostly waiting: the host's five-second SIGTERM grace for a helper that ignores it,
 * or an exit to observe. `slow` ones (the grace) start in one group, the quick ones in another,
 * so a group's duration is that of its slowest member.
 */
const independent: {
  name: string
  run: () => Promise<unknown>
  slow: boolean
}[] = []
function alongside(slow: boolean, name: string, run: () => Promise<unknown>) {
  independent.push({ name, run, slow })
}

// What the host queued for each socket it wrote to (in this process, where the flood tests host their
// runs): a viewer that was never dropped is explained by how much the host thought it had queued.
const queued = new Map<
  Socket,
  {
    most: number
    written: number
    refused: number
    buffer: number
    handle: number
    needDrain: number
  }
>()
if (floodsPiped) {
  const write = Socket.prototype.write
  spyOn(Socket.prototype, "write").mockImplementation(function (this: Socket, ...args: never[]) {
    const result = Reflect.apply(write, this, args)
    const seen = queued.get(this)
    const handle = (this as unknown as { _handle?: { writeQueueSize?: number } })._handle
    queued.set(this, {
      most: Math.max(seen?.most ?? 0, this.writableLength),
      written: this.bytesWritten,
      refused: (seen?.refused ?? 0) + (result === false ? 1 : 0),
      buffer: Math.max(seen?.buffer ?? 0, this.bufferSize ?? 0),
      handle: Math.max(seen?.handle ?? 0, handle?.writeQueueSize ?? 0),
      needDrain: (seen?.needDrain ?? 0) + (this.writableNeedDrain ? 1 : 0),
    })
    return result
  } as never)
}

/** A stalled viewer is dropped by the host; if it is not, the failure says what the host had queued. */
async function untilDropped(viewer: StalledViewer) {
  try {
    await until(() => viewer.dropped())
  } catch (cause) {
    const sockets = [...queued.values()]
      .sort((a, b) => b.written - a.written)
      .slice(0, 5)
      .map(
        (entry) =>
          `${entry.written} written, at most ${entry.most} waiting (bufferSize ${entry.buffer}, handle queue ${entry.handle}), write() said stop ${entry.refused} times, needDrain seen ${entry.needDrain} times`,
      )
    throw new Error(
      `${String(cause)}; the viewer ${viewer.state()}; the host's biggest sockets: ${sockets.join(" | ")}`,
    )
  }
}

async function until(check: () => boolean, ms = budget(10000)) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting for host evidence")
    await Bun.sleep(20)
  }
}
/**
 * Answers the fake agent's trust question and returns once the agent has read the key. The next
 * input then reaches it as a separate read, which a fixed pause cannot promise on a busy machine:
 * a trust chunk that arrives together with a command swallows the command.
 */
async function trust(fixture: { root: string }, connection: HostConnection) {
  connection.send({ type: "input", data: new TextEncoder().encode("\r") })
  await until(() =>
    readFileSync(join(fixture.root, "events.jsonl"), "utf8").includes("synthetic-input"),
  )
}
async function waitForFloodApplied(fixture: { root: string }, ms = budget(10000)) {
  const events = join(fixture.root, "events.jsonl")
  await until(() => readFileSync(events, "utf8").includes('"event":"synthetic-flood-applied"'), ms)
}

function textOfDiagnostic(frames: HostFrame[]) {
  return Buffer.concat(
    frames
      .slice(-8)
      .flatMap((frame) =>
        frame.type === "output" || frame.type === "replay-chunk" ? [Buffer.from(frame.data)] : [],
      ),
  )
    .toString("utf8")
    .slice(-4096)
}

function pausedSplitAgent(root: string): string {
  const source = readFileSync(join(import.meta.dir, "../helpers/ptyAgent.ts"), "utf8").split(
    "// executable source\n",
  )[1]
  if (!source?.includes('print("\\x1b[31")\n      setTimeout(() => {'))
    throw new Error("the synthetic split continuation changed")
  return fakeExecutable(
    root,
    "codex",
    `import {existsSync} from "node:fs";
function holdSplitContinuation(resume) {
  const timer = setInterval(() => {
    if (existsSync(${JSON.stringify(join(root, "split-release"))})) { clearInterval(timer); resume(); }
  }, 10);
}
${source.replace("setTimeout(() => {", "holdSplitContinuation(() => {")}`,
  )
}

test("host persists precise lead ownership before bind and publishes running only after its listener binds", async () => {
  const fixture = await tmpRepo()
  const home = fixture.env.QUALITYLAYER_HOME as string
  const run = createRun(home, {
    agent: "other",
    cwd: fixture.repo,
    purpose: { kind: "new-task", request: "listener readiness" },
    idempotencyKey: "listener-readiness",
  })
  writeLaunch(home, run.id, {
    argv: [fakeExecutable(fixture.root, "ready-agent", "setInterval(()=>{},1000)")],
    cwd: fixture.repo,
    env: fixture.env,
    cols: 30,
    rows: 8,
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
    // The precise identity is the OS's own: the kernel's start record, or on Windows the named Job.
    expect(
      process.platform === "win32" ? pending?.lead?.windowsJob : pending?.lead?.nativeStart,
    ).toBeTruthy()
    expect(identityState(pending?.lead as ProcessIdentity)).toBe("live")
    expect(readRun(home, run.id)?.lead).toEqual(pending?.lead)
    expect(pending?.status).toBe("starting")
    expect(readRun(home, run.id)?.status).toBe("starting")
    expect(existsSync(pending?.socket ?? "")).toBe(false)
    release?.()
    release = undefined
    await until(() => readHost(home, run.id)?.status === "running")
    connection = await connectHost(home, run.id)
    expect(connection.ready.run).toBe(run.id)
    expect(connection.ready.generation).toBe(run.generation)
    expect(readRun(home, run.id)?.status).toBe("running")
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
    expect(readHost(home, run.id)?.cleanup?.complete).toBe(true)
    expect(existsSync(readHost(home, run.id)?.socket ?? "")).toBe(false)
    fixture.cleanup()
  }
})

test("output-only ownership scans keep host metadata quiet while a real owned child still publishes and is reaped", async () => {
  const fixture = await tmpRepo()
  const home = fixture.env.QUALITYLAYER_HOME as string
  const ready = join(fixture.root, "producer-ready"),
    childFile = join(fixture.root, "producer-child")
  const program = fakeExecutable(
    fixture.root,
    "quiet-roster-agent",
    `
import {writeFileSync} from "node:fs";
process.stdin.setRawMode(true); process.stdin.resume();
let buffered="";
process.stdin.on("data",(bytes)=>{
 if(bytes.includes(3)) process.exit(0);
 buffered+=bytes.toString();
 for(;;){ const at=buffered.search(/[\\r\\n]/); if(at<0)break; const command=buffered.slice(0,at); buffered=buffered.slice(at+1);
  if(command==="child") {const child=Bun.spawn([process.execPath,"-e","setInterval(()=>{},1000)"],{stdin:"ignore",stdout:"ignore",stderr:"ignore",env:{...process.env,BUN_BE_BUN:"1"}});writeFileSync(${JSON.stringify(childFile)},String(child.pid));}
  if(command==="output"||command==="child") process.stdout.write("OUTPUT ONLY\\r\\n");
 }
});
writeFileSync(${JSON.stringify(ready)},"ready");
`,
  )
  const run = createRun(home, {
    agent: "codex",
    cwd: fixture.repo,
    purpose: { kind: "new-task", request: "quiet roster" },
    idempotencyKey: "quiet-roster",
  })
  writeLaunch(home, run.id, {
    argv: [program],
    cwd: fixture.repo,
    env: fixture.env,
    cols: 30,
    rows: 8,
    colors: { fg: 0, bg: 0xffffff, cursor: 0 },
  })
  const actual = runRegistry.ownedProcesses
  let scans = 0
  const scanned = spyOn(runRegistry, "ownedProcesses").mockImplementation((...args) => {
    const rows = actual(...args)
    scans++
    return scans % 2 === 0
      ? rows
          .reverse()
          .map((row) => Object.fromEntries(Object.entries(row).reverse()) as ProcessIdentity)
      : rows
  })
  const running = runAgentHost(home, run.id)
  let connection: HostConnection | undefined, childIdentity: ProcessIdentity | undefined
  try {
    await until(() => existsSync(ready) && readHost(home, run.id)?.status === "running")
    connection = await connectHost(home, run.id)
    const file = join(runDir(home, run.id), "host.json")
    const live = connection
    /**
     * A keystroke is noted in the host record, at most once a second. This sends one and waits for the
     * note to be on disk (a keystroke inside the last second is not written, so it is sent again).
     */
    const keystrokeNoted = async () => {
      for (;;) {
        const sentAt = Date.now()
        live.send({ type: "input", data: Buffer.from("output\r") })
        try {
          await until(() => (readHost(home, run.id)?.lastInputAt ?? 0) >= sentAt, 1200)
          return
        } catch {}
      }
    }
    /**
     * The output-only scan after a keystroke that the note's second already covers writes nothing:
     * the baseline is taken as the note lands, so only the scan can have changed the record.
     */
    const outputScanLeavesRecord = async () => {
      await keystrokeNoted()
      const baseline = statSync(file, { bigint: true })
      const facts = () => {
        const {
          lastInputAt: _typed,
          descendants: _members,
          ...rest
        } = readHost(home, run.id) as Record<string, unknown>
        return rest
      }
      const baselineFacts = facts()
      const before = scans
      live.send({ type: "input", data: Buffer.from("output\r") })
      await until(() => scans > before)
      if (process.platform === "win32") {
        // The second keystroke's note is written a second after the first (at most once a second). On
        // Windows the first run saw the file replaced inside this wait, which that note explains, and the
        // Job's roster holds ConPTY's own helper processes, which come and go (the second run saw two
        // leave); what the scan itself must not change is every other fact in the record.
        expect(facts()).toEqual(baselineFacts)
      } else {
        expect(statSync(file, { bigint: true }).ino).toBe(baseline.ino)
        expect(statSync(file, { bigint: true }).mtimeNs).toBe(baseline.mtimeNs)
      }
      return baseline
    }
    const unchanged = await outputScanLeavesRecord()
    connection.send({ type: "input", data: Buffer.from("child\r") })
    await until(
      () =>
        existsSync(childFile) &&
        readHost(home, run.id)?.descendants?.some(
          (row) => row.pid === Number(readFileSync(childFile, "utf8")),
        ) === true,
    )
    const withChild = readHost(home, run.id)
    childIdentity = withChild?.descendants?.find(
      (row) => row.pid === Number(readFileSync(childFile, "utf8")),
    )
    if (!childIdentity) throw new Error("Actual owned child was not recorded")
    expect(identityState(childIdentity)).toBe("live")
    // The record was rewritten: a new file (Linux can hand the freed inode number straight back,
    // so the write time says it too).
    const rewritten = statSync(file, { bigint: true })
    expect(rewritten.ino !== unchanged.ino || rewritten.mtimeNs !== unchanged.mtimeNs).toBe(true)
    await outputScanLeavesRecord()
  } finally {
    if (!connection) {
      await until(() => readHost(home, run.id)?.status === "running")
      connection = await connectHost(home, run.id)
    }
    connection.send({ type: "control", action: "stop", generation: run.generation })
    expect(await running).toBe(0)
    connection.close()
    scanned.mockRestore()
    expect(readHost(home, run.id)?.status).toBe("stopped")
    expect(readHost(home, run.id)?.cleanup?.complete).toBe(true)
    if (childIdentity) expect(identityState(childIdentity)).toBe("dead")
    fixture.cleanup()
  }
})
async function launch(
  alt = false,
  trackProcessQueries = false,
  holdSplit = false,
  delayedRedraw = false,
  permissionScreen = false,
  piped = false,
  agent: "codex" | "other" = "codex",
) {
  await ensureBuilt()
  const fixture = await tmpRepo()
  const program = permissionScreen
    ? fakeExecutable(
        fixture.root,
        "permission-agent",
        `
import {appendFileSync} from 'node:fs';
appendFileSync(process.env.QL_FAKE_EVENTS, JSON.stringify({event:'synthetic-ready'})+String.fromCharCode(10));
function show(){
process.stdout.write(String.fromCharCode(27)+'[2J'+String.fromCharCode(27)+'[H');
for (const line of ["Do you want to run this command?", "> 1. Yes", "  2. Yes, and don't ask again", "  3. No", "Enter to select"]) console.log(line);
}
show(); process.stdin.setRawMode(true); process.stdin.on('data',show); process.stdin.resume(); setInterval(()=>{},1000);
`,
      )
    : holdSplit
      ? pausedSplitAgent(fixture.root)
      : fakePtyAgent(fixture.root)
  // Windows has no `ps` to stand in front of: its ownership scan asks the kernel's Job directly and
  // starts no program, so the idle minute below checks the host's CPU, memory and record alone.
  if (trackProcessQueries && process.platform !== "win32") {
    const realPs = Bun.which("ps")
    if (!realPs) throw new Error("missing process measurement program")
    fakeExecutable(
      fixture.root,
      "ps",
      `import {appendFileSync} from "node:fs";appendFileSync(${JSON.stringify(join(fixture.root, "process-queries.jsonl"))},JSON.stringify(process.argv.slice(2))+"\\n");const p=Bun.spawnSync([${JSON.stringify(realPs)},...process.argv.slice(2)],{stdout:"inherit",stderr:"inherit"});process.exit(p.exitCode)`,
    )
    fixture.env.PATH = `${fixture.root}:${fixture.env.PATH}`
  }
  const run = createRun(fixture.home, {
    agent,
    cwd: fixture.repo,
    purpose: { kind: "new-task", request: "synthetic" },
    idempotencyKey: "start",
  })
  if (permissionScreen)
    updateRun(fixture.home, run.id, run.generation, { firstPromptAt: new Date().toISOString() })
  writeLaunch(fixture.home, run.id, {
    argv: [program, ...(alt ? ["--alt"] : []), ...(delayedRedraw ? ["--delayed-redraw"] : [])],
    cwd: fixture.repo,
    env: {
      HOME: fixture.home,
      PATH: process.env.PATH ?? "",
      QUALITYLAYER_RUN: run.id,
      QL_FAKE_EVENTS: join(fixture.root, "events.jsonl"),
    },
    cols: 30,
    rows: 8,
    colors: { fg: 0x1c1917, bg: 0xfafaf9, cursor: 0x1c1917 },
  })
  // `piped`: the host runs in this process, and its agent's output reaches it over pipes, as a PTY
  // delivers bytes on macOS and Linux. ConPTY does not: it renders a screen and sends what changed, so a
  // megabyte of text reaches the host as a few kilobytes. The tests that push megabytes through the host
  // to cross its byte limits take this transport on Windows; the host's own code is the same.
  let leadChild: { kill(): void } | undefined
  let unpipe: (() => void) | undefined
  const proc = piped
    ? (() => {
        const real = Bun.spawn
        type Stand = { data(terminal: unknown, bytes: Uint8Array): void }
        const spy = spyOn(Bun, "spawn").mockImplementation(((
          argv: string[],
          options?: { terminal?: Stand } & Record<string, unknown>,
        ) => {
          if (!options?.terminal) return real(argv, options as never)
          const { terminal, ...rest } = options
          const child = real(argv, {
            ...rest,
            stdin: "pipe",
            stdout: "pipe",
            stderr: "ignore",
            // POSIX wants the agent to lead its own process group, as a PTY makes it.
            ...(process.platform === "win32" ? {} : { detached: true }),
          } as never)
          const standIn = {
            write: (bytes: Uint8Array | string) => {
              const data = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes
              const sink = child.stdin as unknown as {
                write(data: Uint8Array): number
                flush(): void
              }
              sink.write(data)
              sink.flush()
              return data.length
            },
            resize: () => {},
            close: () => {},
          }
          void (async () => {
            for await (const chunk of child.stdout as unknown as AsyncIterable<Uint8Array>)
              terminal.data(standIn, chunk)
          })().catch(() => {})
          leadChild = child
          return new Proxy(child, {
            get(target, key) {
              if (key === "terminal") return standIn
              const value = Reflect.get(target, key, target)
              return typeof value === "function" ? value.bind(target) : value
            },
          })
        }) as never)
        unpipe = () => spy.mockRestore()
        const hosting = runAgentHost(fixture.home, run.id)
        hosting.catch(() => {})
        hostings.push(hosting)
        return {
          pid: process.pid,
          exited: hosting,
          exitCode: null,
          stdout: new Blob([]),
          stderr: new Blob([]),
        } as unknown as ReturnType<typeof Bun.spawn>
      })()
    : Bun.spawn([BINARY, "agent-host", "--run", run.id], {
        env: { ...fixture.env, QUALITYLAYER_HOME: fixture.home },
        cwd: fixture.repo,
        stdout: "pipe",
        stderr: "pipe",
      })
  let connection: HostConnection | undefined
  fixture.onCleanup(() => {
    connection?.close()
    if (piped) {
      unpipe?.()
      leadChild?.kill()
      return
    }
    const identity = processIdentity(proc.pid, "host")
    if (identity) signalOwned(identity, "SIGTERM")
  })
  try {
    await Promise.race([
      until(() => !!readHost(fixture.home, run.id)?.lead),
      proc.exited.then(async (code) => {
        throw new Error(
          `host exited ${code}: ${await new Response(proc.stdout).text()} ${await new Response(proc.stderr).text()}`,
        )
      }),
    ])
    unpipe?.()
    // The host says "running" once its listener is bound. Its socket file shows a moment earlier, between
    // bind and listen, and a connection made then is refused.
    await until(() => readHost(fixture.home, run.id)?.status === "running")
    connection = await connectHost(fixture.home, run.id)
    await until(
      () =>
        existsSync(join(fixture.root, "events.jsonl")) &&
        readFileSync(join(fixture.root, "events.jsonl"), "utf8").includes("synthetic-ready"),
    )
  } catch (cause) {
    // A host that is up but not reachable is stopped here: the caller never gets a fixture to clean up.
    fixture.cleanup()
    throw cause
  }
  const frames: HostFrame[] = []
  connection.onFrame((frame) => frames.push(frame))
  if (permissionScreen) {
    try {
      await until(() => readRun(fixture.home, run.id)?.terminalPrompt === "permission")
    } catch (cause) {
      fixture.cleanup()
      throw cause
    }
  }
  return { fixture, run, proc, connection, frames }
}

alongside(
  false,
  "focus reports reach the PTY without clearing attention or changing the native boundary",
  async () => {
    const { fixture, run, proc, connection, frames } = await launch(
      false,
      false,
      false,
      false,
      false,
      false,
      "other",
    )
    try {
      connection.send({ type: "attach", generation: run.generation })
      await until(() => frames.some((frame) => frame.type === "replay-end"))
      connection.send({ type: "input", data: Buffer.from("\r") })
      await until(() =>
        frames.some(
          (frame) =>
            frame.type === "output" && new TextDecoder().decode(frame.data).includes("READY RUN"),
        ),
      )
      connection.send({ type: "input", data: Buffer.from("\r!attention\r") })
      await until(() => readRun(fixture.home, run.id)?.attention === "attention")
      const caller = processIdentity(proc.pid, "host")
      if (!caller) throw new Error("missing host witness")
      updateRun(fixture.home, run.id, 1, {
        nativeSession: "focus-fixture",
        eventSequence: 2,
        lastPrompt: { generation: 1, sequence: 1 },
        runEvents: [
          {
            generation: 1,
            sequence: 2,
            at: new Date().toISOString(),
            nativeSession: "focus-fixture",
            event: "Stop",
            caller,
            lead: true,
            accepted: true,
          },
        ],
      })
      const inputAt = readHost(fixture.home, run.id)?.lastInputAt
      const bytes = Buffer.from("\x1b[I\x1b[O\x1b[I")
      connection.send({ type: "input", data: bytes })
      const observed = () =>
        readFileSync(join(fixture.root, "events.jsonl"), "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as { event: string; bytes?: number[] })
          .filter((row) => row.event === "synthetic-input")
          .flatMap((row) => row.bytes ?? [])
      await until(() => Buffer.from(observed()).includes(bytes))
      expect(readHost(fixture.home, run.id)?.lastInputAt).toBe(inputAt)
      expect(readRun(fixture.home, run.id)).toMatchObject({
        attention: "attention",
        eventSequence: 2,
      })
      connection.send({ type: "input", data: Buffer.from("\x1b[I\x1b[B") })
      await until(() => {
        const current = readRun(fixture.home, run.id)
        return current?.eventSequence === 3 && current.attention === "clear"
      })
      expect(readRun(fixture.home, run.id)).toMatchObject({ eventSequence: 3, attention: "clear" })
      await until(() => (readHost(fixture.home, run.id)?.lastInputAt ?? 0) > (inputAt ?? 0))
      expect(readHost(fixture.home, run.id)?.lastInputAt).toBeGreaterThan(inputAt ?? 0)
    } finally {
      if (proc.exitCode === null) {
        connection.send({ type: "control", action: "stop", generation: 1 })
        await proc.exited
      }
      connection.close()
      fixture.cleanup()
    }
  },
)

alongside(
  false,
  "focus reports and benign completion cannot cancel a guarded paste before its PTY write",
  async () => {
    const { fixture, run, proc, connection, frames } = await launch()
    let release = () => {}
    try {
      const runtimeDir = join(fixture.home, "projects", "guarded", "tasks", "plan")
      mkdirSync(runtimeDir, { recursive: true })
      const caller = processIdentity(proc.pid, "host")
      if (!caller) throw new Error("missing host witness")
      const stop = {
        generation: 1,
        sequence: 2,
        at: new Date().toISOString(),
        nativeSession: "guarded-focus",
        event: "Stop",
        caller,
        lead: true,
        accepted: true,
      }
      updateRun(fixture.home, run.id, 1, {
        nativeSession: "guarded-focus",
        task: "guarded~plan",
        taskRuntimeDir: runtimeDir,
        lastPrompt: { generation: 1, sequence: 1 },
        eventSequence: 2,
        runEvents: [stop],
      })
      const ctx = realCtx({
        env: { ...fixture.env, QUALITYLAYER_HOME: fixture.home },
        cwd: fixture.repo,
      })
      let locked = () => {}
      const entered = new Promise<void>((resolve) => {
        locked = resolve
      })
      const freed = new Promise<void>((resolve) => {
        release = resolve
      })
      const hold = ctx.fs.withLock(gateLockPath({ runtimeDir }), async () => {
        locked()
        await freed
      })
      await entered
      const boundary = {
        generation: 1,
        nativeSession: "guarded-focus",
        sequence: 2,
        task: "guarded~plan",
      }
      connection.send({
        type: "input",
        data: Buffer.from(typedMessage("GUARDED-FOCUS-DELIVERY")),
        boundary,
      })
      await until(() => readRun(fixture.home, run.id)?.eventSequence === 3)
      const current = readRun(fixture.home, run.id)
      if (!current) throw new Error("missing guarded run")
      updateRun(fixture.home, run.id, 1, {
        eventSequence: 4,
        runEvents: [...(current.runEvents ?? []), { ...stop, sequence: 4, event: "SubagentStop" }],
      })
      connection.send({ type: "input", data: Buffer.from("\x1b[O\x1b[I") })
      release()
      await hold
      await until(() => frames.some((frame) => frame.type === "input-result"))
      expect(frames.find((frame) => frame.type === "input-result")).toMatchObject({
        accepted: true,
        sequence: 2,
      })
      const bytes = readFileSync(join(fixture.root, "events.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as { event: string; bytes?: number[] })
        .filter((row) => row.event === "synthetic-input")
        .flatMap((row) => row.bytes ?? [])
      expect(Buffer.from(bytes).toString()).toContain(
        "GUARDED-FOCUS-DELIVERY\x1b[201~\r\x1b[O\x1b[I",
      )
    } finally {
      release()
      if (proc.exitCode === null) {
        connection.send({ type: "control", action: "stop", generation: 1 })
        await proc.exited
      }
      connection.close()
      fixture.cleanup()
    }
  },
)

for (const changed of ["none", "burst", "input", "screen", "session", "sequence"] as const)
  alongside(false, `permission Restart rechecks the live host witness: ${changed}`, async () => {
    const { fixture, run, proc, connection, frames } = await launch(
      false,
      false,
      false,
      false,
      changed !== "screen",
    )
    try {
      const caller = processIdentity(proc.pid, "host")
      if (!caller) throw new Error("missing host identity")
      updateRun(fixture.home, run.id, 1, {
        nativeSession: "owned-permission",
        firstPromptAt: new Date().toISOString(),
        terminalPrompt: "permission",
        eventSequence: 2,
        lastPrompt: { generation: 1, sequence: 1 },
        runEvents: [
          {
            generation: 1,
            sequence: 2,
            at: new Date().toISOString(),
            nativeSession: "owned-permission",
            event: "PermissionRequest",
            caller,
            lead: true,
          },
        ],
      })
      if (changed === "burst") {
        connection.send({ type: "input", data: Buffer.from("first") })
        await until(() => (readRun(fixture.home, run.id)?.eventSequence ?? 0) >= 3)
        connection.send({ type: "input", data: Buffer.from("second") })
        await until(() => (readRun(fixture.home, run.id)?.eventSequence ?? 0) >= 4)
        await Bun.sleep(250)
      }
      const sequence = readRun(fixture.home, run.id)?.runEvents?.at(-1)?.sequence ?? 0
      const frame = {
        type: "restart" as const,
        generation: 1,
        sequence: changed === "sequence" ? 1 : sequence,
        permission: {
          nativeSession: changed === "session" ? "other-session" : "owned-permission",
          inputAt: readHost(fixture.home, run.id)?.lastInputAt ?? 0,
        },
      }
      connection.socket.write(
        Buffer.concat([
          ...(changed === "input"
            ? [encodeFrame({ type: "input", data: Buffer.from("intervening input") })]
            : []),
          encodeFrame(frame),
        ]),
      )
      if (changed === "none" || changed === "burst") {
        await until(() => proc.exitCode !== null || frames.some((frame) => frame.type === "error"))
        const refused = frames.find((frame) => frame.type === "error")
        if (refused?.type === "error") throw new Error(refused.message)
        await proc.exited
        expect(readRun(fixture.home, run.id)).toMatchObject({
          status: "stopped",
          nativeSession: "owned-permission",
          guardedRestart: { sequence, valid: true },
          cleanup: { complete: true },
        })
      } else {
        await until(() =>
          frames.some((frame) => frame.type === "error" && frame.code === "restart_boundary"),
        )
        expect(readRun(fixture.home, run.id)?.status).toBe("running")
        expect(identityState(readHost(fixture.home, run.id)?.lead as ProcessIdentity)).toBe("live")
      }
    } finally {
      if (proc.exitCode === null) {
        connection.send({ type: "control", action: "stop", generation: 1 })
        await proc.exited
      }
      connection.close()
      fixture.cleanup()
    }
  })

alongside(
  false,
  "guarded Restart rejects input before its exact boundary and refuses queued input after reservation",
  async () => {
    const { fixture, run, proc, connection, frames } = await launch()
    try {
      expect(connection.ready.guardedRestart).toBe(true)
      const caller = processIdentity(proc.pid, "host")
      if (!caller) throw new Error("missing host witness")
      const stop = {
        generation: 1,
        sequence: 2,
        at: new Date().toISOString(),
        nativeSession: "synthetic-native",
        event: "Stop",
        caller,
        lead: true,
        accepted: true,
      }
      updateRun(fixture.home, run.id, 1, {
        nativeSession: "synthetic-native",
        lastPrompt: { generation: 1, sequence: 1 },
        runEvents: [stop],
        eventSequence: 2,
      })
      connection.socket.write(
        Buffer.concat([
          encodeFrame({ type: "input", data: Buffer.from("race-before") }),
          encodeFrame({ type: "restart", generation: 1, sequence: 2 }),
        ]),
      )
      await until(() =>
        frames.some((frame) => frame.type === "error" && frame.code === "restart_boundary"),
      )
      expect(readRun(fixture.home, run.id)?.status).toBe("running")
      expect(identityState(readHost(fixture.home, run.id)?.lead as ProcessIdentity)).toBe("live")
      await Bun.sleep(100)
      updateRun(fixture.home, run.id, 1, {
        runEvents: [{ ...stop, sequence: 4 }],
        lastPrompt: { generation: 1, sequence: 3 },
        eventSequence: 4,
      })
      connection.socket.write(
        Buffer.concat([
          encodeFrame({ type: "restart", generation: 1, sequence: 4 }),
          encodeFrame({ type: "input", data: Buffer.from("MUST-NOT-REACH-PTY") }),
        ]),
      )
      await proc.exited
      const saved = readRun(fixture.home, run.id)
      expect(saved?.status).toBe("stopped")
      expect(saved?.cleanup?.complete).toBe(true)
      expect(saved?.guardedRestart).toEqual({ sequence: 4, valid: true })
      const input = readFileSync(join(fixture.root, "events.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as { event: string; bytes?: number[] })
        .filter((row) => row.event === "synthetic-input")
        .flatMap((row) => row.bytes ?? [])
      expect(Buffer.from(input).toString("utf8")).not.toContain("MUST-NOT-REACH-PTY")
    } finally {
      if (proc.exitCode === null) {
        connection.send({ type: "control", action: "stop", generation: 1 })
        await proc.exited
      }
      connection.close()
      fixture.cleanup()
    }
  },
)

alongside(
  false,
  "host owns a real PTY without a viewer, answers queries, preserves input, resize and exit",
  async () => {
    const { fixture, run, proc, connection, frames } = await launch()
    try {
      const host = readHost(fixture.home, run.id)
      expect(host?.protocol).toBe(PROTOCOL_VERSION)
      if (process.platform === "win32") {
        // The lead's family is its Job, not a process group; the pipe is protected by its access
        // list (this user, SYSTEM and administrators, nothing inherited), not by mode bits.
        expect(host?.lead?.windowsJob).toBeTruthy()
        const [code, protectedPipe] = powershell(
          "$qlAcl = Get-Acl -LiteralPath $qlInput; " +
            "$qlAllowed = @([Security.Principal.WindowsIdentity]::GetCurrent().User.Value, 'S-1-5-18', 'S-1-5-32-544'); " +
            "$qlForeign = @($qlAcl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | Where-Object { $_.IdentityReference.Value -notin $qlAllowed }); " +
            "[Console]::Write(($qlAcl.AreAccessRulesProtected -and $qlForeign.Count -eq 0))",
          host?.socket ?? "",
        )
        expect(code).toBe(0)
        expect(protectedPipe).toBe("True")
      } else {
        expect(host?.lead?.pgid).toBe(host?.lead?.pid)
        expect(statSync(host?.socket ?? "").mode & 0o777).toBe(0o600)
      }
      const replay = () =>
        frames
          .filter((f) => f.type === "replay-chunk")
          .map((f) => new TextDecoder().decode(f.data))
          .join("")
      connection.send({ type: "input", data: new TextEncoder().encode("\r") })
      await Bun.sleep(150)
      connection.send({ type: "attach", generation: run.generation })
      await until(() => frames.some((f) => f.type === "replay-end"))
      expect(replay()).toContain("READY RUN")
      expect(replay()).toContain("INPUT:")
      if (process.platform === "win32") {
        // ConPTY answers the cursor-position and device queries itself, so the agent is typed ESC [ ... R
        // (then the device answer) and the host never sees the colour queries (OSC 10 and 11) that its
        // emulator answers with "rgb:" elsewhere: the replay holds the sequences ConPTY passed on.
        expect(replay()).toMatch(/INPUT:\[(?:\d+,)*27,91,(?:\d+,)*82[,\]]/)
      } else expect(replay()).toContain("rgb:")
      frames.length = 0
      connection.send({ type: "input", data: new Uint8Array(0) })
      connection.send({
        type: "input",
        data: new Uint8Array([
          0x1b, 0x5b, 0x32, 0x30, 0x30, 0x7e, 97, 10, 98, 0x1b, 0x5b, 0x32, 0x30, 0x31, 0x7e,
        ]),
      })
      connection.send({ type: "resize", cols: 42, rows: 10 })
      try {
        await until(() =>
          ["SIZE:42,10", "27,91,50,48,48,126,97,10,98,27,91,50,48,49,126"].every((required) =>
            frames
              .filter((f) => f.type === "output")
              .map((f) => new TextDecoder().decode(f.data))
              .join("")
              .includes(required),
          ),
        )
      } catch (cause) {
        throw new Error(
          `${String(cause)}; frames=${JSON.stringify(frames, (_, value) => (value instanceof Uint8Array ? new TextDecoder().decode(value) : value))}; host=${JSON.stringify(readHost(fixture.home, run.id))}; events=${readFileSync(join(fixture.root, "events.jsonl"), "utf8")}`,
        )
      }
      expect(
        frames
          .filter((f) => f.type === "output")
          .map((f) => new TextDecoder().decode(f.data))
          .join(""),
      ).toContain("27,91,50,48,48,126,97,10,98,27,91,50,48,49,126")
      connection.send({ type: "input", data: new TextEncoder().encode("\r!exit 7\r") })
      await until(() => readRun(fixture.home, run.id)?.status === "stopped")
      expect(await proc.exited).toBe(0)
      expect(readHost(fixture.home, run.id)?.exitCode).toBe(7)
      expect(readHost(fixture.home, run.id)?.cleanup?.complete).toBe(true)
      expect(existsSync(join(runDir(fixture.home, run.id), "token"))).toBe(false)
    } finally {
      connection.close()
      fixture.cleanup()
    }
  },
)

alongside(
  false,
  "host rejects wrong token, pre-hello input, absent hello, wrong direction and malformed frames",
  async () => {
    const { fixture, run, connection } = await launch()
    try {
      const path = readHost(fixture.home, run.id)?.socket ?? ""
      for (const frame of [
        encodeFrame({ type: "hello", protocol: PROTOCOL_VERSION, token: "wrong" }),
        encodeFrame({ type: "input", data: new Uint8Array([65]) }),
        encodeFrame({ type: "exit", code: 0, cleanupComplete: true }),
        new Uint8Array([0, 1, 0, 1]),
      ]) {
        await new Promise<void>((resolve, reject) => {
          const socket = connect(path)
          socket.on("connect", () => socket.write(frame))
          socket.on("close", () => resolve())
          socket.on("error", reject)
          setTimeout(() => {
            socket.destroy()
            reject(new Error("invalid socket was not closed"))
          }, 1000).unref()
        })
      }
      await new Promise<void>((resolve, reject) => {
        const socket = connect(path)
        socket.on("close", () => resolve())
        socket.on("error", reject)
        // The host closes the silent connection after its hello timeout; a busy machine delivers
        // that close late, so the wait is the timeout plus a margin, not the timeout plus a second.
        setTimeout(() => {
          socket.destroy()
          reject(new Error("hello timeout was not enforced"))
        }, LIMITS.helloMs + 5000).unref()
      })
      connection.send({ type: "control", action: "stop", generation: run.generation })
      await until(() => readRun(fixture.home, run.id)?.status === "stopped")
    } finally {
      connection.close()
      fixture.cleanup()
    }
  },
)

alongside(
  false,
  "trimmed replay rebuilds main and alternate screens and continues through split output",
  async () => {
    for (const alt of [false, true]) {
      const { fixture, run, connection, frames } = await launch(
        alt,
        false,
        false,
        false,
        false,
        floodsPiped,
      )
      const restored = await createHeadlessTerminal({ cols: 30, rows: 8, replay: false })
      try {
        await trust(fixture, connection)
        connection.send({ type: "input", data: new TextEncoder().encode("\r!noise-sync\r") })
        await waitForFloodApplied(fixture)
        connection.send({ type: "attach", generation: run.generation })
        await until(() => frames.some((f) => f.type === "replay-end"))
        expect(frames.find((f) => f.type === "replay-begin")?.kind).toBe("rebuild")
        const decoder = new TextDecoder()
        for (const frame of frames)
          if (frame.type === "replay-chunk")
            restored.write(decoder.decode(frame.data, { stream: true }))
        expect(screenText(restored)).toContain("NOISE DONE")
        frames.length = 0
        connection.send({ type: "input", data: new TextEncoder().encode("\r!split\r") })
        await until(() =>
          Buffer.concat(
            frames.flatMap((frame) => (frame.type === "output" ? [Buffer.from(frame.data)] : [])),
          )
            .toString("utf8")
            .includes("SPLIT:💩"),
        )
        for (const frame of frames)
          if (frame.type === "output") restored.write(decoder.decode(frame.data, { stream: true }))
        expect(screenText(restored)).toContain("SPLIT:💩")
        const applied = frames.length
        connection.send({ type: "control", action: "stop", generation: run.generation })
        await until(() => frames.some((frame) => frame.type === "exit"))
        for (const frame of frames.slice(applied))
          if (frame.type === "output") restored.write(decoder.decode(frame.data, { stream: true }))
        restored.write(decoder.decode())
        expect(readHost(fixture.home, run.id)?.lastScreen).toBe(screenText(restored))
      } finally {
        restored.dispose()
        connection.close()
        fixture.cleanup()
      }
    }
  },
)

alongside(true, "Stop cleans a descendant that ignores SIGTERM", async () => {
  const { fixture, run, connection, frames } = await launch()
  try {
    connection.send({ type: "attach", generation: run.generation })
    connection.send({ type: "input", data: new TextEncoder().encode("\r") })
    await until(() =>
      frames
        .filter((frame) => frame.type === "output")
        .map((frame) => new TextDecoder().decode(frame.data))
        .join("")
        .includes(`READY RUN:${run.id}`),
    )
    connection.send({ type: "input", data: new TextEncoder().encode("\r!children\r") })
    await until(() => existsSync(join(fixture.root, "events.jsonl.child")))
    let child: ProcessIdentity | undefined
    await until(() => {
      const pid = Number(readFileSync(join(fixture.root, "events.jsonl.child"), "utf8"))
      child = readHost(fixture.home, run.id)?.descendants?.find((item) => item.pid === pid)
      return child !== undefined
    }, 3000)
    if (!child) throw new Error("The ready descendant has no recorded native identity")
    expect(identityState(child)).toBe("live")
    // Signals are POSIX: a process that handles INT and TERM stays alive through them, and Stop
    // asks politely before it ends it. Windows ends a Job's members outright, so there the
    // descendant (alive until Stop) is simply gone afterwards.
    if (process.platform !== "win32") {
      signalOwned(child, "SIGINT")
      await until(() =>
        readFileSync(join(fixture.root, "events.jsonl.child"), "utf8").includes("INT"),
      )
      expect(identityState(child)).toBe("live")
    }
    connection.send({ type: "control", action: "stop", generation: run.generation })
    await until(() => readRun(fixture.home, run.id)?.status === "stopped")
    expect(readHost(fixture.home, run.id)?.cleanup?.remaining).toEqual([])
    if (process.platform !== "win32")
      expect(readFileSync(join(fixture.root, "events.jsonl.child"), "utf8")).toContain("TERM")
    expect(identityState(child)).toBe("dead")
    expect(readHost(fixture.home, run.id)?.cleanup?.complete).toBe(true)
    expect(readFileSync(join(runDir(fixture.home, run.id), "host.json"), "utf8")).toContain(
      '"complete":true',
    )
  } finally {
    connection.close()
    fixture.cleanup()
  }
})

alongside(true, "Stop cleans a grandchild that called setsid and retained the PTY", async () => {
  const { fixture, run, connection } = await launch()
  try {
    await trust(fixture, connection)
    connection.send({ type: "input", data: new TextEncoder().encode("\r!escape\r") })
    // The helper creates its file before it writes its PID into it; wait for the PID.
    const escapedFile = join(fixture.root, "events.jsonl.escaped")
    const published = () =>
      existsSync(escapedFile) ? Number(readFileSync(escapedFile, "utf8")) : 0
    await until(() => published() > 1)
    const escaped = published()
    // The host re-reads its process record after PTY output, at most once a second, and is
    // silent otherwise: a fork made after the last output joins the record with the next one.
    // The helper starts as slowly as the machine is busy, so give the host output (the agent
    // echoes every input) until the record holds the escaped helper.
    let nudgedAt = 0
    const recorded = () =>
      readHost(fixture.home, run.id)?.descendants?.find((p) => p.pid === escaped)
    await until(() => {
      if (recorded()) return true
      if (Date.now() - nudgedAt >= 1200) {
        nudgedAt = Date.now()
        connection.send({ type: "input", data: new TextEncoder().encode("\r") })
      }
      return false
    })
    const identity = recorded()
    expect(identity?.knownBy).toBe("descendant")
    connection.send({ type: "control", action: "stop", generation: run.generation })
    try {
      await until(() => readRun(fixture.home, run.id)?.status === "stopped")
    } catch (cause) {
      const host = readHost(fixture.home, run.id)
      throw new Error(
        `${String(cause)}; ${JSON.stringify({ status: host?.status, cleanup: host?.cleanup, escaped: identity && identityState(identity) })}`,
      )
    }
    expect(identity && identityState(identity)).toBe("dead")
    expect(readHost(fixture.home, run.id)?.cleanup?.complete).toBe(true)
  } finally {
    connection.close()
    fixture.cleanup()
  }
})

async function lateAttach(dropNoiseObserver = false, holdController = false) {
  const launched = await launch(true, false, true, false, false, floodsPiped)
  const { fixture, run, frames } = launched
  let connection = launched.connection
  let observer: HostConnection | undefined
  let late: HostConnection | undefined
  const stalled: StalledViewer[] = []
  let phase = "ready"
  let noiseTail = ""
  let noiseBytes = 0
  let producerBytes = 0
  const observed: HostFrame[] = []
  const restored = await createHeadlessTerminal({ cols: 30, rows: 8, replay: false })
  const decodeErrors: { name: string; chunkBytes: number; bufferedBytes: number }[] = []
  const push = FrameDecoder.prototype.push
  const decoding = spyOn(FrameDecoder.prototype, "push").mockImplementation(function (
    this: FrameDecoder,
    bytes: Uint8Array,
  ) {
    try {
      return push.call(this, bytes)
    } catch (cause) {
      if (decodeErrors.length < 8)
        decodeErrors.push({
          name: cause instanceof Error ? cause.name : "Error",
          chunkBytes: bytes.length,
          bufferedBytes: this.bufferedBytes,
        })
      throw cause
    }
  })
  try {
    connection.send({ type: "input", data: new TextEncoder().encode("\r") })
    connection.send({ type: "attach", generation: run.generation })
    const textOf = (received: HostFrame[]) =>
      Buffer.concat(
        received.flatMap((frame) =>
          frame.type === "output" || frame.type === "replay-chunk" ? [Buffer.from(frame.data)] : [],
        ),
      ).toString("utf8")
    await until(
      () => frames.some((f) => f.type === "replay-end") && textOf(frames).includes("READY RUN"),
    )
    frames.length = 0
    phase = "noise"
    observer = await connectHost(fixture.home, run.id)
    observer.onFrame((frame) => {
      if (frame.type === "output" || frame.type === "replay-chunk") {
        noiseBytes += frame.data.length
        noiseTail = (noiseTail + Buffer.from(frame.data).toString("utf8")).slice(-4096)
      } else {
        observed.push(frame)
        if (observed.length > 8) observed.shift()
      }
    })
    observer.send({ type: "attach", generation: run.generation })
    await until(() => observed.some((frame) => frame.type === "replay-end"))
    // A slow reader is a paused socket on macOS and Linux; on Windows a program that reads nothing
    // (see stalledViewer.ts). The host's own connections stay as they are there.
    const stall = () => stalledViewer(fixture.home, run.id, run.generation, fixture.root)
    const stallObserver = dropNoiseObserver && floodsPiped ? await stall() : undefined
    const stallController = floodsPiped ? await stall() : undefined
    stalled.push(
      ...[stallObserver, stallController].filter((viewer): viewer is StalledViewer => !!viewer),
    )
    if (dropNoiseObserver && !floodsPiped) observer.socket.pause()
    if (!floodsPiped) connection.socket.pause()
    connection.send({ type: "input", data: new TextEncoder().encode("\r!noise\r") })
    await until(() => {
      const lead = readHost(fixture.home, run.id)?.lead
      const completed = readFileSync(join(fixture.root, "events.jsonl"), "utf8")
        .split("\n")
        .slice(0, -1)
        .map((line) => JSON.parse(line))
        .find(
          (event) =>
            event.event === "synthetic-noise-ready" &&
            event.run === run.id &&
            event.pid === lead?.pid &&
            Number.isSafeInteger(event.producerBytes) &&
            event.producerBytes > 0,
        )
      producerBytes = completed?.producerBytes ?? 0
      return completed !== undefined
    })
    expect(producerBytes).toBeGreaterThan(LIMITS.attachmentBytes)
    if (dropNoiseObserver) {
      if (stallObserver) {
        stallObserver.release()
        await untilDropped(stallObserver)
      } else {
        observer.socket.resume()
        await until(() => observer?.socket.destroyed === true)
      }
      expect(decodeErrors).toEqual([])
    }
    await until(
      () =>
        noiseTail.includes("NOISE DONE") ||
        observed.some((frame) => frame.type === "resync") ||
        observer?.socket.destroyed === true,
    )
    if (holdController) {
      // Keep the deliberately slow reader beyond the host's 500 ms forced-close window.
      const heldAt = Date.now()
      await until(() => Date.now() - heldAt >= 1000)
    }
    if (stallController) {
      stallController.release()
      await untilDropped(stallController)
    } else {
      connection.socket.resume()
      await until(() => connection.socket.destroyed)
    }
    phase = "noise-rebuild"
    expect(decodeErrors).toEqual([])
    const active = readRun(fixture.home, run.id)
    expect(active?.status).toBe("running")
    expect(active?.host && identityState(active.host)).toBe("live")
    expect(active?.lead && identityState(active.lead)).toBe("live")
    connection.close()
    observer.close()
    observer = undefined
    connection = await connectHost(fixture.home, run.id)
    frames.length = 0
    connection.onFrame((frame) => frames.push(frame))
    connection.send({ type: "attach", generation: run.generation })
    await until(
      () => frames.some((f) => f.type === "replay-end") && textOf(frames).includes("NOISE DONE"),
    )
    expect(frames.find((frame) => frame.type === "replay-begin")?.kind).toBe("rebuild")
    frames.length = 0
    phase = "split-boundary"
    connection.send({ type: "input", data: new TextEncoder().encode("\r!split\r") })
    await until(() =>
      frames.some(
        (f) => f.type === "output" && new TextDecoder().decode(f.data).endsWith("\x1b[31"),
      ),
    )
    late = await connectHost(fixture.home, run.id)
    const lateFrames: HostFrame[] = []
    late.onFrame((frame) => lateFrames.push(frame))
    late.send({ type: "attach", generation: run.generation })
    phase = "late-attach"
    await Bun.sleep(100)
    expect(lateFrames.some((f) => f.type === "replay-begin")).toBe(false)
    writeFileSync(join(fixture.root, "split-release"), "release")
    await until(() => lateFrames.some((f) => f.type === "replay-end"))
    const begin = lateFrames.find((f) => f.type === "replay-begin")
    expect(begin?.kind).toBe("rebuild")
    await until(() => textOf(lateFrames).includes("SPLIT:💩"))
    const decoder = new TextDecoder()
    for (const frame of lateFrames) {
      if (frame.type === "replay-chunk")
        restored.write(decoder.decode(frame.data, { stream: true }))
      if (frame.type === "output") {
        expect(frame.seq).toBeGreaterThan(begin?.upTo ?? 0)
        restored.write(decoder.decode(frame.data, { stream: true }))
      }
    }
    expect(screenText(restored).split("SPLIT:💩")).toHaveLength(2)
    const applied = lateFrames.length
    connection.send({ type: "control", action: "stop", generation: run.generation })
    await until(() => lateFrames.some((frame) => frame.type === "exit"))
    for (const frame of lateFrames.slice(applied))
      if (frame.type === "output") restored.write(decoder.decode(frame.data, { stream: true }))
    restored.write(decoder.decode())
    expect(readHost(fixture.home, run.id)?.lastScreen).toBe(screenText(restored))
    expect(readHost(fixture.home, run.id)?.cleanup?.complete).toBe(true)
    expect(decodeErrors).toEqual([])
  } catch (cause) {
    try {
      const host = readHost(fixture.home, run.id)
      console.error("Late attach preparation witness", {
        phase,
        noiseBytes,
        producerBytes,
        decodeErrors,
        noiseTail,
        socket: {
          destroyed: connection.socket.destroyed,
          readable: connection.socket.readableLength,
          writable: connection.socket.writableLength,
        },
        frames: frames
          .filter((frame) => frame.type !== "output" && frame.type !== "replay-chunk")
          .slice(-8),
        outputTail: textOfDiagnostic(frames),
        observerFrames: observed,
        host: {
          pid: host?.pid,
          status: host?.status,
          lead: host?.lead,
          exitCode: host?.exitCode,
          descendants: host?.descendants?.slice(-8),
        },
        fixtureTail: readFileSync(join(fixture.root, "events.jsonl"), "utf8").slice(-4096),
      })
    } catch {
      console.error("Late attach preparation witness unavailable")
    }
    throw cause
  } finally {
    decoding.mockRestore()
    for (const viewer of stalled) viewer.close()
    observer?.close()
    late?.close()
    restored.dispose()
    connection.close()
    fixture.cleanup()
  }
}

test("late attach during an escape sequence waits for its safe boundary and continues exactly once", () =>
  lateAttach())
test("late attach survives a noise observer that drops before receiving NOISE DONE", () =>
  lateAttach(true))
test("late attach rebuilds after a reader is held through the drop cutoff", () =>
  lateAttach(false, true))

alongside(
  false,
  "a second host cannot replace the live host socket, token, generation or PTY",
  async () => {
    const { fixture, run, connection } = await launch()
    try {
      const before = readHost(fixture.home, run.id)
      const token = readFileSync(join(runDir(fixture.home, run.id), "token"), "utf8")
      const duplicate = Bun.spawn([BINARY, "agent-host", "--run", run.id], {
        env: { ...fixture.env, QUALITYLAYER_HOME: fixture.home },
        cwd: fixture.repo,
        stdout: "pipe",
        stderr: "pipe",
      })
      expect(await duplicate.exited).toBe(1)
      expect(await new Response(duplicate.stdout).text()).toContain("already has a host")
      expect(readHost(fixture.home, run.id)?.pid).toBe(before?.pid)
      expect(readFileSync(join(runDir(fixture.home, run.id), "token"), "utf8")).toBe(token)
      connection.send({ type: "control", action: "stop", generation: run.generation })
      await until(() => readRun(fixture.home, run.id)?.status === "stopped")
    } finally {
      connection.close()
      fixture.cleanup()
    }
  },
)

alongside(
  false,
  "a healthy attachment receives the full near-cap replay before fresh live output",
  async () => {
    const { fixture, run, connection, frames } = await launch(
      false,
      false,
      false,
      false,
      false,
      floodsPiped,
    )
    try {
      await trust(fixture, connection)
      connection.send({ type: "input", data: new TextEncoder().encode("\r!replay-sync\r") })
      await waitForFloodApplied(fixture)
      connection.send({ type: "attach", generation: run.generation })
      connection.send({ type: "input", data: new TextEncoder().encode("fresh-after-replay\r") })
      await until(() => frames.some((f) => f.type === "replay-end"))
      const begin = frames.find((f) => f.type === "replay-begin")
      expect(begin?.kind, JSON.stringify(begin)).toBe("replay")
      expect(frames.some((f) => f.type === "resync")).toBe(false)
      const decoder = new TextDecoder()
      const replay = frames
        .filter((f) => f.type === "replay-chunk")
        .map((f) => decoder.decode(f.data, { stream: true }))
        .join("")
      const journal = JSON.parse(replay)
      expect(journal.byteLength).toBeGreaterThan(1.5 * 1024 * 1024)
      expect(journal.byteLength).toBeLessThan(2 * 1024 * 1024)
      expect(journal.data, "the window reads events; the joined output stays in the host").toBe(
        undefined,
      )
      expect(journal.events.map((e: { data?: string }) => e.data ?? "").join("")).toContain(
        "NOISE DONE",
      )
      await until(() =>
        frames
          .filter((f) => f.type === "output")
          .map((f) => new TextDecoder().decode(f.data))
          .join("")
          .includes("fresh-after-replay"),
      )
      const endIndex = frames.findIndex((f) => f.type === "replay-end")
      for (let index = 0; index < frames.length; index++) {
        const frame = frames[index]
        if (frame?.type === "output") {
          expect(index).toBeGreaterThan(endIndex)
          expect(frame.seq).toBeGreaterThan(begin?.upTo ?? 0)
        }
      }
      connection.send({ type: "control", action: "stop", generation: run.generation })
      await until(() => readRun(fixture.home, run.id)?.status === "stopped")
    } finally {
      connection.close()
      fixture.cleanup()
    }
  },
)

test("a full-screen agent's escape-heavy journal attaches as the rebuilt screen within the budget", async () => {
  const { fixture, run, connection } = await launch(false, false, false, true, false, floodsPiped)
  const display = await createHeadlessTerminal({ cols: 30, rows: 8, replay: false })
  let viewer: HostConnection | undefined
  try {
    await trust(fixture, connection)
    connection.send({ type: "input", data: new TextEncoder().encode("\r!redraw\r") })
    // The redraw starts after trust. On Windows its pipe shares the host and viewer process.
    await waitForFloodApplied(fixture, floodsPiped ? 60_000 : budget(10000)).catch((cause) => {
      const evidence = readFileSync(join(fixture.root, "events.jsonl"), "utf8")
      expect(
        evidence.includes('"event":"synthetic-redraw-ready"'),
        "PTY read the redraw command",
      ).toBe(true)
      expect(
        evidence.includes('"event":"synthetic-redraw-flushed"'),
        "producer flushed the redraw",
      ).toBe(true)
      expect(
        evidence.includes('"event":"synthetic-flood-applied"'),
        "host acknowledged the redraw",
      ).toBe(true)
      throw cause
    })
    viewer = await connectHost(fixture.home, run.id, budget(LIMITS.helloMs))
    expect(viewer.ready).toMatchObject({
      generation: connection.ready.generation,
      pid: connection.ready.pid,
      processStart: connection.ready.processStart,
    })
    const replay: HostFrame[] = []
    viewer.onFrame((frame) => {
      if (
        frame.type === "replay-begin" ||
        frame.type === "replay-chunk" ||
        frame.type === "replay-end"
      )
        replay.push(frame)
    })
    viewer.send({ type: "attach", generation: run.generation })
    // This measures replay after Attach, once the producer's output is on the host.
    await until(() => replay.at(-1)?.type === "replay-end")
    const begin = replay.find((f) => f.type === "replay-begin")
    expect(begin?.kind).toBe("rebuild")
    expect(begin?.truncated).toBe(true)
    const bytes = replay
      .filter((f) => f.type === "replay-chunk")
      .reduce((total, f) => total + f.data.length, 0)
    expect(bytes).toBeLessThanOrEqual(LIMITS.replayBytes * 2)
    const receiver = new TerminalReceiver(display)
    for (const frame of replay) receiver.receive(frame)
    expect(screenText(display)).toContain("REDRAW DONE")
    connection.send({ type: "control", action: "stop", generation: run.generation })
    await until(() => readRun(fixture.home, run.id)?.status === "stopped")
  } finally {
    display.dispose()
    viewer?.close()
    connection.close()
    fixture.cleanup()
  }
})

test("a slow replay attachment drops while the active host and controller survive", async () => {
  const { fixture, run, connection, frames } = await launch(
    false,
    false,
    false,
    false,
    false,
    floodsPiped,
  )
  let slow: HostConnection | undefined
  let stalledSlow: StalledViewer | undefined
  try {
    await trust(fixture, connection)
    connection.send({ type: "input", data: new TextEncoder().encode("\r!replay\r") })
    await until(() =>
      readFileSync(join(fixture.root, "events.jsonl"), "utf8").includes("synthetic-replay-ready"),
    )
    // The slow reader: a paused socket on macOS and Linux, a program that reads nothing on Windows.
    if (floodsPiped) {
      // Its replay (the 1.6 MB just written) is what it does not read.
      stalledSlow = await stalledViewer(
        fixture.home,
        run.id,
        run.generation,
        fixture.root,
        "replay",
      )
    } else {
      slow = await connectHost(fixture.home, run.id)
      slow.socket.pause()
      slow.send({ type: "attach", generation: run.generation })
    }
    await Bun.sleep(100)
    // Clear any pending terminal reply before the next fixture command.
    connection.send({ type: "input", data: new TextEncoder().encode("\r!noise\r") })
    await until(() =>
      readFileSync(join(fixture.root, "events.jsonl"), "utf8").includes("synthetic-noise-ready"),
    )
    if (stalledSlow) {
      const viewer = stalledSlow
      viewer.release()
      await untilDropped(viewer)
    } else if (slow) {
      let closed = false
      slow.socket.once("close", () => {
        closed = true
      })
      slow.socket.resume()
      await until(() => closed)
    }
    expect(readRun(fixture.home, run.id)?.status).toBe("running")
    connection.send({ type: "attach", generation: run.generation })
    await until(() => frames.some((f) => f.type === "replay-end"))
    connection.send({ type: "control", action: "stop", generation: run.generation })
    await until(() => readRun(fixture.home, run.id)?.status === "stopped")
  } finally {
    slow?.close()
    stalledSlow?.close()
    connection.close()
    fixture.cleanup()
  }
})

/**
 * A viewer of the run that keeps its own account of what it took in: `output` is the bytes of terminal
 * output it received, `resynced` is whether the host dropped it, and `acknowledge` says how it answers.
 */
async function acknowledgingViewer(
  fixture: { home: string },
  run: { id: string; generation: number },
  acknowledge: "never" | "once" | "always",
) {
  const viewer = await connectHost(fixture.home, run.id)
  const seen = { output: 0, replayed: false, resynced: false, tail: "" }
  viewer.onFrame((frame) => {
    if (frame.type === "output" || frame.type === "replay-chunk") {
      seen.output += frame.data.length
      seen.tail = (seen.tail + new TextDecoder().decode(frame.data)).slice(-4096)
    }
    if (frame.type === "replay-end") seen.replayed = true
    if (frame.type === "resync") seen.resynced = true
    if (acknowledge === "always") viewer.ack(32 * 1024)
  })
  viewer.send({ type: "attach", generation: run.generation })
  if (acknowledge !== "never") viewer.ack()
  await until(() => seen.replayed)
  return { viewer, seen }
}

/** The agent writes its flood (`!noise`: 2.4 MB, `!replay`: 1.6 MB) and says when it is out. */
async function noisy(
  fixture: { root: string },
  connection: HostConnection,
  flood: "noise" | "replay" | "trickle" = "noise",
) {
  await trust(fixture, connection)
  connection.send({ type: "input", data: new TextEncoder().encode(`\r!${flood}\r`) })
  await until(() =>
    readFileSync(join(fixture.root, "events.jsonl"), "utf8").includes(`synthetic-${flood}-ready`),
  )
}

test("a viewer that acknowledged once and then stops acknowledging is dropped at the limit though it reads everything", async () => {
  const { fixture, run, connection } = await launch(false, false, false, false, false, floodsPiped)
  try {
    const { viewer, seen } = await acknowledgingViewer(fixture, run, "once")
    await noisy(fixture, connection)
    await until(() => seen.resynced)
    // It read promptly, so only what it was sent beyond its last ack can have dropped it: about the
    // limit's worth of output, not the whole noise.
    expect(seen.output).toBeLessThan(1.3 * LIMITS.attachmentBytes)
    viewer.close()
    connection.send({ type: "control", action: "stop", generation: run.generation })
    await until(() => readRun(fixture.home, run.id)?.status === "stopped")
  } finally {
    connection.close()
    fixture.cleanup()
  }
})

test("a viewer that keeps acknowledging is sent more than the limit in all and is not dropped", async () => {
  const { fixture, run, connection } = await launch(false, false, false, false, false, floodsPiped)
  try {
    const { viewer, seen } = await acknowledgingViewer(fixture, run, "always")
    await noisy(fixture, connection, "trickle")
    await until(() => seen.tail.includes("TRICKLE DONE") || seen.resynced)
    expect(seen.resynced).toBe(false)
    expect(seen.output).toBeGreaterThan(1.2 * LIMITS.attachmentBytes)
    viewer.close()
    connection.send({ type: "control", action: "stop", generation: run.generation })
    await until(() => readRun(fixture.home, run.id)?.status === "stopped")
  } finally {
    connection.close()
    fixture.cleanup()
  }
})

test("a viewer that never acknowledges is judged by its socket as before: one that reads promptly is not dropped", async () => {
  const { fixture, run, connection } = await launch(false, false, false, false, false, floodsPiped)
  try {
    const { viewer, seen } = await acknowledgingViewer(fixture, run, "never")
    await noisy(fixture, connection, "trickle")
    await until(() => seen.tail.includes("TRICKLE DONE") || seen.resynced)
    expect(seen.resynced).toBe(false)
    expect(seen.output).toBeGreaterThan(1.2 * LIMITS.attachmentBytes)
    viewer.close()
    connection.send({ type: "control", action: "stop", generation: run.generation })
    await until(() => readRun(fixture.home, run.id)?.status === "stopped")
  } finally {
    connection.close()
    fixture.cleanup()
  }
})

test("a replay larger than the limit is sent to a viewer that acknowledges as it takes it in, and is not a backlog", async () => {
  const { fixture, run, connection } = await launch(false, false, false, false, false, floodsPiped)
  try {
    await noisy(fixture, connection, "replay")
    // The viewer arrives after the flood: its replay is the 1.6 MB the host kept, over the limit.
    const { viewer, seen } = await acknowledgingViewer(fixture, run, "always")
    expect(seen.resynced).toBe(false)
    expect(seen.output).toBeGreaterThan(LIMITS.attachmentBytes / 2)
    viewer.close()
    connection.send({ type: "control", action: "stop", generation: run.generation })
    await until(() => readRun(fixture.home, run.id)?.status === "stopped")
  } finally {
    connection.close()
    fixture.cleanup()
  }
})

alongside(
  false,
  "the production detached launcher exits while the private host outlives it",
  async () => {
    await ensureBuilt()
    const fixture = await tmpRepo()
    const request = {
      agent: "codex",
      cwd: fixture.repo,
      purpose: { kind: "new-task", request: "detached" },
      idempotencyKey: "detached",
    }
    let run: ReturnType<typeof createRun> | undefined
    let connection: HostConnection | undefined
    try {
      const launchRecord = {
        argv: [fakePtyAgent(fixture.root)],
        cwd: fixture.repo,
        env: {
          HOME: fixture.home,
          PATH: fixture.env.PATH ?? "/usr/bin:/bin",
        },
        cols: 30,
        rows: 8,
        colors: { fg: 0xffffff, bg: 0, cursor: 0xffffff },
      }
      const launcher = fakeExecutable(
        fixture.root,
        "detached-launcher",
        `import {createRun,startHost,writeLaunch} from ${JSON.stringify(join(import.meta.dir, "../../src/core/run/registry.ts"))};
const home=${JSON.stringify(fixture.home)};const run=createRun(home,${JSON.stringify(request)});
const launch=${JSON.stringify(launchRecord)};launch.env.QUALITYLAYER_RUN=run.id;writeLaunch(home,run.id,launch);
const host=await startHost(home,run.id,[${JSON.stringify(BINARY)},"agent-host","--run",run.id]);console.log(JSON.stringify({pid:host.pid,run}));`,
      )
      const parent = Bun.spawn([launcher], {
        env: { ...fixture.env, QUALITYLAYER_HOME: fixture.home },
        stdout: "pipe",
        stderr: "pipe",
      })
      const parentCode = await parent.exited
      const parentError = await new Response(parent.stderr).text()
      expect(parentCode, parentError).toBe(0)
      const launched = JSON.parse(await new Response(parent.stdout).text()) as {
        pid: number
        run: ReturnType<typeof createRun>
      }
      run = launched.run
      const launchedRun = launched.run
      const pid = launched.pid
      await until(() => existsSync(readHost(fixture.home, launchedRun.id)?.socket ?? ""))
      connection = await connectHost(fixture.home, run.id)
      expect(connection.ready.pid).toBe(pid)
      // The launcher has exited and the host answers: it outlived its starter. On POSIX it also
      // belongs to init and leads a session of its own; Windows has neither parents that adopt nor
      // sessions, so there the launcher's exit with the host alive is the whole fact.
      expect(identityState(processIdentity(pid, "host") as ProcessIdentity)).toBe("live")
      if (process.platform !== "win32") {
        const ps = Bun.spawnSync(["ps", "-o", "ppid=,pgid=", "-p", String(pid)])
        const [ppid, sid] = ps.stdout.toString().trim().split(/\s+/).map(Number)
        expect(ppid).toBe(1)
        expect(sid).toBe(pid)
        const session = Bun.spawnSync(["python3", "-c", `import os;print(os.getsid(${pid}))`], {
          env: fixture.env,
        })
        expect(Number(session.stdout.toString().trim())).toBe(pid)
      }
      connection.send({ type: "control", action: "stop", generation: run.generation })
      await until(() => readRun(fixture.home, launchedRun.id)?.status === "stopped")
      expect(readHost(fixture.home, run.id)?.cleanup?.complete).toBe(true)
      const help = Bun.spawn([BINARY, "--help"], {
        env: fixture.env,
        stdout: "pipe",
        stderr: "pipe",
      })
      expect(await new Response(help.stdout).text()).not.toContain("agent-host")
      expect(await help.exited).toBe(0)
    } finally {
      connection?.close()
      const host = run ? readHost(fixture.home, run.id) : null
      if (host) {
        const identity = processIdentity(host.pid, "host")
        if (identity) signalOwned(identity, "SIGTERM")
      }
      fixture.cleanup()
    }
  },
)

/**
 * The idle host's minute passes while the other tests run: its host, run folder and `ps`
 * stand-in are its own, and it is measured over the same 60 seconds after the same 3-second
 * warm-up. The file's last test reads the result.
 */
async function measureIdleHost(started: Awaited<ReturnType<typeof launch>>) {
  const { fixture, run, connection } = started
  try {
    await Bun.sleep(3000)
    const host = readHost(fixture.home, run.id)
    if (!host) throw new Error("missing host")
    const hostRecord = join(runDir(fixture.home, run.id), "host.json")
    const changed = statSync(hostRecord).mtimeMs
    const queries = join(fixture.root, "process-queries.jsonl")
    const beforeQueries = existsSync(queries) ? readFileSync(queries, "utf8") : ""
    await Bun.sleep(60000)
    const report = {
      hostRecordUntouched: statSync(hostRecord).mtimeMs === changed,
      queriesUnchanged:
        (existsSync(queries) ? readFileSync(queries, "utf8") : "") === beforeQueries,
    }
    connection.send({ type: "control", action: "stop", generation: run.generation })
    await until(() => readRun(fixture.home, run.id)?.status === "stopped")
    return report
  } finally {
    connection.close()
    fixture.cleanup()
  }
}
let idle: ReturnType<typeof measureIdleHost> | undefined
// The host is started before the first test. On Windows a test that hosts a run in this process joins
// that run's Job, every program this process starts after that is a member, and the Job's Stop ends
// its members: the idle host, started a few seconds into the file, was ended that way (exit 1, no output).
beforeAll(async () => {
  try {
    idle = measureIdleHost(await launch(false, true))
  } catch (cause) {
    idle = Promise.reject(cause)
  }
  idle.catch(() => {})
}, budget(60_000))
afterAll(async () => {
  await idle?.catch(() => {})
})

async function quietFamily(delay: number, escaped: boolean) {
  await ensureBuilt()
  const windows = process.platform === "win32"
  const fixture = await tmpRepo()
  const python = windows ? undefined : Bun.which("python3", { PATH: fixture.env.PATH })
  if (!windows && !python) throw new Error("missing synthetic family interpreter")
  const run = createRun(fixture.home, {
    agent: "other",
    cwd: fixture.repo,
    purpose: { kind: "new-task", request: "silent synthetic ownership family" },
    idempotencyKey: "quiet-family",
  })
  const helperPath = join(fixture.root, "quiet-helper.pid")
  const source = `import os,signal,time\nfrom pathlib import Path\nsignal.signal(signal.SIGHUP,signal.SIG_IGN)\ntime.sleep(${delay})\npid=os.fork()\nif pid==0:\n ${escaped ? "os.setsid()" : "pass"}\n signal.signal(signal.SIGHUP,signal.SIG_IGN)\n signal.signal(signal.SIGTERM,signal.SIG_IGN)\n null=os.open('/dev/null',os.O_RDWR)\n for fd in (0,1,2):os.dup2(null,fd)\n if null>2:os.close(null)\n pending=Path(os.environ['QL_QUIET_HELPER']+'.partial')\n pending.write_text(str(os.getpid()))\n pending.replace(os.environ['QL_QUIET_HELPER'])\n time.sleep(30)\n os._exit(0)\ntime.sleep(1.2)\nos._exit(0)\n`
  // The same family without a Python or a fork: after `delay` the lead starts a silent child (detached
  // from its console and group where the POSIX one leaves its session) and exits 1.2 s later.
  const windowsSource = `const {spawn}=require("node:child_process"),fs=require("node:fs");setTimeout(()=>{const child=spawn(process.execPath,["-e","setTimeout(()=>{},30000)"],{stdio:"ignore",detached:${escaped},env:process.env});fs.writeFileSync(process.env.QL_QUIET_HELPER+".partial",String(child.pid));fs.renameSync(process.env.QL_QUIET_HELPER+".partial",process.env.QL_QUIET_HELPER);child.unref();setTimeout(()=>process.exit(0),1200)},${Math.round(delay * 1000)})`
  const oldMarker = "e".repeat(64)
  writeLaunch(fixture.home, run.id, {
    argv: windows ? [process.execPath, "-e", windowsSource] : [python as string, "-c", source],
    cwd: fixture.repo,
    env: {
      ...(windows ? fixture.env : {}),
      HOME: fixture.home,
      PATH: fixture.env.PATH ?? "/usr/bin:/bin",
      QL_QUIET_HELPER: helperPath,
      [OWNER_ENV]: oldMarker,
    },
    cols: 30,
    rows: 8,
    colors: { fg: 0xffffff, bg: 0, cursor: 0xffffff },
  })
  const proc = Bun.spawn([BINARY, "agent-host", "--run", run.id], {
    cwd: fixture.repo,
    env: { ...fixture.env, QUALITYLAYER_HOME: fixture.home },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  })
  const hostIdentity = processIdentity(proc.pid, "host")
  let helper: ProcessIdentity | undefined
  let lead: ProcessIdentity | undefined
  const dispose = async (retain = false) => {
    const host = readHost(fixture.home, run.id)
    await cleanupOwned(host?.lead ?? lead, helper ? [helper] : [], undefined, host?.ownerHash)
    if (hostIdentity) signalOwned(hostIdentity, "SIGTERM")
    await Promise.race([proc.exited, Bun.sleep(8000)])
    if (hostIdentity && identityState(hostIdentity) === "live") signalOwned(hostIdentity, "SIGKILL")
    await proc.exited
    if (helper && identityState(helper) === "live") signalOwned(helper, "SIGKILL")
    await until(() => !helper || identityState(helper) === "dead")
    expect(hostIdentity && identityState(hostIdentity)).toBe("dead")
    if (lead) expect(identityState(lead)).toBe("dead")
    if (host?.socket && existsSync(host.socket)) rmSync(host.socket, { force: true })
    expect(existsSync(host?.socket ?? "")).toBe(false)
    if (retain) console.error(`retained native cleanup fixture: ${fixture.root}`)
    else fixture.cleanup()
  }
  try {
    await until(() => !!readHost(fixture.home, run.id)?.lead)
    lead = readHost(fixture.home, run.id)?.lead
    await until(() => existsSync(helperPath))
    const pid = Number(readFileSync(helperPath, "utf8"))
    if (!Number.isSafeInteger(pid) || pid <= 1)
      throw new Error("synthetic child PID publication is incomplete or invalid")
    if (windows) {
      // A Windows lead owns its family through its Job: no marker, group or parent decides it.
      if (!lead?.windowsJob) throw new Error("the lead has no Job")
      helper = processIdentity(pid, "descendant", lead.pid) ?? undefined
      if (!helper) throw new Error("missing precise synthetic child identity")
      expect(windowsJobMembers(lead.windowsJob).some((member) => member.pid === pid)).toBe(true)
      return { fixture, run, proc, helper, lead, hostIdentity, dispose }
    }
    const child = nativeProcess(pid)
    if (!child || child.parent !== lead?.pid)
      throw new Error("synthetic child ownership not witnessed")
    helper = processIdentity(pid, "descendant", lead.pid) ?? undefined
    if (!helper) throw new Error("missing precise synthetic child identity")
    const host = readHost(fixture.home, run.id)
    expect(host?.ownerHash).toMatch(/^[a-f0-9]{64}$/)
    expect(host?.ownerHash).not.toBe(ownerHash(oldMarker))
    expect(processOwnerHash(pid)).toBe(host?.ownerHash ?? null)
    expect(host?.descendants).toHaveLength(1)
    expect(escaped ? child.pgid === pid : child.pgid === lead.pid).toBe(true)
    return { fixture, run, proc, helper, lead, hostIdentity, dispose }
  } catch (cause) {
    await dispose()
    throw cause
  }
}

for (const [name, delay, escaped] of [
  ["silent immediate same-group fork", 0, false],
  ["silent later same-group fork", 0.9, false],
  ["silent later setsid fork", 0.9, true],
] as const) {
  alongside(true, `natural lead exit cleans a ${name} with no PTY output`, async () => {
    const family = await quietFamily(delay, escaped)
    const failures: unknown[] = []
    try {
      try {
        const deadline = Date.now() + 45_000
        let captured = false
        while (readRun(family.fixture.home, family.run.id)?.status !== "stopped") {
          const host = readHost(family.fixture.home, family.run.id)
          if (!captured && host?.cleanup?.errors.length) {
            captured = true
            const observedAt = new Date().toISOString()
            const pids = [
              ...new Set(
                host.cleanup.errors.flatMap((error) => {
                  const match = /native process identity unavailable for (\d+)/.exec(error)
                  return match ? [Number(match[1])] : []
                }),
              ),
            ]
            const processes = await Promise.all(
              pids.map(async (pid) => ({ pid, readings: await nativeProcessEvidence(pid) })),
            )
            const ledger = {
              observedAt,
              cleanup: host.cleanup,
              lead: family.lead,
              helper: family.helper,
              processes,
            }
            writeFileSync(
              join(family.fixture.root, "native-cleanup-ledger.json"),
              JSON.stringify(ledger, null, 2),
            )
            console.error(`first native cleanup failure ledger: ${JSON.stringify(ledger)}`)
          }
          if (Date.now() >= deadline) throw new Error("timed out waiting for host evidence")
          await Bun.sleep(20)
        }
      } catch (cause) {
        const host = readHost(family.fixture.home, family.run.id)
        const helperState = identityState(family.helper)
        throw new Error(
          `${String(cause)}; ${JSON.stringify({ status: host?.status, cleanup: host?.cleanup, lead: identityState(family.lead), helper: helperState, markerMatches: helperState === "dead" ? "gone" : process.platform === "win32" ? "no marker on Windows" : processOwnerHash(family.helper.pid) === host?.ownerHash, hostExited: family.proc.exitCode })}`,
        )
      }
      expect(await family.proc.exited).toBe(0)
      const host = readHost(family.fixture.home, family.run.id)
      expect(host?.lastScreen).toBe("")
      expect(host?.cleanup?.complete).toBe(true)
      expect(host?.cleanup?.remaining).toEqual([])
      expect(host?.cleanup?.unverified).toEqual([])
      expect(host?.cleanup?.errors).toEqual([])
      expect(identityState(family.helper)).toBe("dead")
      expect(identityState(family.lead)).toBe("dead")
      expect(existsSync(host?.socket ?? "")).toBe(false)
      expect(existsSync(join(runDir(family.fixture.home, family.run.id), "token"))).toBe(false)
    } catch (cause) {
      failures.push(cause)
    }
    try {
      await family.dispose(failures.length > 0)
    } catch (cleanup) {
      failures.push(cleanup)
    }
    if (failures.length > 1) throw new AggregateError(failures, failures.map(String).join("; "))
    if (failures.length === 1) throw failures[0]
  })
}

alongside(
  true,
  "reconcile discovers silent escaped helpers from the persisted pre-lead owner hash after host crash",
  async () => {
    const family = await quietFamily(0.2, true)
    try {
      const host = readHost(family.fixture.home, family.run.id)
      if (!host || !family.hostIdentity) throw new Error("missing crash fixture identities")
      signalOwned(family.hostIdentity, "SIGKILL")
      await family.proc.exited
      // This is the exact persisted boundary before the spawned lead identity has been written. A
      // Windows host persists the lead's Job name with it instead of a marker in the environment, and
      // the record that is left after its crash keeps both.
      if (process.platform !== "win32") {
        const { lead: _lead, descendants: _descendants, ...preLead } = host
        writeHost(family.fixture.home, family.run.id, { ...preLead, status: "starting" })
      }
      // A Windows host's Job ends its members with it (kill on close), so no helper is left to
      // discover there; the run left behind is still settled below.
      expect(identityState(family.helper)).toBe(process.platform === "win32" ? "dead" : "live")
      await reconcileRuns(family.fixture.home)
      const run = readRun(family.fixture.home, family.run.id)
      expect(run?.status).toBe("stopped")
      expect(run?.cleanup?.complete).toBe(true)
      expect(run?.cleanup?.errors).toEqual([])
      expect(identityState(family.helper)).toBe("dead")
      expect(identityState(family.lead)).toBe("dead")
      expect(existsSync(host.socket)).toBe(false)
      expect(existsSync(join(runDir(family.fixture.home, family.run.id), "token"))).toBe(false)
    } finally {
      await family.dispose()
    }
  },
)

// Side by side: each launches a host of its own and shares nothing in this process. The ones that
// wait out the host's SIGTERM grace run in one group, the quick ones in another. On Windows they
// follow each other: a test that hosts its run in this process joins that run's Job, and the Job's
// Stop ends every program this process started since, a side-by-side test's host among them.
const side = process.platform === "win32" ? describe : describe.concurrent
for (const slow of [true, false])
  side(slow ? "hosts that wait out a SIGTERM grace" : "independent hosts", () => {
    for (const row of independent.filter((candidate) => candidate.slow === slow))
      test(row.name, row.run)
  })

// Last: it needs the minute that began with the file.
test("an idle host leaves its record untouched and polls no registry", async () => {
  if (!idle) throw new Error("the idle host was not started")
  const report = await idle
  expect(report.hostRecordUntouched).toBe(true)
  expect(report.queriesUnchanged).toBe(true)
})
