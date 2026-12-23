import { expect, test } from "bun:test"
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { createHeadlessTerminal } from "restty/headless"
import { Font } from "text-shaper"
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
  processIdentity,
  readHost,
  readRun,
  runDir,
  signalOwned,
  updateRun,
  writeHost,
  writeLaunch,
} from "../../src/core/run/registry.ts"
import { AgentTransport, TerminalReceiver } from "../../src/ui/agent-window/transport.ts"
import type { TerminalControlSender } from "../../src/ui/agent-window/view.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { fakePtyAgent } from "../helpers/ptyAgent.ts"
import { BINARY, tmpRepo } from "../helpers/tmpRepo.ts"

async function until(check: () => boolean, ms = 10000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error("attach evidence timed out")
    await Bun.sleep(20)
  }
}

test.concurrent("public attach reports a cleaned-up ended run without hiding a live host connection failure", async () => {
  const fixture = await tmpRepo()
  const home = fixture.env.QUALITYLAYER_HOME as string
  const run = createRun(home, {
    agent: "codex",
    cwd: fixture.repo,
    purpose: { kind: "new-task", request: "ended attachment" },
    idempotencyKey: "ended-attachment",
  })
  writeLaunch(home, run.id, {
    argv: [fakePtyAgent(fixture.root), "--trusted"],
    cwd: fixture.repo,
    env: { HOME: fixture.home, PATH: process.env.PATH ?? "", QUALITYLAYER_RUN: run.id },
    cols: 91,
    rows: 27,
    colors: { fg: 0x171717, bg: 0xfafafa, cursor: 0x171717 },
  })
  const host = Bun.spawn([BINARY, "agent-host", "--run", run.id], {
    cwd: fixture.repo,
    env: fixture.env,
    stdout: "ignore",
    stderr: "pipe",
  })
  const server = await startCockpit(fixture)
  let connection: Awaited<ReturnType<typeof connectHost>> | undefined
  try {
    await until(
      () => !!readHost(home, run.id)?.lead && existsSync(readHost(home, run.id)?.socket ?? ""),
    )
    connection = await connectHost(home, run.id)
    const session = await server.api("/api/session", { method: "POST" })
    const cookie = session.headers.get("set-cookie")?.split(";")[0] as string
    const attach = async () => {
      const Socket = WebSocket as unknown as {
        new (url: string, options: { headers: Record<string, string> }): WebSocket
      }
      const socket = new Socket(
        `${server.base.replace("http", "ws")}/api/agent-runs/${run.id}/attach`,
        {
          headers: { cookie, origin: server.base },
        },
      )
      socket.binaryType = "arraybuffer"
      const frames: HostFrame[] = []
      const decoder = new FrameDecoder("host")
      socket.onmessage = (event) => {
        if (typeof event.data !== "string")
          frames.push(...(decoder.push(new Uint8Array(event.data as ArrayBuffer)) as HostFrame[]))
      }
      const closed = await new Promise<CloseEvent>((resolve) => {
        socket.onclose = resolve
      })
      return { frames, closed }
    }
    const original = readHost(home, run.id)
    if (!original) throw new Error("fixture host is missing")
    writeHost(home, run.id, { ...original, socket: join(fixture.root, "unavailable.sock") })
    const transient = await attach()
    expect(transient.closed.code).toBe(1011)
    expect(
      transient.frames.some((frame) => frame.type === "error" && frame.code === "attach_failed"),
    ).toBe(true)
    expect(host.exitCode).toBeNull()
    writeHost(home, run.id, original)
    connection.send({ type: "control", action: "stop", generation: run.generation })
    await host.exited
    expect(existsSync(join(runDir(home, run.id), "token"))).toBe(false)
    expect(readRun(home, run.id)?.status).toBe("stopped")
    for (const status of ["stopped", "failed"] as const) {
      if (status === "failed") updateRun(home, run.id, run.generation, { status })
      const ended = await attach()
      expect(ended.closed.code).toBe(1000)
      expect(ended.frames).toEqual([{ type: "status", status, cols: 91, rows: 27 }])
      expect(readRun(home, run.id)?.generation).toBe(run.generation)
      expect(existsSync(join(runDir(home, run.id), "token"))).toBe(false)
    }
  } finally {
    connection?.send({ type: "control", action: "stop", generation: run.generation })
    connection?.close()
    const identity = processIdentity(host.pid, "host")
    if (identity) signalOwned(identity, "SIGTERM")
    await host.exited
    await server.stop()
    fixture.cleanup()
  }
})
test.concurrent("a window on a host that died with its machine shows the ended run instead of a dead socket", async () => {
  const fixture = await tmpRepo()
  const home = fixture.env.QUALITYLAYER_HOME as string
  const run = createRun(home, {
    agent: "codex",
    cwd: fixture.repo,
    purpose: { kind: "new-task", request: "crashed attachment" },
    idempotencyKey: "crashed-attachment",
  })
  writeLaunch(home, run.id, {
    argv: [fakePtyAgent(fixture.root), "--trusted"],
    cwd: fixture.repo,
    env: { HOME: fixture.home, PATH: process.env.PATH ?? "", QUALITYLAYER_RUN: run.id },
    cols: 91,
    rows: 27,
    colors: { fg: 0x171717, bg: 0xfafafa, cursor: 0x171717 },
  })
  const host = Bun.spawn([BINARY, "agent-host", "--run", run.id], {
    cwd: fixture.repo,
    env: fixture.env,
    stdout: "ignore",
    stderr: "pipe",
  })
  const server = await startCockpit(fixture)
  try {
    await until(() => !!readHost(home, run.id)?.lead && readRun(home, run.id)?.status === "running")
    const record = readHost(home, run.id)
    if (!record?.lead) throw new Error("fixture host has no lead")
    // Power loss: no cleanup runs, and the restart empties /tmp with the host socket. Windows has
    // no process groups, and its pipe goes with the host process.
    if (process.platform === "win32") process.kill(record.lead.pid, "SIGKILL")
    else process.kill(-record.lead.pid, "SIGKILL")
    process.kill(host.pid, "SIGKILL")
    await host.exited
    await until(() => !processIdentity(record.lead?.pid as number, "lead"))
    if (process.platform !== "win32") rmSync(record.socket, { force: true })
    expect(existsSync(join(runDir(home, run.id), "token"))).toBe(true)
    const session = await server.api("/api/session", { method: "POST" })
    const cookie = session.headers.get("set-cookie")?.split(";")[0] as string
    const Socket = WebSocket as unknown as {
      new (url: string, options: { headers: Record<string, string> }): WebSocket
    }
    const socket = new Socket(
      `${server.base.replace("http", "ws")}/api/agent-runs/${run.id}/attach`,
      { headers: { cookie, origin: server.base } },
    )
    socket.binaryType = "arraybuffer"
    const frames: HostFrame[] = []
    const decoder = new FrameDecoder("host")
    socket.onmessage = (event) => {
      if (typeof event.data !== "string")
        frames.push(...(decoder.push(new Uint8Array(event.data as ArrayBuffer)) as HostFrame[]))
    }
    const closed = await new Promise<CloseEvent>((resolve) => {
      socket.onclose = resolve
    })
    expect(closed.code).toBe(1000)
    expect(frames).toEqual([{ type: "status", status: "stopped", cols: 91, rows: 27 }])
    expect(readRun(home, run.id)?.status).toBe("stopped")
  } finally {
    if (host.exitCode === null) host.kill("SIGKILL")
    await server.stop()
    fixture.cleanup()
  }
})

function ptyInput(events: string) {
  const bytes = readFileSync(events, "utf8")
    .trim()
    .split("\n")
    .flatMap((line) => {
      const event = JSON.parse(line) as { event: string; bytes?: number[] }
      return event.event === "synthetic-input" ? (event.bytes ?? []) : []
    })
  return Buffer.from(bytes).toString()
}

test.concurrent("terminal assets are lazy, embedded, same-origin and allowed by the shell CSP", async () => {
  const fixture = await tmpRepo()
  const server = await startCockpit(fixture)
  try {
    const shell = await fetch(server.base)
    expect(shell.headers.get("content-security-policy")).toContain("'wasm-unsafe-eval'")
    expect(shell.headers.get("content-security-policy")).toContain("connect-src 'self';")
    expect(await shell.text()).not.toContain('src="/terminal.js"')
    const bundle = await fetch(`${server.base}/terminal.js`)
    expect(bundle.status).toBe(200)
    expect(bundle.headers.get("content-type")).toContain("javascript")
    const source = await bundle.text()
    const javascript = new Bun.Transpiler({ loader: "js", target: "browser" })
    expect(() => javascript.transformSync(source)).not.toThrow()
    const module = javascript.scan(source)
    expect(module.imports).toEqual([])
    expect(module.exports).toContain("createXtermView")
    const fonts: Font[] = []
    for (const name of [
      "GeistMono-Regular",
      "GeistMono-Bold",
      "NotoSansSymbols2",
      "NotoSansSymbols",
      "NotoSansMath",
      "NotoEmoji",
      "JetBrainsMonoNerdFontMono-Regular",
    ]) {
      const font = await fetch(`${server.base}/terminal-fonts/${name}.woff2`)
      expect(font.headers.get("content-type")).toBe("font/woff2")
      const data = await font.arrayBuffer()
      expect(new TextDecoder().decode(data.slice(0, 4))).toBe("wOF2")
      fonts.push(await Font.loadAsync(data))
    }
    for (const symbol of "⏺⎿✻✶✳✢·●○◯◐▸▶›»⧉✓✔✗✘⚠⏵⏸↯⎇⌕•↑↓←→⇡⏎⌘⌥⇧⎋…—–“”éüßñçø¿€£¥©®™°±×÷≤≥≠∞λπΣ😀🚀✅❌󱇶")
      expect(fonts.some((font) => font.glyphId(symbol.codePointAt(0) as number) > 0)).toBe(true)
    expect((await fetch(`${server.base}/terminal-fonts/nope.woff2`)).status).toBe(404)
  } finally {
    await server.stop()
    fixture.cleanup()
  }
})

test.concurrent("real host attach requires cookie and exact present Origin, replays then lives, revokes without stopping host", async () => {
  const fixture = await tmpRepo()
  const home = fixture.env.QUALITYLAYER_HOME as string
  const run = createRun(home, {
    agent: "codex",
    cwd: fixture.repo,
    purpose: { kind: "new-task", request: "attach" },
    idempotencyKey: "attach",
  })
  writeLaunch(home, run.id, {
    argv: [fakePtyAgent(fixture.root), "--trusted"],
    cwd: fixture.repo,
    env: { HOME: fixture.home, PATH: process.env.PATH ?? "", QUALITYLAYER_RUN: run.id },
    cols: 80,
    rows: 24,
    colors: { fg: 0x1c1917, bg: 0xfafaf9, cursor: 0x1c1917 },
  })
  const host = Bun.spawn([BINARY, "agent-host", "--run", run.id], {
    cwd: fixture.repo,
    env: fixture.env,
    stdout: "ignore",
    stderr: "pipe",
  })
  const server = await startCockpit(fixture)
  let ws: WebSocket | undefined
  let connection: Awaited<ReturnType<typeof connectHost>> | undefined
  try {
    await until(
      () => !!readHost(home, run.id)?.lead && existsSync(readHost(home, run.id)?.socket ?? ""),
    )
    connection = await connectHost(home, run.id)
    const session = await server.api("/api/session", { method: "POST" })
    const cookie = session.headers.get("set-cookie")?.split(";")[0] as string
    const path = `/api/agent-runs/${run.id}/attach`
    for (const headers of [
      { cookie },
      { cookie, origin: "http://127.0.0.1:1" },
      { origin: server.base, "x-qualitylayer-token": server.token },
    ] as Record<string, string>[]) {
      const answer = await fetch(`${server.base}${path}`, { headers })
      expect([401, 403]).toContain(answer.status)
    }
    expect(
      (
        await fetch(`${server.base}${path}?token=${server.token}`, {
          headers: { cookie, origin: server.base },
        })
      ).status,
    ).toBe(403)
    const frames: HostFrame[] = []
    const decoder = new FrameDecoder("host")
    const Socket = WebSocket as unknown as {
      new (url: string, options: { headers: Record<string, string> }): WebSocket
    }
    const socket = new Socket(`${server.base.replace("http", "ws")}${path}`, {
      headers: { cookie, origin: server.base },
    })
    ws = socket
    socket.binaryType = "arraybuffer"
    socket.onmessage = (event) => {
      if (typeof event.data === "string") validateViewerState(JSON.parse(event.data))
      else frames.push(...(decoder.push(new Uint8Array(event.data as ArrayBuffer)) as HostFrame[]))
    }
    await until(() => frames.some((frame) => frame.type === "replay-end"))
    expect(frames.some((frame) => frame.type === "replay-begin")).toBe(true)
    connection.send({ type: "input", data: new TextEncoder().encode("!split\r") })
    await until(() => frames.some((frame) => frame.type === "output"))
    const begin = frames.find((frame) => frame.type === "replay-begin")
    if (begin?.type !== "replay-begin") throw new Error("no replay begin")
    for (const frame of frames)
      if (frame.type === "output") expect(frame.seq).toBeGreaterThan(begin.upTo)
    await server.api("/api/sessions", { method: "DELETE" })
    await until(() => ws?.readyState === WebSocket.CLOSED)
    expect(host.exitCode).toBeNull()
  } finally {
    ws?.close()
    connection?.send({ type: "control", action: "stop", generation: run.generation })
    await Promise.race([host.exited, Bun.sleep(5000)])
    connection?.close()
    const identity = processIdentity(host.pid, "host")
    if (identity) signalOwned(identity, "SIGTERM")
    await server.stop()
    fixture.cleanup()
  }
})

test.concurrent("browser receiver preserves ordered replay sizes, resets UTF-8 at replay begin and deduplicates live output", async () => {
  const reference = await createHeadlessTerminal({ cols: 12, rows: 4 })
  const display = await createHeadlessTerminal({ cols: 80, rows: 24 })
  try {
    reference.write("\x1b[31mhello😀\x1b[0m\r\nworld")
    reference.resize(8, 5)
    reference.write("é wide界")
    const replay = reference.createReplay()
    const receiver = new TerminalReceiver({
      write: (text) => display.write(text),
      resize: (cols, rows) => display.resize(cols, rows),
    })
    const json = new TextEncoder().encode(JSON.stringify(replay))
    receiver.receive({
      type: "replay-begin",
      epoch: 1,
      cols: replay.initialCols,
      rows: replay.initialRows,
      kind: "replay",
      truncated: false,
      upTo: 10,
    })
    for (let offset = 0; offset < json.length; offset += 3)
      receiver.receive({ type: "replay-chunk", epoch: 1, data: json.slice(offset, offset + 3) })
    receiver.receive({ type: "replay-end", epoch: 1 })
    receiver.receive({
      type: "output",
      seq: 10,
      data: new TextEncoder().encode("duplicate must not appear"),
    })
    const text = "\r\nA😀é"
    const bytes = new TextEncoder().encode(text)
    receiver.receive({ type: "output", seq: 11, data: bytes.slice(0, 5) })
    receiver.receive({ type: "output", seq: 12, data: bytes.slice(5) })
    reference.write(text)
    reference.renderUpdate()
    display.renderUpdate()
    expect(display.snapshot()).toEqual(reference.snapshot())
    receiver.receive({ type: "output", seq: 13, data: new Uint8Array([0xf0, 0x9f]) })
    receiver.receive({
      type: "replay-begin",
      epoch: 2,
      cols: 8,
      rows: 5,
      kind: "rebuild",
      truncated: true,
      upTo: 20,
    })
    receiver.receive({ type: "replay-chunk", epoch: 2, data: new TextEncoder().encode("freshé") })
    receiver.receive({ type: "replay-end", epoch: 2 })
    expect(() => receiver.receive({ type: "output", seq: 22, data: bytes })).toThrow("sequence gap")
    expect(() => receiver.receive({ type: "replay-chunk", epoch: 99, data: bytes })).toThrow(
      "epoch mismatch",
    )
  } finally {
    reference.dispose()
    display.dispose()
  }
})

test.concurrent("untrimmed replay retains its final journal size without an extra shrink before live continuation", async () => {
  const reference = await createHeadlessTerminal({ cols: 8, rows: 3 })
  const display = await createHeadlessTerminal({ cols: 80, rows: 24 })
  const sizes: number[][] = []
  try {
    reference.write("a123456789 b123456789 c123456789 d123456789\r\n")
    reference.resize(20, 8)
    reference.write("\x1b[31mexpanded-width-line\x1b[0m")
    const journal = reference.createReplay()
    const receiver = new TerminalReceiver({
      write: (text) => display.write(text),
      resize: (cols, rows) => {
        sizes.push([cols, rows])
        display.resize(cols, rows)
      },
    })
    receiver.receive({
      type: "replay-begin",
      epoch: 1,
      cols: journal.initialCols,
      rows: journal.initialRows,
      kind: "replay",
      truncated: false,
      upTo: 4,
    })
    receiver.receive({
      type: "replay-chunk",
      epoch: 1,
      data: new TextEncoder().encode(JSON.stringify(journal)),
    })
    receiver.receive({ type: "replay-end", epoch: 1 })
    expect(sizes).toEqual([
      [8, 3],
      [20, 8],
    ])
    expect({ cols: display.cols, rows: display.rows }).toEqual({ cols: 20, rows: 8 })
    const continuation = "!\r\nnext line after the replay"
    reference.write(continuation)
    receiver.receive({ type: "output", seq: 5, data: new TextEncoder().encode(continuation) })
    reference.renderUpdate()
    display.renderUpdate()
    expect(display.snapshot()).toEqual(reference.snapshot())
  } finally {
    reference.dispose()
    display.dispose()
  }
})

test.concurrent("real attach enforces current capability, one controller, phone size, bounded replay and Stop for another pairing", async () => {
  const fixture = await tmpRepo()
  const home = fixture.env.QUALITYLAYER_HOME as string
  const events = join(fixture.root, "events.jsonl")
  const run = createRun(home, {
    agent: "codex",
    cwd: fixture.repo,
    purpose: { kind: "new-task", request: "capabilities" },
    idempotencyKey: "capabilities",
  })
  writeLaunch(home, run.id, {
    argv: [fakePtyAgent(fixture.root), "--trusted"],
    cwd: fixture.repo,
    env: {
      HOME: fixture.home,
      PATH: process.env.PATH ?? "",
      QUALITYLAYER_RUN: run.id,
      QL_FAKE_EVENTS: events,
    },
    cols: 80,
    rows: 24,
    colors: { fg: 0x171717, bg: 0xfafafa, cursor: 0x171717 },
  })
  const host = Bun.spawn([BINARY, "agent-host", "--run", run.id], {
    cwd: fixture.repo,
    env: fixture.env,
    stdout: "ignore",
    stderr: "pipe",
  })
  const server = await startCockpit(fixture)
  let hostStderr = ""
  const stderrDrained = (async () => {
    const decoder = new TextDecoder()
    for await (const bytes of host.stderr) {
      hostStderr = (hostStderr + decoder.decode(bytes, { stream: true })).slice(-8192)
    }
    hostStderr = (hostStderr + decoder.decode()).slice(-8192)
  })()
  const sockets: WebSocket[] = []
  let connection: Awaited<ReturnType<typeof connectHost>> | undefined
  const open = async (cookie: string, protocol = "qualitylayer-control-v1") => {
    const Socket = WebSocket as unknown as {
      new (
        url: string,
        options: { protocols: string[]; headers: Record<string, string> },
      ): WebSocket
    }
    const ws = new Socket(`${server.base.replace("http", "ws")}/api/agent-runs/${run.id}/attach`, {
      protocols: [protocol],
      headers: { cookie, origin: server.base },
    })
    sockets.push(ws)
    const decoder = new FrameDecoder("host"),
      frames: HostFrame[] = [],
      states: ViewerState[] = []
    ws.binaryType = "arraybuffer"
    ws.onmessage = (message) => {
      if (typeof message.data === "string")
        states.push(validateViewerState(JSON.parse(message.data)))
      else
        frames.push(...(decoder.push(new Uint8Array(message.data as ArrayBuffer)) as HostFrame[]))
    }
    await until(() => states.length > 0 && frames.some((frame) => frame.type === "replay-end"))
    return {
      ws,
      frames,
      states,
      send: (frame: Parameters<typeof encodeFrame>[0]) =>
        ws.send(new Uint8Array(encodeFrame(frame)).buffer),
    }
  }
  try {
    await until(() => existsSync(readHost(home, run.id)?.socket ?? ""))
    connection = await connectHost(home, run.id)
    await until(
      () => existsSync(events) && readFileSync(events, "utf8").includes("synthetic-ready"),
    )
    const keyCookie = (await server.api("/api/session", { method: "POST" })).headers
      .get("set-cookie")
      ?.split(";")[0] as string
    const pairing = await fetch(`${server.base}/api/pair`, {
      method: "POST",
      headers: { cookie: keyCookie, origin: server.base },
      body: "{}",
    })
    expect(pairing.status).toBe(200)
    const { code } = (await pairing.json()) as { code: string }
    const paired = await fetch(`${server.base}/pair/${code}`, { redirect: "manual" })
    expect(paired.status).toBe(302)
    const otherCookie = paired.headers.get("set-cookie")?.split(";")[0] as string
    const controller = await open(keyCookie)
    expect(controller.states.at(-1)?.canType).toBe(true)
    controller.send({ type: "input", data: new Uint8Array(0) })
    controller.send({
      type: "input",
      data: new TextEncoder().encode("é😀\x1b[200~one\ntwo\x1b[201~"),
    })
    controller.send({ type: "resize", cols: 42, rows: 10 })
    await until(() =>
      controller.frames.some(
        (frame) =>
          frame.type === "output" && new TextDecoder().decode(frame.data).includes("SIZE:42,10"),
      ),
    )
    expect(readFileSync(events, "utf8")).toContain('"195","169"'.replaceAll('"', ""))
    const secondary = await open(keyCookie)
    expect(secondary.states.at(-1)?.canType).toBe(false)
    expect(secondary.states.at(-1)?.canTakeControl).toBe(true)
    secondary.send({ type: "input", data: new TextEncoder().encode("should-deny") })
    await until(() =>
      secondary.frames.some((frame) => frame.type === "error" && frame.code === "watch_only"),
    )
    expect(ptyInput(events)).not.toContain("should-deny")
    secondary.send({ type: "control", action: "take-control", generation: run.generation })
    await until(
      () =>
        secondary.states.at(-1)?.canType === true && controller.states.at(-1)?.canType === false,
    )
    const phone = await open(keyCookie, "qualitylayer-phone-v1")
    phone.send({ type: "control", action: "take-control", generation: run.generation })
    await until(() => phone.states.at(-1)?.canType === true)
    expect(phone.states.at(-1)?.canResize).toBe(false)
    phone.send({ type: "resize", cols: 99, rows: 99 })
    phone.send({ type: "input", data: new TextEncoder().encode("phone-proof") })
    await until(() =>
      phone.frames.some(
        (frame) =>
          frame.type === "output" && new TextDecoder().decode(frame.data).includes("phone-proof"),
      ),
    )
    expect(readHost(home, run.id)?.status).toBe("running")
    const other = await open(otherCookie)
    expect(other.states.at(-1)?.canTakeControl).toBe(false)
    other.send({ type: "control", action: "take-control", generation: run.generation })
    await until(() =>
      other.frames.some((frame) => frame.type === "error" && frame.code === "watch_only"),
    )
    const promoted = await server.api("/api/config", {
      method: "PUT",
      headers: { cookie: keyCookie },
      body: JSON.stringify({ typeFrom: "anyPaired" }),
    })
    expect(promoted.status).toBe(200)
    await until(() => other.states.at(-1)?.canTakeControl === true)
    other.send({ type: "control", action: "take-control", generation: run.generation })
    await until(() => other.states.at(-1)?.canType === true)
    updateRun(home, run.id, run.generation, {
      settings: { perm: "own", typeFrom: "anyPaired", onQuit: "keep", windowMode: "fold" },
    })
    await server.api("/api/config", {
      method: "PUT",
      headers: { cookie: keyCookie },
      body: JSON.stringify({ typeFrom: "keyPaired" }),
    })
    await until(() => other.states.at(-1)?.canType === false)
    const priorErrors = other.frames.filter((frame) => frame.type === "error").length
    other.send({ type: "input", data: new TextEncoder().encode("snapshot-must-not-promote") })
    await until(() => other.frames.filter((frame) => frame.type === "error").length > priorErrors)
    expect(other.frames.at(-1)).toMatchObject({ type: "error", code: "watch_only" })
    expect(ptyInput(events)).not.toContain("snapshot-must-not-promote")
    const preferredWatch = await open(keyCookie, "qualitylayer-watch-v1")
    expect(preferredWatch.states.at(-1)?.canType).toBe(false)
    expect(preferredWatch.states.at(-1)?.canTakeControl).toBe(true)
    preferredWatch.send({ type: "input", data: new TextEncoder().encode("watch-preinput") })
    await until(() =>
      preferredWatch.frames.some((frame) => frame.type === "error" && frame.code === "watch_only"),
    )
    expect(ptyInput(events)).not.toContain("watch-preinput")
    preferredWatch.send({ type: "control", action: "take-control", generation: run.generation })
    await until(() => preferredWatch.states.at(-1)?.canType === true)
    preferredWatch.send({ type: "input", data: new TextEncoder().encode("watch-promoted") })
    await until(() =>
      preferredWatch.frames.some(
        (frame) =>
          frame.type === "output" &&
          new TextDecoder().decode(frame.data).includes("watch-promoted"),
      ),
    )
    connection.send({ type: "input", data: new TextEncoder().encode("\r!replay\r") })
    await until(() => readFileSync(events, "utf8").includes("synthetic-replay-ready"))
    const late = await open(keyCookie, "qualitylayer-watch-v1")
    expect(late.frames.find((frame) => frame.type === "replay-begin")?.type).toBe("replay-begin")
    expect(
      late.frames
        .filter((frame) => frame.type === "replay-chunk")
        .reduce(
          (bytes, frame) => bytes + (frame.type === "replay-chunk" ? frame.data.length : 0),
          0,
        ),
    ).toBeGreaterThan(
      // ConPTY redraws its screen for the host instead of passing a megabyte of output through.
      process.platform === "win32" ? 0 : 1_000_000,
    )
    const malformed = await open(keyCookie, "qualitylayer-watch-v1")
    malformed.ws.send(JSON.stringify({ type: "viewer-state", canType: true }))
    await until(() => malformed.ws.readyState === WebSocket.CLOSED)
    expect(malformed.ws.readyState).toBe(WebSocket.CLOSED)
    // The replay flood may close slow viewers; reconnect before testing another pairing's Stop.
    const stopper = await open(otherCookie, "qualitylayer-watch-v1")
    expect(stopper.ws.readyState).toBe(WebSocket.OPEN)
    expect(stopper.states.at(-1)?.canType).toBe(false)
    expect(stopper.states.at(-1)?.canTakeControl).toBe(false)
    stopper.send({ type: "control", action: "stop", generation: run.generation })
    try {
      await until(() => host.exitCode !== null)
    } catch (cause) {
      throw new Error(
        `Stop did not finish its host: ${JSON.stringify({
          pid: host.pid,
          exitCode: host.exitCode,
          process: processIdentity(host.pid, "host"),
          host: readHost(home, run.id),
          run: readRun(home, run.id),
          sockets: sockets.map((socket) => socket.readyState),
          stderr: hostStderr,
        }).slice(-16384)}`,
        { cause },
      )
    }
    expect(readHost(home, run.id)?.cleanup?.complete).toBe(true)
  } finally {
    for (const socket of sockets) socket.close()
    connection?.send({ type: "control", action: "stop", generation: run.generation })
    await Promise.race([host.exited, Bun.sleep(5000)])
    connection?.close()
    const identity = processIdentity(host.pid, "host")
    if (identity) signalOwned(identity, "SIGTERM")
    await Promise.race([stderrDrained, Bun.sleep(100)])
    await server.stop()
    fixture.cleanup()
  }
})

test.concurrent("a silent terminal attachment closes at its persisted session expiry while its host keeps running", async () => {
  const fixture = await tmpRepo()
  const home = fixture.env.QUALITYLAYER_HOME as string
  const run = createRun(home, {
    agent: "codex",
    cwd: fixture.repo,
    purpose: { kind: "new-task", request: "expiry" },
    idempotencyKey: "expiry",
  })
  writeLaunch(home, run.id, {
    argv: [fakePtyAgent(fixture.root), "--trusted"],
    cwd: fixture.repo,
    env: { HOME: fixture.home, PATH: process.env.PATH ?? "", QUALITYLAYER_RUN: run.id },
    cols: 80,
    rows: 24,
    colors: { fg: 0x171717, bg: 0xfafafa, cursor: 0x171717 },
  })
  const host = Bun.spawn([BINARY, "agent-host", "--run", run.id], {
    cwd: fixture.repo,
    env: fixture.env,
    stdout: "ignore",
    stderr: "pipe",
  })
  let server = await startCockpit(fixture)
  let ws: WebSocket | undefined
  let connection: Awaited<ReturnType<typeof connectHost>> | undefined
  try {
    await until(() => existsSync(readHost(home, run.id)?.socket ?? ""))
    connection = await connectHost(home, run.id)
    const cookie = (await server.api("/api/session", { method: "POST" })).headers
      .get("set-cookie")
      ?.split(";")[0] as string
    await server.stop()
    const path = join(home, "cockpit.sessions")
    const sessions = JSON.parse(readFileSync(path, "utf8")) as { at: number }[]
    const kept = sessions[0]
    if (!kept) throw new Error("no persisted session to expire")
    kept.at = Date.now() - 30 * 24 * 60 * 60 * 1000 + 3500
    writeFileSync(path, `${JSON.stringify(sessions)}\n`, { mode: 0o600 })
    server = await startCockpit(fixture)
    const Socket = WebSocket as unknown as {
      new (url: string, options: { headers: Record<string, string> }): WebSocket
    }
    ws = new Socket(`${server.base.replace("http", "ws")}/api/agent-runs/${run.id}/attach`, {
      headers: { cookie, origin: server.base },
    })
    let code = 0
    ws.onclose = (event) => {
      code = event.code
    }
    await until(() => ws?.readyState === WebSocket.OPEN)
    await until(() => ws?.readyState === WebSocket.CLOSED)
    expect(code).toBe(1008)
    expect(host.exitCode).toBeNull()
    expect(
      (
        await fetch(`${server.base}/api/agent-runs/${run.id}/attach`, {
          headers: { cookie, origin: server.base },
        })
      ).status,
    ).toBe(401)
  } finally {
    ws?.close()
    connection?.send({ type: "control", action: "stop", generation: run.generation })
    await Promise.race([host.exited, Bun.sleep(5000)])
    connection?.close()
    const identity = processIdentity(host.pid, "host")
    if (identity) signalOwned(identity, "SIGTERM")
    await server.stop()
    fixture.cleanup()
  }
})

test("the public control sender addresses its exact live socket and clears after reconnect, revoke and disposal", async () => {
  const fixture = await tmpRepo()
  const home = fixture.env.QUALITYLAYER_HOME as string
  const run = createRun(home, {
    agent: "codex",
    cwd: fixture.repo,
    purpose: { kind: "new-task", request: "exact socket" },
    idempotencyKey: "exact-socket",
  })
  writeLaunch(home, run.id, {
    argv: [fakePtyAgent(fixture.root), "--trusted"],
    cwd: fixture.repo,
    env: { HOME: fixture.home, PATH: process.env.PATH ?? "", QUALITYLAYER_RUN: run.id },
    cols: 80,
    rows: 24,
    colors: { fg: 0x171717, bg: 0xfafafa, cursor: 0x171717 },
  })
  const host = Bun.spawn([BINARY, "agent-host", "--run", run.id], {
    cwd: fixture.repo,
    env: fixture.env,
    stdout: "ignore",
    stderr: "pipe",
  })
  const server = await startCockpit(fixture)
  const Original = globalThis.WebSocket
  const location = Object.getOwnPropertyDescriptor(globalThis, "location")
  let connection: Awaited<ReturnType<typeof connectHost>> | undefined
  let transport: AgentTransport | undefined
  let sender: TerminalControlSender | undefined
  const exposed: (TerminalControlSender | undefined)[] = []
  let state: ViewerState | undefined
  try {
    await until(() => existsSync(readHost(home, run.id)?.socket ?? ""))
    connection = await connectHost(home, run.id)
    const cookie = (await server.api("/api/session", { method: "POST" })).headers
      .get("set-cookie")
      ?.split(";")[0] as string
    const Native = Original as unknown as {
      new (
        url: string | URL,
        options: { protocols?: string | string[]; headers: Record<string, string> },
      ): WebSocket
    }
    // Bun has no browser cookie jar; the test adapter delegates every byte to the real native socket.
    globalThis.WebSocket = class extends Native {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, { protocols, headers: { cookie, origin: server.base } })
      }
    } as typeof WebSocket
    Object.defineProperty(globalThis, "location", {
      configurable: true,
      value: new URL(server.base),
    })
    transport = new AgentTransport({
      watching: true,
      generation: run.generation,
      resizeDisplay() {},
      onViewer: (next) => {
        state = next
      },
      onControl: (next) => {
        sender = next
        exposed.push(next)
      },
    })
    const options = { url: `/api/agent-runs/${run.id}/attach`, callbacks: {} }
    transport.connect(options)
    await until(() => state?.canTakeControl === true && sender !== undefined)
    const first = sender as TerminalControlSender
    expect(state?.controller).toBe(false)
    expect(state?.canType).toBe(false)
    expect(transport.sendInput("pre-control-denied")).toBe(false)
    expect(first("take-control")).toBe(true)
    // Typing opens only once the replay that follows taking control has ended, and the viewer state
    // with controller true can arrive first.
    await until(() => state?.controller === true && state?.canType === true)
    expect(transport.sendInput("post-control-input")).toBe(true)
    transport.disconnect()
    expect(sender).toBeUndefined()
    expect(first("stop")).toBe(false)
    state = undefined
    transport.connect(options)
    await until(() => state?.canTakeControl === true && sender !== undefined)
    const second = sender as unknown as TerminalControlSender
    expect(second).not.toBe(first)
    expect(first("stop")).toBe(false)
    expect(second("take-control")).toBe(true)
    await server.api("/api/sessions", { method: "DELETE" })
    await until(() => sender === undefined)
    expect(second("stop")).toBe(false)
    expect(host.exitCode).toBeNull()
    transport.destroy()
    expect(exposed.at(-1)).toBeUndefined()
  } finally {
    transport?.destroy()
    globalThis.WebSocket = Original
    if (location) Object.defineProperty(globalThis, "location", location)
    else Reflect.deleteProperty(globalThis, "location")
    connection?.send({ type: "control", action: "stop", generation: run.generation })
    await Promise.race([host.exited, Bun.sleep(5000)])
    connection?.close()
    const identity = processIdentity(host.pid, "host")
    if (identity) signalOwned(identity, "SIGTERM")
    await server.stop()
    fixture.cleanup()
  }
})
