import { describe, expect, test } from "bun:test"
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"
import type { RunSummary } from "../../src/core/run/contracts.ts"
import {
  encodeFrame,
  FrameDecoder,
  type HostFrame,
  type ViewerState,
  validateViewerState,
} from "../../src/core/run/protocol.ts"
import {
  connectHost,
  createRun,
  readHost,
  readRun,
  updateRun,
} from "../../src/core/run/registry.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { fakePtyAgent } from "../helpers/ptyAgent.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

/** One session that may act, and one that may only watch. */
async function cookiesOf(base: string, token: string, deadline: number) {
  const signal = () => AbortSignal.timeout(Math.max(1, deadline - Date.now()))
  const session = await fetch(`${base}/api/session`, {
    method: "POST",
    headers: { origin: base, "x-qualitylayer-token": token },
    signal: signal(),
  })
  const cookie = session.headers.get("set-cookie")?.split(";")[0]
  if (!session.ok || !cookie) throw new Error("key pairing refused")
  const pairing = await fetch(`${base}/api/pair`, {
    method: "POST",
    headers: { origin: base, cookie, "content-type": "application/json" },
    body: "{}",
    signal: signal(),
  })
  if (!pairing.ok) throw new Error("watching pairing refused")
  const { code } = (await pairing.json()) as { code?: unknown }
  if (typeof code !== "string" || !/^[A-Za-z0-9_-]+$/.test(code))
    throw new Error("watching pairing code invalid")
  const redeemed = await fetch(`${base}/pair/${code}`, { redirect: "manual", signal: signal() })
  const watchingCookie = redeemed.headers.get("set-cookie")?.split(";")[0]
  if (redeemed.status !== 302 || !watchingCookie || watchingCookie === cookie)
    throw new Error("watching pairing refused")
  return { cookie, watchingCookie }
}

describe("native run authorization", () => {
  test("capability and continuation survive an unpaired Start refusal", async () => {
    const repo = await tmpRepo()
    const home = repo.env.QUALITYLAYER_HOME as string
    mkdirSync(join(home, "projects", "synthetic-project"), { recursive: true })
    writeFileSync(
      join(home, "projects", "synthetic-project", "project.json"),
      JSON.stringify({ name: "Synthetic", paths: [repo.repo], lastSeen: Date.now() }),
    )
    const run = createRun(home, {
      agent: "codex",
      cwd: repo.repo,
      purpose: { kind: "new-task", request: "Synthetic continuation" },
      idempotencyKey: "existing",
    })
    updateRun(home, run.id, 1, {
      status: "stopped",
      nativeSession: "synthetic-native",
      stoppedAt: new Date().toISOString(),
    })
    const server = await startCockpit(repo)
    try {
      const cookie = (await server.api("/api/session", { method: "POST" })).headers
        .get("set-cookie")
        ?.split(";")[0] as string
      const listed = await server.json("/api/agent-runs", { headers: { cookie } })
      expect(listed.supported).toBe(true)
      expect(listed.platform).toBe(process.platform)
      expect((listed.runs as RunSummary[])[0]?.resumeLine).toContain("synthetic-native")
      // Registry recovery owns transient lock files beside the actual run directories.
      const runDirectories = () =>
        readdirSync(join(home, "runs"), { withFileTypes: true })
          .filter(
            (entry) =>
              entry.isDirectory() &&
              /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(entry.name),
          )
          .map((entry) => entry.name)
          .sort()
      const before = runDirectories()
      const refused = await server.api("/api/agent-runs", {
        method: "POST",
        body: JSON.stringify({
          agent: "codex",
          purpose: { kind: "new-task", request: "start feature: Synthetic" },
          cwd: repo.repo,
          idempotencyKey: "windows-unpaired",
        }),
      })
      expect(refused.status).toBe(401)
      expect(await refused.text()).toContain("paired browser session")
      expect(runDirectories()).toEqual(before)
      expect(readRun(home, run.id)).toMatchObject({
        id: run.id,
        generation: 1,
        nativeSession: "synthetic-native",
        status: "stopped",
      })
    } finally {
      await server.stop()
      repo.cleanup()
    }
  })
})

describe.skipIf(process.platform !== "win32")("native Windows guarded Start", () => {
  test("authenticated Start recognizes native checkout spelling and retains generation isolation", async () => {
    const repo = await tmpRepo(),
      home = repo.env.QUALITYLAYER_HOME as string
    const project = join(home, "projects", "synthetic-project")
    mkdirSync(project, { recursive: true })
    writeFileSync(
      join(project, "project.json"),
      JSON.stringify({
        name: "Synthetic",
        paths: [realpathSync.native(repo.repo)],
        lastSeen: Date.now(),
      }),
    )
    repo.env.QUALITYLAYER_CODEX_BIN = fakePtyAgent(repo.root)
    repo.env.QL_FAKE_EVENTS = join(repo.root, "events.jsonl")
    const server = await startCockpit(repo)
    let run: RunSummary | undefined, connection: Awaited<ReturnType<typeof connectHost>> | undefined
    let watcher: WebSocket | undefined, cookie: string | undefined, failure: unknown
    const until = async (check: () => boolean) => {
      const deadline = Date.now() + 15000
      while (!check()) {
        if (Date.now() > deadline) throw new Error("Windows Start evidence timed out")
        await Bun.sleep(25)
      }
    }
    try {
      const paired = await cookiesOf(server.base, server.token, Date.now() + 15000)
      cookie = paired.cookie
      const start = await server.api("/api/agent-runs", {
        method: "POST",
        headers: { cookie },
        body: JSON.stringify({
          agent: "codex",
          purpose: { kind: "new-task", request: "start feature: Windows fixture" },
          cwd: repo.repo,
          idempotencyKey: "windows-guarded",
          works: "checkout",
          mode: "plain",
        }),
      })
      expect({ status: start.status, error: start.ok ? "" : await start.clone().text() }).toEqual({
        status: 200,
        error: "",
      })
      run = (await start.json()) as RunSummary
      expect(readHost(home, run.id)?.windowsJob).toBeDefined()
      connection = await connectHost(home, run.id)
      const frames: HostFrame[] = []
      connection.onFrame((frame) => frames.push(frame))
      connection.send({ type: "attach", generation: run.generation + 1 })
      await until(() =>
        frames.some((frame) => frame.type === "error" && frame.code === "stale_generation"),
      )
      expect(frames.some((frame) => frame.type === "replay-begin")).toBe(false)
      connection.send({ type: "attach", generation: run.generation })
      await until(() => frames.some((frame) => frame.type === "replay-end"))
      connection.send({ type: "resize", cols: 93, rows: 32 })
      await until(() =>
        frames.some((frame) => frame.type === "status" && frame.cols === 93 && frame.rows === 32),
      )
      connection.send({ type: "input", data: new TextEncoder().encode("\rWindows 日本語 😀\r") })
      const received = () => {
        const path = repo.env.QL_FAKE_EVENTS as string
        if (!existsSync(path)) return ""
        return Buffer.from(
          readFileSync(path, "utf8")
            .trim()
            .split("\n")
            .flatMap((line) => {
              const event = JSON.parse(line) as { event: string; bytes?: number[] }
              return event.event === "synthetic-input" ? (event.bytes ?? []) : []
            }),
        ).toString("utf8")
      }
      await until(() => received().includes("Windows 日本語 😀\r"))
      expect(received().split("Windows 日本語 😀\r")).toHaveLength(2)
      const watchingCookie = paired.watchingCookie
      expect(watchingCookie).not.toBe(cookie)
      const Socket = WebSocket as unknown as {
        new (url: string, options: { headers: Record<string, string> }): WebSocket
      }
      watcher = new Socket(`${server.base.replace("http", "ws")}/api/agent-runs/${run.id}/attach`, {
        headers: { cookie: watchingCookie, origin: server.base },
      })
      watcher.binaryType = "arraybuffer"
      const watchFrames: HostFrame[] = [],
        states: ViewerState[] = [],
        decoder = new FrameDecoder("host")
      watcher.onmessage = (event) => {
        if (typeof event.data === "string") states.push(validateViewerState(JSON.parse(event.data)))
        else
          watchFrames.push(
            ...(decoder.push(new Uint8Array(event.data as ArrayBuffer)) as HostFrame[]),
          )
      }
      await until(
        () => watchFrames.some((frame) => frame.type === "replay-end") && states.length > 0,
      )
      expect(states.at(-1)?.canType).toBe(false)
      expect(states.at(-1)?.canResize).toBe(false)
      watcher.send(
        new Uint8Array(
          encodeFrame({ type: "input", data: new TextEncoder().encode("forbidden-watcher-input") }),
        ).buffer,
      )
      watcher.send(new Uint8Array(encodeFrame({ type: "resize", cols: 40, rows: 10 })).buffer)
      await until(
        () =>
          watchFrames.filter((frame) => frame.type === "error" && frame.code === "watch_only")
            .length >= 2,
      )
      expect(received()).not.toContain("forbidden-watcher-input")
      const configured = await fetch(`${server.base}/api/agent-runs/${run.id}/control`, {
        method: "POST",
        headers: {
          cookie: watchingCookie,
          origin: server.base,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          action: "interrupt",
          generation: run.generation,
          settings: { perm: "own" },
        }),
      })
      expect(configured.status).toBe(403)
      const stopped = await fetch(`${server.base}/api/agent-runs/${run.id}/control`, {
        method: "POST",
        headers: {
          cookie: watchingCookie,
          origin: server.base,
          "content-type": "application/json",
        },
        body: JSON.stringify({ action: "stop", generation: run.generation }),
      })
      expect(stopped.status).toBe(200)
      const runId = run.id
      await until(
        () =>
          readRun(home, runId)?.status === "stopped" &&
          readHost(home, runId)?.cleanup?.complete === true,
      )
      expect(readHost(home, run.id)?.cleanup?.complete).toBe(true)
    } catch (error) {
      failure = error
    }
    const cleanupErrors: unknown[] = []
    try {
      if (run && readRun(home, run.id)?.status !== "stopped") {
        if (!cookie) throw new Error("Key-paired cleanup cookie missing")
        const stopped = await server.api(`/api/agent-runs/${run.id}/control`, {
          method: "POST",
          headers: { cookie },
          body: JSON.stringify({ action: "stop", generation: run.generation }),
        })
        expect(stopped.status).toBe(200)
        const runId = run.id
        await until(
          () =>
            readRun(home, runId)?.status === "stopped" &&
            readHost(home, runId)?.cleanup?.complete === true,
        )
        expect(readHost(home, runId)?.cleanup?.complete).toBe(true)
      }
    } catch (error) {
      cleanupErrors.push(error)
    }
    connection?.close()
    watcher?.close()
    try {
      await server.stop()
    } catch (error) {
      cleanupErrors.push(error)
    }
    try {
      repo.cleanup()
    } catch (error) {
      cleanupErrors.push(error)
    }
    if (cleanupErrors.length)
      throw new AggregateError(
        failure === undefined ? cleanupErrors : [failure, ...cleanupErrors],
        "Windows guarded Start cleanup failed; original failure retained",
      )
    if (failure !== undefined) throw failure
  })
})
