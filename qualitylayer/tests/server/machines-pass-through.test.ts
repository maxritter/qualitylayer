// A machine's page is served on a port of this computer's server. A browser sends every cookie it
// holds for 127.0.0.1 to every local port, so the listener must check the request as this computer's
// own pages are checked, drop what the browser sent and sign the request in as the machine expects.

import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { request as httpRequest } from "node:http"
import { createServer, type Socket } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { GuardConfig } from "../../src/server/guard.ts"
import {
  type LocalEnd,
  type MachineAccess,
  type PassThrough,
  startPassThrough,
} from "../../src/server/machines/pass-through.ts"
import { sessionCookieName } from "../../src/server/sessions.ts"

const LOCAL_TOKEN = "this-computers-key-this-computers-key"
const LOCAL_PORT = 41888
const localCookie = (id: string) => `${sessionCookieName(LOCAL_TOKEN)}=${id}`

/** This computer's guard with two browsers paired: one with the key's authority, one without. */
const guard = {
  port: LOCAL_PORT,
  token: LOCAL_TOKEN,
  sessions: {
    valid: (id: string) => id === "paired" || id === "plain",
    authority: (id: string) =>
      id === "paired"
        ? { keyPaired: true, expiresAt: Date.now() + 60_000 }
        : id === "plain"
          ? { keyPaired: false, expiresAt: Date.now() + 60_000 }
          : null,
  },
} as unknown as GuardConfig

type Seen = {
  path: string
  cookie: string | null
  host: string | null
  origin: string | null
  key: string | null
}
type StandIn = { end: LocalEnd; seen: Seen[]; access: MachineAccess; host: string; stop(): void }

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

/** A machine's server as the pass-through reaches it: on a socket file, or on a port where there are none. */
function standIn(name: string, onSocket: boolean): StandIn {
  const seen: Seen[] = []
  const dir = mkdtempSync(join(tmpdir(), "ql-machine-"))
  const socket = join(dir, "m.sock")
  const server = Bun.serve<undefined, never>({
    ...(onSocket ? { unix: socket } : { hostname: "127.0.0.1", port: 0 }),
    fetch(request, bun) {
      const url = new URL(request.url)
      seen.push({
        path: url.pathname,
        cookie: request.headers.get("cookie"),
        host: request.headers.get("host"),
        origin: request.headers.get("origin"),
        key: request.headers.get("x-qualitylayer-token"),
      })
      if (url.pathname === "/ws")
        return bun.upgrade(request) ? undefined : new Response("no upgrade", { status: 400 })
      if (url.pathname === "/stream") {
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("data: tick 1\n\n"))
          },
        })
        return new Response(body, { headers: { "content-type": "text/event-stream" } })
      }
      if (url.pathname === "/")
        return new Response("<!doctype html><title>machine</title>", {
          headers: {
            "content-type": "text/html; charset=utf-8",
            // As the App's own page answers: framed by nobody, until the pass-through names this computer.
            "content-security-policy":
              "default-src 'self'; frame-src blob: data:; frame-ancestors 'none'",
            "x-content-type-options": "nosniff",
            "set-cookie": `ql_key_${name}=leaked; Path=/; HttpOnly`,
          },
        })
      return Response.json({ machine: name, path: url.pathname })
    },
    websocket: {
      message(ws, message) {
        ws.send(`${name}:${message}`)
      },
    },
  })
  const stop = () => {
    server.stop(true)
    rmSync(dir, { recursive: true, force: true })
  }
  cleanups.push(stop)
  return {
    end: onSocket ? { socket } : { host: "127.0.0.1", port: server.port as number },
    seen,
    host: "127.0.0.1:41888",
    access: {
      key: `${name}-key-${name}-key`,
      cookie: { keyPaired: `ql_key_${name}=own-paired`, plain: `ql_key_${name}=own-plain` },
    },
    stop,
  }
}

async function listen(machine: StandIn): Promise<PassThrough> {
  const through = await startPassThrough({
    port: 0,
    guard,
    end: machine.end,
    machineHost: machine.host,
    access: () => machine.access,
  })
  cleanups.push(() => through.close())
  return through
}

type Answer = {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: string
}

/** One request with exactly these headers: `fetch` would not let a test choose Host. */
function ask(
  port: number,
  path: string,
  headers: Record<string, string>,
  method = "GET",
): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const sent = httpRequest({ host: "127.0.0.1", port, path, method, headers }, (answer) => {
      let body = ""
      answer.setEncoding("utf8")
      answer.on("data", (chunk: string) => {
        body += chunk
        // An event stream never ends: its first event is the answer.
        if (String(answer.headers["content-type"]).startsWith("text/event-stream")) {
          resolve({ status: answer.statusCode ?? 0, headers: answer.headers, body })
          sent.destroy()
        }
      })
      answer.on("end", () =>
        resolve({ status: answer.statusCode ?? 0, headers: answer.headers, body }),
      )
    })
    sent.on("error", reject)
    sent.end()
  })
}

const sockets = process.platform !== "win32"
/** What a browser that is signed in everywhere sends to any port of 127.0.0.1. */
const everyCookie = (session: string) =>
  `${localCookie(session)}; ql_key_gpu=own-paired; ql_key_vm=own-paired; ql_key_other=someone-elses`
const own = (port: number, session = "paired") => ({
  host: `127.0.0.1:${port}`,
  cookie: everyCookie(session),
})

describe("a machine's pass-through", () => {
  test("each machine receives its own session and none the browser sent", async () => {
    const gpu = standIn("gpu", sockets)
    const vm = standIn("vm", false)
    const toGpu = await listen(gpu)
    const toVm = await listen(vm)

    const fromGpu = await ask(toGpu.port, "/api/tasks", own(toGpu.port))
    const fromVm = await ask(toVm.port, "/api/tasks", own(toVm.port))

    expect(JSON.parse(fromGpu.body)).toEqual({ machine: "gpu", path: "/api/tasks" })
    expect(JSON.parse(fromVm.body)).toEqual({ machine: "vm", path: "/api/tasks" })
    expect(gpu.seen.map((s) => s.cookie)).toEqual(["ql_key_gpu=own-paired"])
    expect(vm.seen.map((s) => s.cookie)).toEqual(["ql_key_vm=own-paired"])
    expect(gpu.seen[0]?.host).toBe("127.0.0.1:41888")
    expect(gpu.seen[0]?.key).toBeNull()
  })

  test("the event stream and a WebSocket carry the machine's session too", async () => {
    const gpu = standIn("gpu", sockets)
    const through = await listen(gpu)

    const stream = await ask(through.port, "/stream", own(through.port))
    expect(stream.body).toContain("data: tick 1")

    const echoed = await new Promise<string>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${through.port}/ws`, {
        headers: { cookie: everyCookie("paired"), origin: `http://127.0.0.1:${through.port}` },
      } as never)
      const timer = setTimeout(() => reject(new Error("the WebSocket timed out")), 4000)
      ws.onopen = () => ws.send("hello")
      ws.onmessage = (event) => {
        clearTimeout(timer)
        ws.close()
        resolve(String(event.data))
      }
      ws.onerror = () => {
        clearTimeout(timer)
        reject(new Error("the WebSocket failed"))
      }
    })

    expect(echoed).toBe("gpu:hello")
    expect(gpu.seen.map((s) => [s.path, s.cookie])).toEqual([
      ["/stream", "ql_key_gpu=own-paired"],
      ["/ws", "ql_key_gpu=own-paired"],
    ])
    // The machine's terminal guard wants its own address as the Origin.
    expect(gpu.seen[1]?.origin).toBe("http://127.0.0.1:41888")
  })

  test("a browser without the key's authority gets the machine's plain session", async () => {
    const gpu = standIn("gpu", sockets)
    const through = await listen(gpu)

    await ask(through.port, "/api/config", own(through.port, "plain"))

    expect(gpu.seen[0]?.cookie).toBe("ql_key_gpu=own-plain")
  })

  test("this computer's key becomes the machine's key, never a cookie", async () => {
    const gpu = standIn("gpu", sockets)
    const through = await listen(gpu)

    const answer = await ask(through.port, "/api/tasks", {
      host: `127.0.0.1:${through.port}`,
      "x-qualitylayer-token": LOCAL_TOKEN,
    })

    expect(answer.status).toBe(200)
    expect(gpu.seen[0]).toMatchObject({ key: "gpu-key-gpu-key", cookie: null })
  })

  test("what this computer's own pages refuse never reaches the machine", async () => {
    const gpu = standIn("gpu", sockets)
    const through = await listen(gpu)
    const host = `127.0.0.1:${through.port}`

    const noSession = await ask(through.port, "/api/tasks", {
      host,
      cookie: "ql_key_gpu=own-paired",
    })
    const wrongKey = await ask(through.port, "/api/tasks", {
      host,
      "x-qualitylayer-token": "gpu-key-gpu-key",
    })
    const foreignOrigin = await ask(through.port, "/api/tasks", {
      ...own(through.port),
      origin: `http://127.0.0.1:${LOCAL_PORT}`,
    })
    const foreignHost = await ask(through.port, "/api/tasks", {
      ...own(through.port),
      host: "evil.example:41940",
    })
    const crossSite = await ask(through.port, "/api/tasks", {
      ...own(through.port),
      "sec-fetch-site": "cross-site",
    })

    expect(
      [noSession, wrongKey, foreignOrigin, foreignHost, crossSite].map((a) => a.status),
    ).toEqual([401, 401, 403, 403, 403])
    expect(gpu.seen).toEqual([])
  })

  test("what would open a program or a dialog on the machine is refused for every session and never reaches it", async () => {
    const gpu = standIn("gpu", sockets)
    const through = await listen(gpu)
    const host = `127.0.0.1:${through.port}`
    const own = (session: string) => ({
      host,
      origin: `http://${host}`,
      cookie: everyCookie(session),
    })
    const routes = [
      "/api/tasks/p~billing/open",
      "/api/projects/billing/reveal",
      "/api/projects/folders/pick",
      "/api/disk-use/reveal",
      "/api/tasks/p~billing/artifacts/plan.html/open",
      "/api/projects/billing/artifacts/app-model%2Findex.html/open",
      // The same routes written another way: the server routes on the normalised path.
      "/api/tasks/p~billing/open/",
      "//api//tasks/p~billing/open",
      "/api/tasks/p~billing/../p~billing/open",
      "/api/%74asks/p~billing/open",
      "/api/tasks/%E0%A4%A/open",
    ]

    for (const route of routes)
      for (const session of ["paired", "plain"])
        expect((await ask(through.port, route, own(session), "POST")).status).toBe(403)
    const withKey = await ask(
      through.port,
      "/api/projects/folders/pick",
      { host, origin: `http://${host}`, "x-qualitylayer-token": LOCAL_TOKEN },
      "POST",
    )
    expect(withKey.status).toBe(403)
    expect(gpu.seen).toEqual([])

    // The typed way to choose a folder, and everything else a page asks, still goes through.
    const through2 = await Promise.all(
      [
        ["/api/projects/folders", "POST"],
        ["/api/projects/folders?path=%2Fsrv", "GET"],
        ["/api/disk-use", "GET"],
        ["/api/tasks/p~billing/title", "PUT"],
        ["/api/tasks/p~billing/openings", "GET"],
      ].map(([path, method]) => ask(through.port, path as string, own("paired"), method)),
    )
    expect(through2.map((a) => a.status)).toEqual([200, 200, 200, 200, 200])
    expect(gpu.seen).toHaveLength(5)
  })

  test("a route the machine's server reads by its prefix is refused with any tail after it", async () => {
    // serve.ts routes `/api/tasks/<id>/open` on its fourth segment alone and an artifact's `open` on
    // the sixth, whatever follows; a length-exact refusal let `…/open/x` start a program there.
    const gpu = standIn("gpu", sockets)
    const through = await listen(gpu)
    const host = `127.0.0.1:${through.port}`
    const own = { host, origin: `http://${host}`, cookie: everyCookie("paired") }
    const routes = [
      "/api/tasks/p~billing/open/x",
      "/api/tasks/p~billing/open/x/y",
      "/api/tasks/p~billing/open//",
      "//api//tasks//p~billing//open//x",
      "/api/%74asks/p~billing/%6Fpen/x",
      "/api/tasks/p~billing/artifacts/plan.html/open/x",
      "/api/tasks/p~billing/artifacts/plan.html/open/x/y",
      "/api/tasks/p~billing/artifacts/plan.html/%6Fpen/x",
      "/api/projects/billing/artifacts/app-model%2Findex.html/open/x",
      "//api/projects/billing//artifacts//plan.html//open//x",
      "/api/tasks/p~billing/artifacts/plan.html/open?section=x",
      "/api/tasks/p~billing/x/../open/x",
    ]
    for (const route of routes)
      for (const method of ["POST", "PUT", "GET"])
        expect([route, method, (await ask(through.port, route, own, method)).status]).toEqual([
          route,
          method,
          403,
        ])
    expect(gpu.seen).toEqual([])

    // A neighbour that is no host action still passes: an artifact's other actions, a task whose id
    // is `open`, and the routes just short of the ones above.
    const neighbours = [
      ["/api/tasks/p~billing/artifacts/plan.html", "GET"],
      ["/api/tasks/p~billing/artifacts/plan.html/comments", "POST"],
      ["/api/tasks/p~billing/artifacts/plan.html/opened", "GET"],
      ["/api/tasks/open/title", "PUT"],
      ["/api/tasks/p~billing/doc/open", "GET"],
      ["/api/projects/billing/artifacts/plan.html/thumb", "GET"],
    ] as const
    const passed = await Promise.all(
      neighbours.map(([path, method]) => ask(through.port, path, own, method)),
    )
    expect(passed.map((a) => a.status)).toEqual([200, 200, 200, 200, 200, 200])
    expect(gpu.seen).toHaveLength(neighbours.length)
  })

  test("a WebSocket needs this computer's session and its own Origin", async () => {
    const gpu = standIn("gpu", sockets)
    const through = await listen(gpu)
    const refused = (headers: Record<string, string>) =>
      new Promise<boolean>((resolve) => {
        const ws = new WebSocket(`ws://127.0.0.1:${through.port}/ws`, { headers } as never)
        ws.onopen = () => {
          ws.close()
          resolve(false)
        }
        ws.onerror = () => resolve(true)
        ws.onclose = () => resolve(true)
      })

    expect(await refused({ origin: `http://127.0.0.1:${through.port}` })).toBe(true)
    expect(
      await refused({ cookie: everyCookie("paired"), origin: `http://127.0.0.1:${LOCAL_PORT}` }),
    ).toBe(true)
    expect(
      await refused({
        "x-qualitylayer-token": LOCAL_TOKEN,
        origin: `http://127.0.0.1:${through.port}`,
      }),
    ).toBe(true)
    expect(gpu.seen).toEqual([])
  })

  test("a page passed back may be framed by this computer's page only and sets no cookie", async () => {
    const gpu = standIn("gpu", sockets)
    const through = await listen(gpu)

    const page = await ask(through.port, "/?in=machine", {
      host: `127.0.0.1:${through.port}`,
      "sec-fetch-site": "same-site",
      "sec-fetch-mode": "navigate",
    })

    expect(page.status).toBe(200)
    expect(page.body).toContain("<title>machine</title>")
    expect(page.headers["content-security-policy"]).toBe(
      `default-src 'self'; frame-src blob: data:; frame-ancestors http://127.0.0.1:${LOCAL_PORT} http://localhost:${LOCAL_PORT}`,
    )
    expect(page.headers["x-content-type-options"]).toBe("nosniff")
    expect(page.headers["set-cookie"]).toBeUndefined()
  })

  test("a machine's page cannot leave a service worker on its port", async () => {
    const gpu = standIn("gpu", sockets)
    const through = await listen(gpu)

    const worker = await ask(through.port, "/worker.js", {
      ...own(through.port),
      "service-worker": "script",
      "sec-fetch-dest": "serviceworker",
    })
    const script = await ask(through.port, "/worker.js", own(through.port))

    expect([worker.status, script.status]).toEqual([403, 200])
    expect(gpu.seen).toHaveLength(1)
  })

  test("a machine that is gone answers 502 and the listener stays", async () => {
    const gpu = standIn("gpu", sockets)
    const through = await listen(gpu)
    gpu.stop()

    const gone = await ask(through.port, "/api/tasks", own(through.port))
    const again = await ask(through.port, "/api/tasks", own(through.port))

    expect([gone.status, again.status]).toEqual([502, 502])
  })

  test("a machine that did not answer is reported; a request the browser gave up is not", async () => {
    // A machine that takes the connection and never answers, so a request can be given up midway.
    const held: Socket[] = []
    const silent = createServer((socket) => held.push(socket))
    await new Promise<void>((done) => silent.listen(0, "127.0.0.1", done))
    cleanups.push(() => {
      for (const socket of held) socket.destroy()
      silent.close()
    })
    const gpu = standIn("gpu", false)
    let reported = 0
    const through = await startPassThrough({
      port: 0,
      guard,
      end: { host: "127.0.0.1", port: (silent.address() as { port: number }).port },
      machineHost: gpu.host,
      access: () => gpu.access,
      unreachable: () => {
        reported++
      },
    })
    cleanups.push(() => through.close())

    await new Promise<void>((done) => {
      const sent = httpRequest({
        host: "127.0.0.1",
        port: through.port,
        path: "/api/tasks",
        headers: own(through.port),
      })
      sent.on("error", () => done())
      sent.end()
      setTimeout(() => sent.destroy(), 100)
    })
    await Bun.sleep(100)
    expect(reported).toBe(0)

    // The machine goes away while a request waits: that one is the machine's doing.
    const waiting = ask(through.port, "/api/tasks", own(through.port))
    await Bun.sleep(100)
    for (const socket of held) socket.destroy()
    expect((await waiting).status).toBe(502)
    // Wait for the async `/api/config` health probe against the silent upstream to time out.
    for (let i = 0; i < 60 && reported < 1; i++) await Bun.sleep(50)
    expect(reported).toBe(1)
  })

  test("a machine cut off in the middle of an answer ends the browser's request and is reported", async () => {
    // A machine that promises 100000 bytes, sends 1000 and goes away. A request left open like that
    // keeps a framed page from ever finishing its load.
    const cut = createServer((socket) => {
      socket.once("data", () => {
        socket.write(
          `HTTP/1.1 200 OK\r\ncontent-type: text/plain\r\ncontent-length: 100000\r\n\r\n${"x".repeat(1000)}`,
          () => socket.destroy(),
        )
      })
    })
    await new Promise<void>((done) => cut.listen(0, "127.0.0.1", done))
    cleanups.push(() => cut.close())
    const gpu = standIn("gpu", false)
    let reported = 0
    const through = await startPassThrough({
      port: 0,
      guard,
      end: { host: "127.0.0.1", port: (cut.address() as { port: number }).port },
      machineHost: gpu.host,
      access: () => gpu.access,
      unreachable: () => {
        reported++
      },
    })
    cleanups.push(() => through.close())

    const outcome = await new Promise<string>((resolve) => {
      const sent = httpRequest(
        { host: "127.0.0.1", port: through.port, path: "/api/tasks", headers: own(through.port) },
        (answer) => {
          answer.on("data", () => {})
          answer.on("end", () => resolve(answer.complete ? "whole" : "cut"))
          answer.on("error", () => resolve("cut"))
          answer.on("close", () => resolve(answer.complete ? "whole" : "cut"))
        },
      )
      sent.on("error", () => resolve("cut"))
      sent.end()
      setTimeout(() => resolve("hang"), 3000)
    })

    expect(outcome).toBe("cut")
    for (let i = 0; i < 40 && reported < 1; i++) await Bun.sleep(25)
    expect(reported).toBe(1)
  })

  test("closing the listener ends an open stream", async () => {
    const gpu = standIn("gpu", sockets)
    const through = await listen(gpu)
    const ended = new Promise<void>((resolve) => {
      const sent = httpRequest(
        { host: "127.0.0.1", port: through.port, path: "/stream", headers: own(through.port) },
        (answer) => {
          answer.on("data", () => through.close())
          answer.on("close", () => resolve())
        },
      )
      sent.on("error", () => resolve())
      sent.end()
    })

    await ended
    await expect(ask(through.port, "/api/tasks", own(through.port))).rejects.toBeDefined()
  })
})
