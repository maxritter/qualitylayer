// Reaching a QualityLayer server through a forward that renumbers the port, the way VS Code's port
// forwarding and `ssh -L` do: the server listens on one port, the person's browser asks another.
// The proofs for WSL2 and for containers share this: the browser pairs once through the link the
// CLI printed, keeps the cookie, and reads the task list, with no key in any address.

import { connect, createServer } from "node:net"
import type { Readable, Writable } from "node:stream"

/** The far end of a forwarded connection: what the client's bytes go to, and what answers. */
export type Upstream = { input: Writable; output: Readable; close: () => void }

/**
 * Listen on `listenPort` of this machine and hand every connection to `open`'s upstream: a socket
 * to the server's own port, or a command that runs inside a container.
 */
export async function startForward(
  listenPort: number,
  open: () => Upstream,
): Promise<{ port: number; stop: () => void }> {
  const server = createServer((client) => {
    const upstream = open()
    client.pipe(upstream.input)
    upstream.output.pipe(client)
    const end = () => {
      client.destroy()
      upstream.close()
    }
    client.on("error", end)
    client.on("close", end)
    upstream.output.on("error", end)
    upstream.output.on("close", () => client.end())
  })
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(listenPort, "127.0.0.1", () => {
      server.off("error", reject)
      resolve()
    })
  })
  const address = server.address()
  if (!address || typeof address === "string") {
    server.close()
    throw new Error("The proof forward has no loopback port")
  }
  return { port: address.port, stop: () => server.close() }
}

export type Reply = { status: number; headers: Map<string, string[]>; body: string }

function taskListSummary(reply: Reply): string {
  let body: { tasks?: { title?: unknown }[]; error?: { code?: unknown } } | null = null
  try {
    body = JSON.parse(reply.body)
  } catch {
    // Non-JSON responses report only their status, never their raw contents.
  }
  return JSON.stringify({
    status: reply.status,
    taskTitles: Array.isArray(body?.tasks)
      ? body.tasks
          .flatMap((task) =>
            typeof task?.title === "string"
              ? [task.title.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "[url]").slice(0, 200)]
              : [],
          )
          .slice(0, 20)
      : [],
    errorCode:
      typeof body?.error?.code === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(body.error.code)
        ? body.error.code
        : null,
  })
}

/** One HTTP/1.1 request over a plain socket, so the Host header is the test's to choose. */
export function rawHttp(
  port: number,
  path: string,
  headers: Record<string, string> = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: "127.0.0.1", port })
    const chunks: Buffer[] = []
    const lines = [`GET ${path} HTTP/1.1`, `Host: localhost:${port}`, "Connection: close"]
    const custom = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]))
    // A header the caller names replaces the default one of that name (the Host, usually).
    const sent = lines.filter((line) => !((line.split(":")[0] ?? "").toLowerCase() in custom))
    for (const [name, value] of Object.entries(custom)) sent.push(`${name}: ${value}`)
    socket.on("connect", () => socket.write(`${sent.join("\r\n")}\r\n\r\n`))
    socket.on("data", (chunk) => chunks.push(Buffer.from(chunk)))
    socket.on("error", reject)
    socket.on("close", () => {
      clearTimeout(timer)
      const text = Buffer.concat(chunks).toString("utf8")
      const split = text.indexOf("\r\n\r\n")
      const head = (split === -1 ? text : text.slice(0, split)).split("\r\n")
      const status = Number(head[0]?.split(" ")[1])
      const parsed = new Map<string, string[]>()
      for (const line of head.slice(1)) {
        const colon = line.indexOf(":")
        const name = line.slice(0, colon).toLowerCase()
        parsed.set(name, [...(parsed.get(name) ?? []), line.slice(colon + 1).trim()])
      }
      resolve({ status, headers: parsed, body: split === -1 ? "" : text.slice(split + 4) })
    })
    const timer = setTimeout(
      () => socket.destroy(new Error(`no answer from ${path} within 20 s`)),
      20_000,
    )
  })
}

/**
 * Pair a browser through `pairingUrl` (what `qualitylayer app --no-open` printed, on the server's
 * own port) at `forwardedPort`, then read the task list with the cookie. Throws on the first thing
 * that is not as the artifact says; returns what it saw, for the evidence file.
 */
export async function reachThroughForward(options: {
  forwardedPort: number
  pairingUrl: string
  /** A word the task list must contain: the fixture task's title. */
  task: string
}): Promise<string[]> {
  const { forwardedPort: port } = options
  const seen: string[] = []
  const expect = (ok: boolean, what: string) => {
    if (!ok) throw new Error(`${what}\n${seen.join("\n")}`)
    seen.push(what)
  }

  const none = await rawHttp(port, "/api/tasks")
  expect(none.status === 401, `no cookie: /api/tasks answers ${none.status}, wanted 401`)

  const code = new URL(options.pairingUrl).pathname
  const paired = await rawHttp(port, code)
  const cookie = paired.headers.get("set-cookie")?.[0] ?? ""
  expect(paired.status >= 300 && paired.status < 400, `pairing answers ${paired.status}`)
  expect(
    /^ql_key_[0-9a-f]+=[^;]+/.test(cookie) &&
      /HttpOnly/i.test(cookie) &&
      /SameSite=Strict/i.test(cookie),
    "pairing sets an HttpOnly, SameSite=Strict ql_key_<server> cookie",
  )
  const again = await rawHttp(port, code)
  expect(again.status === 302, `the pairing link remains usable: ${again.status}, wanted 302`)

  const repeatedCookie = (again.headers.get("set-cookie")?.[0] ?? "").split(";")[0] ?? ""
  const repeatedTasks = await rawHttp(port, "/api/tasks", { cookie: repeatedCookie })
  expect(
    repeatedTasks.status === 200 && repeatedTasks.body.includes(options.task),
    `reopening the pairing link authenticates the task list: ${taskListSummary(repeatedTasks)}`,
  )

  const held = cookie.split(";")[0] as string
  const tasks = await rawHttp(port, "/api/tasks", { cookie: held })
  expect(
    tasks.status === 200,
    `with the cookie /api/tasks answers ${tasks.status}, wanted 200: ${taskListSummary(tasks)}`,
  )
  expect(
    tasks.body.includes(options.task),
    `the task list names "${options.task}": ${taskListSummary(tasks)}`,
  )

  // A page on another host name reaching the same forward is the DNS rebinding case: refused.
  const rebound = await rawHttp(port, "/api/tasks", { cookie: held, host: `evil.example:${port}` })
  expect(rebound.status === 403, `Host evil.example answers ${rebound.status}, wanted 403`)
  return seen
}
