import { expect, jest, test } from "bun:test"
import type { ServerWebSocket, WebSocketOptions } from "bun"
import { VERSION } from "../../src/core/version.ts"
import {
  EVENT_SOCKET_BUFFER_BYTES,
  type EventSocketData,
  eventSockets,
} from "../../src/server/event-socket.ts"
import { sessionAuthority, sessionOf } from "../../src/server/guard.ts"
import { createHandler } from "../../src/server/serve.ts"
import { REMEMBER_SECONDS, Sessions } from "../../src/server/sessions.ts"
import { Hub } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"
import { memCtx } from "../helpers/memCtx.ts"

const origin = "http://127.0.0.1:41998"

async function fixture() {
  const { ctx, clock } = memCtx()
  const hub = new Hub()
  const sessions = new Sessions(ctx)
  const guard = { port: 41998, token: "fixture", sessions }
  const handle = createHandler(admitted(ctx), guard, hub)
  const paired = await handle(
    new Request(`${origin}/api/session`, {
      method: "POST",
      headers: { host: "127.0.0.1:41998", origin, "x-qualitylayer-token": "fixture" },
    }),
  )
  const cookie = paired.headers.get("set-cookie")?.split(";")[0]
  if (!cookie) throw new Error("The fixture did not establish a browser session")
  const session = sessionOf(new Request(origin, { headers: { cookie } }), guard.token)
  if (!session) throw new Error("The fixture cookie has no session")
  return {
    hub,
    handle,
    cookie,
    session,
    sessions,
    guard,
    clock,
    access: { sessions, now: () => ctx.clock.now() },
  }
}

test("a paired same-origin page can upgrade the existing read-only event stream", async () => {
  const { hub, handle, cookie } = await fixture()
  const response = await handle(
    new Request(`${origin}/stream`, {
      headers: { host: "127.0.0.1:41998", origin, cookie, upgrade: "websocket" },
    }),
  )
  await response.body?.cancel()
  expect(response.status).toBe(426)
  expect(hub.size).toBe(0)
})

test("event upgrades require a cookie and exact origin, with no token in the URL or header", async () => {
  const { handle, cookie } = await fixture()
  const cases: { headers: Record<string, string>; search?: string; status: number }[] = [
    { headers: { origin }, status: 401 },
    { headers: { cookie }, status: 403 },
    { headers: { origin: "https://foreign.example", cookie }, status: 403 },
    { headers: { origin, cookie }, search: "?token=fixture", status: 403 },
    { headers: { origin, "x-qualitylayer-token": "fixture" }, status: 403 },
    { headers: { origin, cookie, "x-qualitylayer-token": "fixture" }, status: 403 },
  ]
  for (const item of cases) {
    const response = await handle(
      new Request(`${origin}/stream${item.search ?? ""}`, {
        headers: { host: "127.0.0.1:41998", upgrade: "websocket", ...item.headers },
      }),
    )
    await response.body?.cancel()
    expect(response.status).toBe(item.status)
  }
})

test("paired legacy EventSource clients keep the existing SSE contract", async () => {
  const { hub, handle, cookie } = await fixture()
  const response = await handle(
    new Request(`${origin}/stream`, {
      headers: { host: "127.0.0.1:41998", cookie },
    }),
  )
  expect(response.status).toBe(200)
  expect(response.headers.get("content-type")).toBe("text/event-stream")
  expect(hub.size).toBe(1)
  await response.body?.cancel()
  expect(hub.size).toBe(0)
})

function socketFixture(session: string) {
  let buffered = 0
  const sent: string[] = []
  const closed: number[] = []
  const socket = {
    data: { kind: "events", session } as EventSocketData,
    getBufferedAmount: () => buffered,
    send: (text: string) => {
      sent.push(text)
      buffered += Buffer.byteLength(text)
      return -1
    },
    close: (code = 1000) => closed.push(code),
  } as unknown as ServerWebSocket<EventSocketData>
  return { socket, sent, closed, buffered: () => buffered }
}

test("the exact outside watcher starts before hello and is disposed once on authority revocation", async () => {
  const { hub, access, session, sessions } = await fixture()
  const { socket, sent } = socketFixture(session)
  const stop = jest.fn()
  let changed = () => {}
  socket.data.outside = {
    start: (notify) => {
      expect(sent).toHaveLength(0)
      changed = notify
      return stop
    },
  }
  const events = eventSockets(hub, access)
  events.open(socket)
  expect(JSON.parse(sent[0] ?? "{}")).toEqual({ type: "hello", version: VERSION })
  changed()
  expect(JSON.parse(sent[1] ?? "{}")).toEqual({ type: "live-changed" })
  await sessions.forget()
  expect(stop).toHaveBeenCalledTimes(1)
  changed()
  events.close(socket)
  expect(sent).toHaveLength(2)
  expect(stop).toHaveBeenCalledTimes(1)
})

test("an unavailable outside watch closes through the existing socket lifecycle, including synchronous start failure", async () => {
  const { hub, access, session } = await fixture()
  const events = eventSockets(hub, access)
  for (const synchronous of [true, false]) {
    const { socket, closed, sent } = socketFixture(session)
    const stop = jest.fn()
    let unavailable = () => {}
    socket.data.outside = {
      start: (_, failed) => {
        unavailable = failed
        if (synchronous) failed()
        return stop
      },
    }
    events.open(socket)
    if (!synchronous) unavailable()
    expect(closed).toEqual([1011])
    expect(stop).toHaveBeenCalledTimes(1)
    expect(hub.size).toBe(0)
    expect(sent).toHaveLength(synchronous ? 0 : 1)
    events.close(socket)
    expect(stop).toHaveBeenCalledTimes(1)
  }
})

test("a slow socket has a bounded queue and releases its event subscription", async () => {
  const { hub, access, session } = await fixture()
  const handler = eventSockets(hub, access)
  const { socket, sent, closed, buffered } = socketFixture(session)
  handler.open(socket)
  expect(JSON.parse(sent[0] ?? "{}")).toEqual({ type: "hello", version: VERSION })
  for (let n = 0; n < 1000; n++)
    hub.publish({ type: "task-changed", path: `${n}/${"x".repeat(1024)}` })
  expect(buffered()).toBeLessThanOrEqual(EVENT_SOCKET_BUFFER_BYTES)
  expect(closed).toEqual([1013])
  expect(hub.size).toBe(0)
  handler.close(socket)
  expect(hub.size).toBe(0)
})

test("an event socket cannot submit commands and closes without retaining a subscriber", async () => {
  const { hub, access, session } = await fixture()
  const handler = eventSockets(hub, access)
  const { socket, sent, closed } = socketFixture(session)
  handler.open(socket)
  expect(hub.size).toBe(1)
  handler.message(socket)
  expect(closed).toEqual([1008])
  expect(hub.size).toBe(0)
  hub.publish({ type: "task-changed" })
  expect(sent).toHaveLength(1)
})

test("forgetting a browser immediately closes its event socket before another private event", async () => {
  const { hub, access, session, handle, cookie } = await fixture()
  const handler = eventSockets(hub, access)
  const { socket, sent, closed } = socketFixture(session)
  handler.open(socket)
  try {
    const forgotten = await handle(
      new Request(`${origin}/api/sessions`, {
        method: "DELETE",
        headers: { host: "127.0.0.1:41998", origin, "x-qualitylayer-token": "fixture" },
      }),
    )
    expect(forgotten.status).toBe(200)
    hub.publish({ type: "task-changed", path: "private-after-forget" })
    expect(sent).toHaveLength(1)
    expect(closed).toEqual([1008])
    expect(hub.size).toBe(0)
    const again = await handle(
      new Request(`${origin}/stream`, {
        headers: { host: "127.0.0.1:41998", origin, cookie, upgrade: "websocket" },
      }),
    )
    expect(again.status).toBe(401)
  } finally {
    handler.close(socket)
    await handle.close()
  }
})

for (const path of ["/stream", "/api/setup/events"])
  test(`forgetting a browser closes its existing ${path} SSE reader`, async () => {
    const { hub, handle, cookie } = await fixture()
    const response = await handle(
      new Request(origin + path, { headers: { host: "127.0.0.1:41998", cookie } }),
    )
    const reader = response.body?.getReader()
    if (!reader) throw new Error("SSE body missing")
    try {
      await reader.read()
      await handle(
        new Request(`${origin}/api/sessions`, {
          method: "DELETE",
          headers: { host: "127.0.0.1:41998", "x-qualitylayer-token": "fixture" },
        }),
      )
      if (path === "/stream") hub.publish({ type: "task-changed", path: "private-after-forget" })
      const next = await Promise.race([reader.read(), Bun.sleep(100).then(() => ({ done: false }))])
      expect(next.done).toBe(true)
      expect(hub.size).toBe(0)
    } finally {
      await reader.cancel()
      await handle.close()
    }
  })

test("key-header SSE remains authorized after browsers are forgotten, even with their old cookie", async () => {
  const { hub, handle, cookie } = await fixture()
  const response = await handle(
    new Request(`${origin}/stream`, {
      headers: { host: "127.0.0.1:41998", "x-qualitylayer-token": "fixture", cookie },
    }),
  )
  const reader = response.body?.getReader()
  if (!reader) throw new Error("Key SSE body missing")
  try {
    await reader.read()
    await handle(
      new Request(`${origin}/api/sessions`, {
        method: "DELETE",
        headers: { host: "127.0.0.1:41998", "x-qualitylayer-token": "fixture" },
      }),
    )
    hub.publish({ type: "task-changed", path: "key-reader-still-authorized" })
    const next = await reader.read()
    expect(new TextDecoder().decode(next.value)).toContain("key-reader-still-authorized")
  } finally {
    await reader.cancel()
    await handle.close()
  }
})

test("quiet browser sockets expire at the fixed deadline across the timer maximum and release all timers", async () => {
  const { hub, access, session, clock, handle } = await fixture()
  const handler = eventSockets(hub, access)
  const { socket, closed } = socketFixture(session)
  const start = clock.now()
  const chunk = 2_147_483_647
  jest.useFakeTimers()
  try {
    handler.open(socket)
    clock.set(start + chunk)
    jest.advanceTimersByTime(chunk)
    expect(closed).toEqual([])
    clock.set(start + REMEMBER_SECONDS * 1000)
    jest.advanceTimersByTime(REMEMBER_SECONDS * 1000 - chunk)
    expect(closed).toEqual([1008])
    expect(hub.size).toBe(0)
    expect(jest.getTimerCount()).toBe(0)
  } finally {
    handler.close(socket)
    jest.useRealTimers()
    await handle.close()
  }
})

test("a quiet paired SSE expires and cancels its keepalive and authority timer", async () => {
  const { hub, handle, cookie, clock } = await fixture()
  clock.set(clock.now() + REMEMBER_SECONDS * 1000 - 1000)
  jest.useFakeTimers()
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  try {
    const response = await handle(
      new Request(`${origin}/stream`, { headers: { host: "127.0.0.1:41998", cookie } }),
    )
    reader = response.body?.getReader()
    await reader?.read()
    clock.set(clock.now() + 1000)
    jest.advanceTimersByTime(1000)
    expect(hub.size).toBe(0)
    const next = await Promise.race([reader?.read(), Promise.resolve({ done: false })])
    expect(next?.done).toBe(true)
    expect(jest.getTimerCount()).toBe(0)
  } finally {
    await reader?.cancel()
    jest.useRealTimers()
    await handle.close()
  }
})

test("revocation between upgrade admission and open sends no hello or private event", async () => {
  const { hub, access, session, sessions, handle } = await fixture()
  const handler = eventSockets(hub, access)
  const { socket, sent, closed } = socketFixture(session)
  await sessions.forget()
  handler.open(socket)
  expect(sent).toEqual([])
  expect(closed).toEqual([1008])
  expect(hub.size).toBe(0)
  handler.close(socket)
  await handle.close()
})

test("delivery rechecks expiry even before the scheduled deadline callback runs", async () => {
  const { hub, access, session, clock, handle } = await fixture()
  const handler = eventSockets(hub, access)
  const { socket, sent, closed } = socketFixture(session)
  try {
    handler.open(socket)
    clock.set(clock.now() + REMEMBER_SECONDS * 1000)
    hub.publish({ type: "task-changed", path: "past-deadline" })
    expect(sent).toHaveLength(1)
    expect(closed).toEqual([1008])
    expect(hub.size).toBe(0)
  } finally {
    handler.close(socket)
    await handle.close()
  }
})

for (const close of ["peer", "hub", "dropped-send"] as const)
  test(`${close} closure releases the event subscription and fixed-deadline timer once`, async () => {
    const { hub, access, session, sessions, handle } = await fixture()
    const handler = eventSockets(hub, access)
    const { socket, closed } = socketFixture(session)
    jest.useFakeTimers()
    try {
      handler.open(socket)
      expect(jest.getTimerCount()).toBe(1)
      if (close === "peer") handler.close(socket)
      else if (close === "hub") hub.close()
      else {
        socket.send = () => 0
        hub.publish({ type: "task-changed" })
      }
      const count = closed.length
      expect(hub.size).toBe(0)
      expect(jest.getTimerCount()).toBe(0)
      handler.close(socket)
      await sessions.forget()
      expect(closed).toHaveLength(count)
      expect(jest.getTimerCount()).toBe(0)
    } finally {
      handler.close(socket)
      jest.useRealTimers()
      await handle.close()
    }
  })

test("setup SSE authorized by the launch key survives browser revocation until normal handler shutdown", async () => {
  const { handle, cookie } = await fixture()
  const response = await handle(
    new Request(`${origin}/api/setup/events`, {
      headers: { host: "127.0.0.1:41998", "x-qualitylayer-token": "fixture", cookie },
    }),
  )
  const reader = response.body?.getReader()
  if (!reader) throw new Error("Setup SSE body missing")
  try {
    await reader.read()
    const pending = reader.read()
    await handle(
      new Request(`${origin}/api/sessions`, {
        method: "DELETE",
        headers: { host: "127.0.0.1:41998", "x-qualitylayer-token": "fixture" },
      }),
    )
    expect(await Promise.race([pending.then(() => true), Bun.sleep(20).then(() => false)])).toBe(
      false,
    )
    await handle.close()
    expect((await pending).done).toBe(true)
  } finally {
    await reader.cancel()
    await handle.close()
  }
})

test("a real Bun socket and legacy SSE stop delivery on the same revoked session", async () => {
  const { hub, handle, sessions, guard, access } = await fixture()
  const events = eventSockets(hub, access)
  const server = Bun.serve<EventSocketData>({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request, bun) => {
      const response = await handle(request)
      if (response.status === 426) {
        const authority = sessionAuthority(request, guard)
        if (authority && bun.upgrade(request, { data: { kind: "events", session: authority.id } }))
          return
      }
      return response
    },
    websocket: events,
  })
  const base = `http://127.0.0.1:${server.port}`
  let socket: WebSocket | undefined
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  try {
    const paired = await fetch(`${base}/api/session`, {
      method: "POST",
      headers: { origin: base, "x-qualitylayer-token": "fixture" },
    })
    const cookie = paired.headers.get("set-cookie")?.split(";")[0]
    if (!cookie) throw new Error("Actual Bun fixture did not pair")
    const messages: string[] = []
    // Bun accepts client headers; the project's DOM constructor type only declares browser protocols.
    const Socket = WebSocket as typeof WebSocket & {
      new (url: string, options: WebSocketOptions): WebSocket
    }
    const closed = new Promise<number>((resolve, reject) => {
      socket = new Socket(`${base.replace("http:", "ws:")}/stream`, {
        headers: { origin: base, cookie },
      })
      socket.onmessage = (event) => messages.push(String(event.data))
      socket.onerror = () => reject(new Error("Actual event socket failed"))
      socket.onclose = (event) => resolve(event.code)
    })
    const until = Date.now() + 20_000
    while (!messages.length && Date.now() < until) await Bun.sleep(5)
    expect(messages).toHaveLength(1)
    const sse = await fetch(`${base}/stream`, { headers: { cookie } })
    reader = sse.body?.getReader()
    await reader?.read()
    await sessions.forget()
    hub.publish({ type: "task-changed", path: "private-after-revocation" })
    expect(await Promise.race([closed, Bun.sleep(1000).then(() => -1)])).toBe(1008)
    expect(messages).toHaveLength(1)
    expect((await reader?.read())?.done).toBe(true)
    expect(hub.size).toBe(0)
    expect((await fetch(`${base}/stream`, { headers: { cookie } })).status).toBe(401)
  } finally {
    socket?.close()
    await reader?.cancel()
    hub.close()
    server.stop(true)
    await handle.close()
  }
}, 5000)
