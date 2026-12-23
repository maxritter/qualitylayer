// A browser that may only watch: it reads every page and changes nothing, on whatever route. The walk
// takes its paths from the server's and the App's own source, so a new route is covered unasked.

import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { realCtx } from "../../src/ctx.ts"
import { createHandler } from "../../src/server/serve.ts"
import { TASK_POST_HANDLERS } from "../../src/server/serve-task-posts.ts"
import { Sessions, sessionCookieName } from "../../src/server/sessions.ts"
import { Hub } from "../../src/server/watch.ts"
import { needsMoreThanWatching } from "../../src/server/watch-gate.ts"
import { admitted } from "../helpers/admission.ts"

const TOKEN = "watch-gate-key"
const PORT = 41996
const BASE = `http://127.0.0.1:${PORT}`
const CHANGING = ["POST", "PUT", "PATCH", "DELETE"]

let root: string
let sessions: Sessions
let handler: ReturnType<typeof createHandler>

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ql-watch-gate-"))
  const ctx = realCtx({
    cwd: root,
    env: {
      HOME: root,
      USERPROFILE: root,
      QUALITYLAYER_HOME: join(root, "ql"),
      QUALITYLAYER_NO_BROWSER: "1",
      PATH: process.env.PATH,
    },
  })
  sessions = new Sessions(ctx)
  handler = createHandler(admitted(ctx), { port: PORT, token: TOKEN, sessions }, new Hub())
})
afterEach(async () => {
  await handler.close()
  rmSync(root, { recursive: true, force: true })
})

const call = (method: string, path: string, headers: Record<string, string>) =>
  handler(
    new Request(`${BASE}${path}`, {
      method,
      headers: { host: `127.0.0.1:${PORT}`, origin: BASE, ...headers },
      ...(method === "GET" ? {} : { body: "{}" }),
    }),
  )

const cookieOf = async (keyPaired: boolean) => ({
  cookie: `${sessionCookieName(TOKEN)}=${await sessions.start(keyPaired)}`,
})

/** Every `/api/` path written in the server and in the App, each `${…}` as one plain segment. */
function writtenPaths(): string[] {
  const src = join(import.meta.dir, "../../src")
  const paths = new Set(Object.keys(TASK_POST_HANDLERS).map((part) => `/api/tasks/x/${part}`))
  for (const file of new Bun.Glob("{server,ui}/**/*.{ts,tsx}").scanSync(src)) {
    if (/^(?:server\/ui|ui\/demo)[\\/]/.test(file.replaceAll("\\", "/"))) continue
    const code = readFileSync(join(src, file), "utf8")
    for (const [, path] of code.matchAll(
      /[`"'](?:[A-Z]+[ :])?(\/api\/(?:\$\{[^`]*?\}|[\w/.:-])+)/g,
    ))
      if (path) paths.add(path.replaceAll(/\$\{[^`]*?\}/g, "x"))
  }
  return [...paths].sort()
}

test("a watching browser changes nothing on any route the server or the App names", async () => {
  const watcher = await cookieOf(false)
  const paths = writtenPaths()
  expect(paths.length).toBeGreaterThan(150)
  const reached: string[] = []
  for (const path of [...paths, "/api/a-route-nobody-has-written-yet"])
    for (const method of CHANGING) {
      if (!needsMoreThanWatching(method, path)) continue
      const answer = await call(method, path, watcher)
      if (answer.status !== 403 || !(await answer.text()).includes("may only watch"))
        reached.push(`${method} ${path} ${answer.status}`)
    }
  expect(reached).toEqual([])
})

test("what stays open to it is this list", () => {
  expect(writtenPaths().filter((path) => !needsMoreThanWatching("POST", path))).toEqual([
    "/api/agent-runs",
    "/api/agent-runs/x/approvals/x",
    "/api/agent-runs/x/attach",
    "/api/agent-runs/x/canvas-request",
    "/api/agent-runs/x/changes",
    "/api/agent-runs/x/control",
    "/api/agent-runs/x/conversation",
    "/api/agent-runs/x/conversation/catalog",
    "/api/agent-runs/x/conversation/closed",
    "/api/agent-runs/x/message-files",
    "/api/agent-runs/x/picker",
    "/api/components/preview",
    "/api/components/validate",
    "/api/export",
    "/api/factories/automations/test",
    "/api/factories/validate",
    "/api/issue/details",
    "/api/pair",
    "/api/session",
    "/api/tasks/x/picker",
  ])
})

test("it reads, and the App's own browser and this computer's key go on changing things", async () => {
  const [watcher, person] = [await cookieOf(false), await cookieOf(true)]
  for (const path of ["/api/config", "/api/projects", "/api/tasks", "/api/subagents"])
    expect((await call("GET", path, watcher)).status).toBe(200)
  for (const headers of [person, { "x-qualitylayer-token": TOKEN }]) {
    expect((await call("POST", "/api/tasks/missing/push", headers)).status).toBe(404)
    expect((await call("PUT", "/api/subagents", headers)).status).toBe(400)
  }
  expect((await call("DELETE", "/api/sessions", watcher)).status).toBe(403)
  expect((await call("DELETE", "/api/sessions", person)).status).toBe(200)
})

test("a body past the limit of its kind is refused before a route reads it", async () => {
  const key = { "x-qualitylayer-token": TOKEN }
  const send = (path: string, bytes: number, headers: Record<string, string> = {}) =>
    handler(
      new Request(`${BASE}${path}`, {
        method: "POST",
        headers: { host: `127.0.0.1:${PORT}`, origin: BASE, ...key, ...headers },
        // A stream names no length, so only what arrives can be counted.
        body: new ReadableStream({
          start(controller) {
            for (let left = bytes; left > 0; left -= 1024 * 1024)
              controller.enqueue(new Uint8Array(Math.min(left, 1024 * 1024)).fill(32))
            controller.close()
          },
        }),
      }),
    )
  const MB = 1024 * 1024
  expect((await send("/api/tasks/missing/gate", 9 * MB)).status).toBe(413)
  expect((await send("/api/agent-runs", 9 * MB)).status).toBe(413)
  expect((await send("/api/tasks/missing/push", 2 * MB)).status).toBe(404)
  const form = { "content-type": "multipart/form-data; boundary=x" }
  expect((await send("/api/tasks/missing/question/answer", 20 * MB, form)).status).toBe(400)
  expect((await send("/api/tasks/missing/question/answer", 62 * MB, form)).status).toBe(413)
})
