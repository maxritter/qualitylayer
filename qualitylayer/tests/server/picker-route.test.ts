import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs"
import { createServer, type Socket } from "node:net"
import { join } from "node:path"
import type { ServerWebSocket } from "bun"
import { createHeadlessTerminal } from "restty/headless"
import { markViewing } from "../../src/core/conversation/approvals.ts"
import { awaitPicker } from "../../src/core/conversation/pickers.ts"
import { clearConversationCache } from "../../src/core/conversation/service.ts"
import {
  encodeFrame,
  FrameDecoder,
  type HostFrame,
  PROTOCOL_VERSION,
} from "../../src/core/run/protocol.ts"
import {
  createRun,
  socketPath as nativeSocketPath,
  nextGeneration,
  processIdentity,
  readRun,
  runDir,
  updateRun,
  writeHost,
  writeToken,
} from "../../src/core/run/registry.ts"
import { keyOf } from "../../src/core/task/binding.ts"
import { type AgentSocketData, RunAttachments } from "../../src/server/runs.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Sessions, sessionCookieName } from "../../src/server/sessions.ts"
import { Hub, startWatching } from "../../src/server/watch.ts"
import { world } from "../helpers/lastingWorld.ts"

test("a picker heartbeat wakes the conversation through the existing bounded watcher", async () => {
  const w = await world()
  let stop = () => {}
  try {
    const repo = await w.repo("picker-heartbeat")
    const beat = join(w.home, "pickers", "claude-code-fixture", "beats", "call.json")
    await repo.ctx.fs.mkdir(join(w.home, "pickers", "claude-code-fixture", "beats"))
    const hub = new Hub()
    const paths: string[] = []
    hub.observe((event) => {
      if (event.type === "live-changed" && event.path) paths.push(event.path)
    })
    stop = await startWatching(repo.ctx, hub)
    await repo.ctx.fs.atomicWrite(beat, JSON.stringify({ at: Date.now() }))
    const deadline = Date.now() + 20_000
    while (!paths.includes(beat) && Date.now() < deadline) await Bun.sleep(10)
    expect(paths).toContain(beat)
  } finally {
    stop()
    await w.cleanup()
  }
})

import { admitted } from "../helpers/admission.ts"
import { fakeClock } from "../helpers/memCtx.ts"

test("Claude question snapshots require the current socket proof even for same-cookie tabs", async () => {
  const w = await world()
  let api: RunAttachments | undefined
  try {
    const repo = await w.repo("claude-picker-viewer")
    const clock = fakeClock()
    const ctx = { ...repo.ctx, clock }
    const sessions = new Sessions(ctx)
    const session = await sessions.start(true)
    const token = "synthetic-claude-viewer"
    const port = 41986
    api = new RunAttachments(ctx, { token, port, sessions })
    const routes = api
    const run = createRun(w.home, {
      agent: "claude-code",
      cwd: repo.dir,
      purpose: { kind: "terminal" },
      idempotencyKey: "claude-viewer",
    })
    updateRun(w.home, run.id, 1, { nativeSession: "claude-viewer", status: "running" })
    const proof = "a".repeat(64)
    const ws = { data: { run: run.id, session, generation: 1 } }
    const attachments = Reflect.get(api, "attachments") as Map<unknown, unknown>
    attachments.set(ws, {
      ws,
      closed: false,
      replaying: false,
      pickerProof: { value: proof, generation: 1 },
    })
    ;(Reflect.get(api, "controllers") as Map<string, unknown>).set(run.id, ws)
    const read = (withProof: boolean) =>
      routes.route(
        new Request(`http://127.0.0.1:${port}/api/agent-runs/${run.id}/conversation`, {
          headers: {
            host: `127.0.0.1:${port}`,
            cookie: `${sessionCookieName(token)}=${session}`,
            ...(withProof ? { "x-qualitylayer-picker-proof": proof } : {}),
          },
        }),
      )
    await markViewing(ctx, "claude-code", "claude-viewer")
    let failure: unknown
    clock.at(clock.now() + 250, async () => {
      try {
        const watcher = await (await read(false)).json()
        expect(watcher.question).toMatchObject({ answerable: false, availability: "read-only" })
        const controller = await (await read(true)).json()
        expect(controller.question).toMatchObject({ answerable: true, availability: "ready" })
        updateRun(w.home, run.id, 1, { status: "stopped" })
        nextGeneration(w.home, run.id, 1, { status: "running" })
        const stale = await (await read(true)).json()
        expect(stale.question).toMatchObject({ answerable: false, availability: "read-only" })
      } catch (cause) {
        failure = cause
      }
    })
    await awaitPicker(
      ctx,
      {
        session_id: "claude-viewer",
        tool_use_id: "call",
        tool_input: {
          questions: [{ header: "Colour", question: "Which?", options: [{ label: "Blue" }] }],
        },
      },
      { maxMs: 500 },
    )
    if (failure) throw failure
  } finally {
    if (api) (Reflect.get(api, "attachments") as Map<unknown, unknown>).clear()
    api?.dispose()
    await w.cleanup()
  }
})

test("settled Claude runs release question capacity and stale calls stay rejected", async () => {
  const w = await world()
  let api: RunAttachments | undefined
  try {
    const repo = await w.repo("settled-claude-pickers")
    const clock = fakeClock()
    const ctx = { ...repo.ctx, clock }
    const sessions = new Sessions(ctx)
    const session = await sessions.start(true)
    const token = "synthetic-settled-picker"
    const port = 41984
    api = new RunAttachments(ctx, { token, port, sessions })
    const routes = api
    const attachments = Reflect.get(api, "attachments") as Map<unknown, unknown>
    const controllers = Reflect.get(api, "controllers") as Map<string, unknown>
    for (let i = 0; i < 201; i++) {
      const native = `settled-${i}`
      const run = createRun(w.home, {
        agent: "claude-code",
        cwd: repo.dir,
        purpose: { kind: "terminal" },
        idempotencyKey: native,
      })
      updateRun(w.home, run.id, 1, { nativeSession: native, status: "running" })
      const proof = `proof-${i}`
      const ws = { data: { run: run.id, session, generation: 1 } }
      attachments.set(ws, {
        ws,
        closed: false,
        replaying: false,
        host: { ready: { generation: 1 } },
        pickerProof: { value: proof, generation: 1 },
      })
      controllers.set(run.id, ws)
      const post = () =>
        routes.route(
          new Request(`http://127.0.0.1:${port}/api/agent-runs/${run.id}/picker`, {
            method: "POST",
            headers: {
              host: `127.0.0.1:${port}`,
              origin: `http://127.0.0.1:${port}`,
              cookie: `${sessionCookieName(token)}=${session}`,
              "content-type": "application/json",
              "x-qualitylayer-picker-proof": proof,
            },
            body: JSON.stringify({
              callId: "call",
              generation: 1,
              answers: { "call:0": ["Blue"] },
            }),
          }),
        )
      await markViewing(ctx, "claude-code", native)
      let failure: unknown
      clock.at(clock.now() + 250, async () => {
        try {
          await markViewing(ctx, "claude-code", native)
          expect((await post()).status).toBe(200)
          expect((await post()).status).toBe(200)
        } catch (error) {
          failure = error
        }
      })
      const answer = await awaitPicker(
        ctx,
        {
          session_id: native,
          tool_use_id: "call",
          tool_input: {
            questions: [{ header: "Colour", question: "Which?", options: [{ label: "Blue" }] }],
          },
        },
        { maxMs: 500 },
      )
      if (failure) throw failure
      expect(answer).not.toBeNull()
      if (i === 200) expect((await post()).status).toBe(409)
      controllers.delete(run.id)
      attachments.delete(ws)
    }
  } finally {
    if (api) (Reflect.get(api, "attachments") as Map<unknown, unknown>).clear()
    api?.dispose()
    await w.cleanup()
  }
}, 20_000)

test("a watcher cannot answer a picker or acquire typing authority through HTTP", async () => {
  const w = await world()
  try {
    const repo = await w.repo("picker-authority")
    const sessions = new Sessions(repo.ctx)
    const session = await sessions.start(true)
    const token = "synthetic-picker-token"
    const port = 41979
    const api = new RunAttachments(repo.ctx, { token, port, sessions })
    const run = createRun(w.home, {
      agent: "codex",
      cwd: repo.dir,
      purpose: { kind: "terminal" },
      idempotencyKey: "picker-route",
    })
    updateRun(w.home, run.id, 1, { nativeSession: "native-session", status: "running" })
    const response = await api.route(
      new Request(`http://127.0.0.1:${port}/api/agent-runs/${run.id}/picker`, {
        method: "POST",
        headers: {
          host: `127.0.0.1:${port}`,
          origin: `http://127.0.0.1:${port}`,
          cookie: `${sessionCookieName(token)}=${session}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ callId: "call", questionId: "q1", generation: 1, picks: ["A"] }),
      }),
    )
    expect(response.status).toBe(403)
  } finally {
    await w.cleanup()
  }
})

async function nativeFixture(
  version = "codex-cli 0.164.0",
  replayKind: "rebuild" | "replay" = "rebuild",
  outputGap = false,
) {
  const w = await world()
  const repo = await w.repo("picker-native")
  const sessions = new Sessions(repo.ctx)
  const session = await sessions.start(true)
  const token = "synthetic-picker-native-token"
  const port = 41981
  const api = new RunAttachments(repo.ctx, { token, port, sessions })
  const run = createRun(w.home, {
    agent: "codex",
    cwd: repo.dir,
    purpose: { kind: "terminal" },
    idempotencyKey: "native-picker",
  })
  updateRun(w.home, run.id, 1, {
    nativeSession: "picker-native-session",
    status: "running",
    binary: { path: "/fixture/codex", version },
  })
  const identity = processIdentity(process.pid, "host")
  if (!identity) throw new Error("fixture process identity unavailable")
  const hostToken = writeToken(w.home, run.id)
  const socketPath = nativeSocketPath(w.home, run.id)
  writeHost(w.home, run.id, {
    protocol: PROTOCOL_VERSION,
    run: run.id,
    generation: 1,
    pid: process.pid,
    processStart: identity.processStart,
    pidDomain: identity.pidDomain,
    socket: socketPath,
    tokenHash: createHash("sha256").update(hostToken).digest("hex"),
    agent: "codex",
    cwd: repo.dir,
    startedAt: run.startedAt,
    status: "running",
  })
  const day = new Date(run.startedAt).toISOString().slice(0, 10).replaceAll("-", "/")
  const transcripts = join(w.root, "home", ".codex", "sessions", day)
  mkdirSync(transcripts, { recursive: true })
  const transcript = join(transcripts, "rollout-synthetic-picker-native-session.jsonl")
  const questions = [
    {
      id: "q1",
      header: "Colour",
      question: "Which colour?",
      options: [{ label: "Blue" }, { label: "Red" }],
    },
    {
      id: "q2",
      header: "Shape",
      question: "Which shape?",
      options: [{ label: "Circle" }, { label: "Square" }],
    },
  ]
  const append = (payload: unknown) =>
    appendFileSync(transcript, `${JSON.stringify({ type: "response_item", payload })}\n`)
  writeFileSync(
    transcript,
    `${JSON.stringify({ type: "session_meta", payload: { id: "picker-native-session", cwd: repo.dir, cli_version: "0.164.0" } })}\n`,
  )
  append({
    type: "function_call",
    call_id: "call",
    name: "request_user_input",
    arguments: JSON.stringify({ questions }),
  })
  clearConversationCache()
  let index = 0
  let cursor = 0
  let notes: string | undefined
  let sequence = 0
  let onInput: ((keys: string) => void) | undefined
  const input: string[] = []
  const answers: Record<string, { answers: string[] }> = {}
  const sockets = new Set<Socket>()
  const screen = () =>
    `\u001b[2J\u001b[HQuestion ${index + 1}/2\r\n${questions[index]?.question ?? "Done"}\r\n${notes === undefined ? `› ${cursor + 1}. ${questions[index]?.options[cursor]?.label ?? "None of the above"}  description\r\n tab to add notes` : `tab or esc to clear notes\r\n${notes}`}`
  const nativeScreen =
    replayKind === "replay" ? await createHeadlessTerminal({ cols: 100, rows: 20 }) : undefined
  nativeScreen?.write(screen())
  const send = (socket: Socket, frame: HostFrame) => {
    if (!socket.destroyed) socket.write(encodeFrame(frame))
  }
  const server = createServer((socket) => {
    socket.on("error", () => {})
    sockets.add(socket)
    socket.on("close", () => sockets.delete(socket))
    const decoder = new FrameDecoder("server")
    socket.on("data", (bytes) => {
      for (const frame of decoder.push(typeof bytes === "string" ? Buffer.from(bytes) : bytes)) {
        if (frame.type === "hello")
          send(socket, {
            type: "ready",
            protocol: PROTOCOL_VERSION,
            run: run.id,
            generation: 1,
            pid: process.pid,
            processStart: identity.processStart,
          })
        if (frame.type === "attach") {
          send(socket, {
            type: "replay-begin",
            epoch: 1,
            cols: 100,
            rows: 20,
            kind: replayKind,
            truncated: false,
            upTo: sequence,
          })
          const data = nativeScreen
            ? JSON.stringify({ ...nativeScreen.createReplay(), data: undefined })
            : screen()
          send(socket, { type: "replay-chunk", epoch: 1, data: Buffer.from(data) })
          send(socket, { type: "replay-end", epoch: 1 })
        }
        if (frame.type === "input") {
          const keys = Buffer.from(frame.data).toString()
          input.push(keys)
          if (keys === "\u001b[B") cursor = (cursor + 1) % 3
          if (keys === "\t") notes = ""
          if (keys.startsWith("\u001b[200~")) notes = keys.slice(6, -6)
          if (keys === "\r") {
            const q = questions[index]
            if (q)
              answers[q.id] = {
                answers:
                  notes === undefined
                    ? [q.options[cursor]?.label ?? "None of the above"]
                    : ["None of the above", `user_note: ${notes}`],
              }
            index++
            cursor = 0
            notes = undefined
            if (index === questions.length)
              append({
                type: "function_call_output",
                call_id: "call",
                output: JSON.stringify({ answers }),
              })
          }
          onInput?.(keys)
          nativeScreen?.write(screen())
          const nextSequence = ++sequence + (outputGap ? 1 : 0)
          for (const held of sockets)
            send(held, { type: "output", seq: nextSequence, data: Buffer.from(screen()) })
        }
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(socketPath, resolve))
  const frames: unknown[] = []
  const ws = {
    data: { run: run.id, session, generation: 1, watching: false, phone: false },
    getBufferedAmount: () => 0,
    send: (frame: unknown) => {
      frames.push(frame)
      return 1
    },
    close: () => {},
  } as unknown as ServerWebSocket<AgentSocketData>
  await api.open(ws)
  const deadline = Date.now() + 20_000
  while (
    !frames.some(
      (frame) =>
        frame instanceof Uint8Array &&
        new FrameDecoder("host").push(frame).some((f) => f.type === "replay-end"),
    ) &&
    Date.now() < deadline
  )
    await Bun.sleep(10)
  const pickerProof = () => {
    for (const frame of frames.toReversed()) {
      if (typeof frame !== "string") continue
      const value = JSON.parse(frame) as { type?: string; pickerProof?: string }
      if (value.type === "viewer-state") return value.pickerProof
    }
    return undefined
  }
  while (!pickerProof() && Date.now() < deadline) await Bun.sleep(10)
  if (!pickerProof()) throw new Error("The controller received no picker proof")
  const request = (
    path: string,
    method = "GET",
    body?: unknown,
    cookie = session,
    withProof: boolean | string = true,
  ) =>
    api.route(
      new Request(`http://127.0.0.1:${port}/api/agent-runs/${run.id}/${path}`, {
        method,
        headers: {
          host: `127.0.0.1:${port}`,
          origin: `http://127.0.0.1:${port}`,
          cookie: `${sessionCookieName(token)}=${cookie}`,
          "content-type": "application/json",
          ...(withProof && (typeof withProof === "string" || pickerProof())
            ? {
                "x-qualitylayer-picker-proof":
                  typeof withProof === "string" ? withProof : (pickerProof() as string),
              }
            : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    )
  return {
    w,
    repo,
    run,
    api,
    ws,
    input,
    sessions,
    append,
    request,
    proof: pickerProof,
    setOnInput: (fn: (keys: string) => void) => {
      onInput = fn
    },
    close: async () => {
      api.dispose()
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      nativeScreen?.dispose()
      clearConversationCache()
      await w.cleanup()
    },
  }
}

test("an actual controller answers from the host's normal Restty JSON replay journal", async () => {
  const f = await nativeFixture("codex-cli 0.164.0", "replay")
  try {
    expect((await (await f.request("conversation")).json()).question).toMatchObject({
      answerable: true,
    })
    const body = { callId: "call", questionId: "q1", generation: 1, picks: ["Red"] }
    expect((await f.request("picker", "POST", body, undefined, false)).status).toBe(403)
    expect((await f.request("picker", "POST", { ...body, generation: 2 })).status).toBe(409)
    expect(f.input).toEqual([])
    expect(await (await f.request("picker", "POST", body)).json()).toMatchObject({
      status: "submitted",
    })
    expect(f.input).toEqual(["\u001b[B", "\r"])
  } finally {
    await f.close()
  }
})

test("a live output gap closes the journal picker without sending Enter", async () => {
  const f = await nativeFixture("codex-cli 0.164.0", "replay", true)
  try {
    expect(
      await (
        await f.request("picker", "POST", {
          callId: "call",
          questionId: "q1",
          generation: 1,
          picks: ["Red"],
        })
      ).json(),
    ).toMatchObject({ status: "refused" })
    expect(f.input).toEqual(["\u001b[B"])
    expect(f.input).not.toContain("\r")
  } finally {
    await f.close()
  }
})

test("the actual controller snapshot and submission accept one qualified version line with diagnostics", async () => {
  const version =
    'codex-cli 0.164.0\nWARNING: proceeding, even though we could not create PATH aliases: Refusing to create helper binaries under temporary dir "/tmp/fixture"'
  const f = await nativeFixture(version)
  try {
    const snapshot = await (await f.request("conversation")).json()
    expect(snapshot.question).toMatchObject({ answerable: true })
    expect(snapshot.question.availability).not.toBe("unsupported")
    const readOnly = await f.sessions.start(false)
    const watcher = await (
      await f.request("conversation", "GET", undefined, readOnly, false)
    ).json()
    expect(watcher.question).toMatchObject({ answerable: false, availability: "read-only" })
    const body = { callId: "call", questionId: "q1", generation: 1, picks: ["Red"] }
    expect((await f.request("picker", "POST", body, undefined, false)).status).toBe(403)
    expect((await f.request("picker", "POST", { ...body, generation: 2 })).status).toBe(409)
    expect(f.input).toEqual([])
    expect(await (await f.request("picker", "POST", body)).json()).toMatchObject({
      status: "submitted",
    })
    expect(await (await f.request("picker", "POST", body)).json()).toMatchObject({
      status: "submitted",
    })
    expect(f.input).toEqual(["\u001b[B", "\r"])
    expect(readRun(f.w.home, f.run.id)?.binary?.version).toBe(version)
  } finally {
    await f.close()
  }
})

for (const version of [
  "codex-cli 0.164.1",
  "codex-cli 0.164.0-beta.1",
  "codex-cli 0.164.0\ncodex-cli 0.164.1",
]) {
  test(`snapshots and submissions both refuse the unqualified version ${JSON.stringify(version)}`, async () => {
    const f = await nativeFixture(version)
    try {
      expect((await (await f.request("conversation")).json()).question).toMatchObject({
        answerable: false,
        availability: "unsupported",
      })
      expect(
        await (
          await f.request("picker", "POST", {
            callId: "call",
            questionId: "q1",
            generation: 1,
            picks: ["Red"],
          })
        ).json(),
      ).toMatchObject({ status: "refused" })
      expect(f.input).toEqual([])
    } finally {
      await f.close()
    }
  })
}

test("a watcher tab sharing the controller cookie cannot answer without its socket proof", async () => {
  const f = await nativeFixture()
  try {
    const states: Record<string, unknown>[] = []
    const watcher = {
      data: { ...f.ws.data, watching: true },
      getBufferedAmount: () => 0,
      send: (data: unknown) => {
        if (typeof data === "string") states.push(JSON.parse(data))
        return 1
      },
      close: () => {},
    } as unknown as ServerWebSocket<AgentSocketData>
    await f.api.open(watcher)
    expect(states.some((state) => state.type === "viewer-state")).toBe(true)
    expect(states.every((state) => !Object.hasOwn(state, "pickerProof"))).toBe(true)
    const response = await f.request(
      "picker",
      "POST",
      { callId: "call", questionId: "q1", generation: 1, picks: ["Red"] },
      undefined,
      false,
    )
    expect(response.status).toBe(403)
    expect(f.input).toEqual([])
  } finally {
    await f.close()
  }
})

test("picker proofs are scoped to one run and are absent from conversation snapshots", async () => {
  const first = await nativeFixture()
  const second = await nativeFixture()
  try {
    const proof = first.proof()
    expect(proof).toMatch(/^[a-f0-9]{64}$/)
    const response = await second.request(
      "picker",
      "POST",
      { callId: "call", questionId: "q1", generation: 1, picks: ["Red"] },
      undefined,
      proof,
    )
    expect(response.status).toBe(403)
    expect(second.input).toEqual([])
    expect(await (await first.request("conversation")).text()).not.toContain(proof as string)
  } finally {
    await first.close()
    await second.close()
  }
})

test("taking control rotates a socket's proof and refuses its prior proof", async () => {
  const f = await nativeFixture()
  try {
    const before = f.proof()
    f.api.message(
      f.ws,
      Buffer.from(encodeFrame({ type: "control", action: "take-control", generation: 1 })),
    )
    const deadline = Date.now() + 20_000
    while (f.proof() === before && Date.now() < deadline) await Bun.sleep(10)
    expect(f.proof()).toMatch(/^[a-f0-9]{64}$/)
    expect(f.proof()).not.toBe(before)
    expect(
      (
        await f.request(
          "picker",
          "POST",
          { callId: "call", questionId: "q1", generation: 1, picks: ["Red"] },
          undefined,
          before,
        )
      ).status,
    ).toBe(403)
    expect(f.input).toEqual([])
  } finally {
    await f.close()
  }
})

test("a newer persisted run with stale host evidence invalidates a previously issued picker proof", async () => {
  const f = await nativeFixture()
  try {
    const before = f.proof()
    const current = readRun(f.w.home, f.run.id)
    if (!current) throw new Error("Missing native picker fixture")
    // Stale host evidence is deliberately inconsistent; a real Resume must first finish cleanup.
    writeFileSync(
      join(runDir(f.w.home, f.run.id), "run.json"),
      JSON.stringify({ ...current, generation: 2 }),
    )
    await f.api.refreshCapabilities()
    expect(f.proof()).toBeUndefined()
    expect(
      (
        await f.request(
          "picker",
          "POST",
          { callId: "call", questionId: "q1", generation: 2, picks: ["Red"] },
          undefined,
          before,
        )
      ).status,
    ).toBe(403)
    expect(f.input).toEqual([])
  } finally {
    await f.close()
  }
})

for (const phase of ["notes focus", "paste"] as const) {
  test(`revoking socket proof during ${phase} sends no Submit`, async () => {
    const f = await nativeFixture()
    try {
      f.setOnInput((keys) => {
        if (
          (phase === "notes focus" && keys === "\t") ||
          (phase === "paste" && keys.startsWith("\u001b[200~"))
        )
          f.api.close(f.ws)
      })
      expect(
        await (
          await f.request("picker", "POST", {
            callId: "call",
            questionId: "q1",
            generation: 1,
            picks: { own: "Custom" },
          })
        ).json(),
      ).toMatchObject({ status: "refused" })
      expect(f.input).not.toContain("\r")
    } finally {
      await f.close()
    }
  })
}

test("the mounted controller answers one question, retains snapshot progress, and confirms the final native result", async () => {
  const f = await nativeFixture()
  try {
    const body = { callId: "call", questionId: "q1", generation: 1, picks: ["Red"] }
    const watcher = await f.sessions.start(true)
    expect((await f.request("picker", "POST", body, watcher)).status).toBe(403)
    expect((await f.request("picker", "POST", { ...body, generation: 2 })).status).toBe(409)
    expect(f.input).toEqual([])
    const first = await f.request("picker", "POST", body)
    expect(await first.json()).toMatchObject({ status: "submitted" })
    expect(f.input).toEqual(["\u001b[B", "\r"])
    expect(await (await f.request("picker", "POST", body)).json()).toMatchObject({
      status: "submitted",
    })
    expect(f.input).toHaveLength(2)
    const snapshot = await (await f.request("conversation")).json()
    expect(snapshot.question.submitted).toEqual([{ questionId: "q1", picks: ["Red"] }])
    expect(
      await (
        await f.request("picker", "POST", { ...body, questionId: "q2", picks: ["Square"] })
      ).json(),
    ).toMatchObject({ status: "confirmed" })
    expect((await (await f.request("conversation")).json()).question).toBeNull()
  } finally {
    await f.close()
  }
})

test("revoking the controller during native navigation prevents Submit and preserves the open question", async () => {
  const f = await nativeFixture()
  try {
    f.setOnInput((keys) => {
      if (keys === "\u001b[B") f.api.close(f.ws)
    })
    expect(
      await (
        await f.request("picker", "POST", {
          callId: "call",
          questionId: "q1",
          generation: 1,
          picks: ["Red"],
        })
      ).json(),
    ).toMatchObject({ status: "refused" })
    expect(f.input).toEqual(["\u001b[B"])
    expect((await (await f.request("conversation")).json()).question?.id).toBe("call")
  } finally {
    await f.close()
  }
})

test("ordinary terminal input waits until the complete picker submission releases its run", async () => {
  const f = await nativeFixture()
  try {
    f.setOnInput((keys) => {
      if (keys === "\u001b[B")
        f.api.message(f.ws, Buffer.from(encodeFrame({ type: "input", data: Buffer.from("typed") })))
    })
    expect(
      await (
        await f.request("picker", "POST", {
          callId: "call",
          questionId: "q1",
          generation: 1,
          picks: ["Red"],
        })
      ).json(),
    ).toMatchObject({ status: "submitted" })
    const deadline = Date.now() + 20_000
    while (f.input.length < 3 && Date.now() < deadline) await Bun.sleep(10)
    expect(f.input).toEqual(["\u001b[B", "\r", "typed"])
  } finally {
    await f.close()
  }
})

test("the outside Claude route requires typing rights, the current task session and its exact pending call", async () => {
  const w = await world()
  try {
    const repo = await w.repo("outside-picker")
    const task = await repo.task("Choose a colour")
    const clock = fakeClock()
    const ctx = { ...repo.ctx, clock }
    const session = "outside-claude"
    const owner = keyOf(session)
    await ctx.fs.mkdir(join(ctx.home, "projects", task.repoId, "sessions"))
    await ctx.fs.atomicWrite(
      join(ctx.home, "projects", task.repoId, "sessions", `${owner}.json`),
      JSON.stringify({ slug: task.slug, source: "workflow", at: clock.now() }),
    )
    const live = join(task.runtimeDir, "live")
    await ctx.fs.mkdir(join(live, owner))
    await ctx.fs.atomicWrite(
      join(live, "owner.json"),
      JSON.stringify({ key: owner, at: clock.now() }),
    )
    await ctx.fs.atomicWrite(
      join(live, owner, "process.json"),
      JSON.stringify({
        pid: process.pid,
        agent: "claude-code",
        transcript: null,
        at: clock.now(),
        sessionId: session,
      }),
    )
    const sessions = new Sessions(ctx)
    const controller = await sessions.start(true)
    const watcher = await sessions.start(false)
    const token = "synthetic-outside-picker"
    const port = 41982
    const handle = createHandler(admitted(ctx), { token, port, sessions }, new Hub())
    const post = (body: unknown, cookie = controller) =>
      handle(
        new Request(`http://127.0.0.1:${port}/api/tasks/${task.repoId}~${task.slug}/picker`, {
          method: "POST",
          headers: {
            host: `127.0.0.1:${port}`,
            origin: `http://127.0.0.1:${port}`,
            cookie: `${sessionCookieName(token)}=${cookie}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        }),
      )
    await markViewing(ctx, "claude-code", session)
    let scenarioError: unknown
    clock.at(clock.now() + 250, async () => {
      try {
        await markViewing(ctx, "claude-code", session)
        const answer = { session, callId: "call", answers: { "call:0": ["Blue"] } }
        expect((await post(answer, watcher)).status).toBe(403)
        expect((await (await post({ ...answer, session: "foreign" })).json()).ok).toBe(false)
        expect((await (await post({ ...answer, callId: "old" })).json()).ok).toBe(false)
        await ctx.fs.atomicWrite(
          join(live, owner, "process.json"),
          JSON.stringify({ pid: process.pid, agent: "codex", sessionId: session }),
        )
        expect((await (await post(answer)).json()).ok).toBe(false)
        await ctx.fs.atomicWrite(
          join(live, owner, "process.json"),
          JSON.stringify({ pid: process.pid, agent: "claude-code", sessionId: session }),
        )
        const appRun = createRun(w.home, {
          agent: "claude-code",
          cwd: repo.dir,
          purpose: { kind: "terminal" },
          idempotencyKey: "app-owned-picker",
        })
        updateRun(w.home, appRun.id, 1, { nativeSession: session, status: "running" })
        expect((await (await post(answer)).json()).ok).toBe(false)
        updateRun(w.home, appRun.id, 1, { status: "stopped" })
        expect(await (await post(answer)).json()).toMatchObject({
          ok: true,
          status: "submitted",
        })
      } catch (cause) {
        scenarioError = cause
      }
    })
    const output = await awaitPicker(ctx, {
      session_id: session,
      tool_use_id: "call",
      tool_input: {
        questions: [
          {
            header: "Colour",
            question: "Which colour?",
            options: [{ label: "Blue" }, { label: "Red" }],
          },
        ],
      },
    })
    if (scenarioError) throw scenarioError
    expect(output).toMatchObject({
      hookSpecificOutput: { updatedInput: { answers: { "Which colour?": "Blue" } } },
    })
  } finally {
    await w.cleanup()
  }
})
