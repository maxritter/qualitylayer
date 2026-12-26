// Who may approve and answer over the App's server: a browser or the Herdr panel that signed in, never
// a program that only read the server's key. Everything runs against a real listening server.

import { afterAll, beforeAll, beforeEach, expect, mock, test } from "bun:test"
import { readComments } from "../../src/core/gate/comments.ts"
import { open } from "../../src/core/gate/gate.ts"
import { readGate } from "../../src/core/gate/gate-types.ts"
import type { Task } from "../../src/core/task/store.ts"
import { SESSION_HEADER } from "../../src/server/guard.ts"
import { proofOf } from "../../src/server/machines/pass-headers.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Sessions, sessionCookieName } from "../../src/server/sessions.ts"
import { Hub } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"
import { cleanWorlds, planned, unwrap, type World, world } from "../helpers/stopWorld.ts"

const KEY = "approval-needs-person-key"
const PLAN = "01-plan.md"
let w: World
let sessions: Sessions
let server: ReturnType<typeof Bun.serve>
let task: Task
let id = ""
let lock: string | null = null

beforeAll(() => {
  mock.module("herdr", () => ({
    exec: async () => ({ code: 0 }),
    readTextFile: async () => lock,
  }))
})
beforeEach(async () => {
  server?.stop(true)
  w = await world()
  const made = await planned(w)
  id = made.id
  unwrap(await open(w.ctx, made.task, PLAN))
  task = await w.load(made.task.slug)
  sessions = new Sessions(w.ctx)
  const guard = { token: KEY, port: 0, sessions }
  sessions.bindServer(KEY)
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: createHandler(admitted(w.ctx), guard, new Hub()),
  })
  lock = JSON.stringify({ port: server.port, token: KEY })
})
afterAll(async () => {
  server.stop(true)
  await cleanWorlds()
})

const post = (path: string, headers: Record<string, string>, body: object = {}) =>
  fetch(`http://127.0.0.1:${server.port}/api/tasks/${encodeURIComponent(id)}/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  })
const byKey = { "x-qualitylayer-token": KEY }
const byBrowser = async (keyPaired: boolean) => ({
  cookie: `${sessionCookieName(KEY)}=${await sessions.start(keyPaired)}`,
})
const approval = async () => {
  const gate = await readGate(w.ctx, task)
  return { decision: "approved", gateId: gate?.id, revision: gate?.revision, pageDigest: null }
}
const decision = async () => (await readGate(w.ctx, task))?.decision

test("the App's key approves and answers nothing, and says who does", async () => {
  const refused = await post("gate", byKey, await approval())
  expect(refused.status).toBe(403)
  const { error } = (await refused.json()) as { error: { code: string; message: string } }
  expect(error.code).toBe("not_owner")
  expect(error.message).toStartWith("Only the person approves, answers and comments: in the App")
  for (const path of [
    "build-here",
    "factory-gate",
    "landing/approve-change",
    "question/answer",
    "interaction/turn/answer",
  ])
    expect([path, (await post(path, byKey, await approval())).status]).toEqual([path, 403])
  expect(await decision()).toBe("pending")
})

test("the key alone writes no comment in the person's name; a browser that signed in does", async () => {
  const said = { comments: [{ quote: "", remark: "Yes, send the version." }], doc: PLAN }
  const put = (headers: Record<string, string>) =>
    fetch(`http://127.0.0.1:${server.port}/api/tasks/${encodeURIComponent(id)}/comments`, {
      method: "PUT",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(said),
    })
  expect((await put(byKey)).status).toBe(403)
  for (const path of ["comments/build", "verify-feedback", "artifacts/plan.html/comments"])
    expect([path, (await post(path, byKey, { text: "Yes" })).status]).toEqual([path, 403])
  expect(await readComments(w.ctx, task)).toEqual([])
  expect((await put(await byBrowser(true))).status).toBe(200)
  expect(await readComments(w.ctx, task)).toMatchObject([{ remark: "Yes, send the version." }])
})

test("the key still reads the task and wakes its agent", async () => {
  const read = await fetch(`http://127.0.0.1:${server.port}/api/tasks`, { headers: byKey })
  expect(read.status).toBe(200)
  expect((await post("wake", byKey)).status).toBe(200)
})

test("the App and a browser it paired approve; one that may only watch does not, the key beside it", async () => {
  const watcher = { ...(await byBrowser(false)), ...byKey }
  expect((await post("gate", watcher, await approval())).status).toBe(403)
  expect((await post("gate", await byBrowser(true), await approval())).status).toBe(200)
  expect(await decision()).toBe("approved")
})

test("the Herdr panel signs in by itself, approves, and signs in again once its session ended", async () => {
  // @ts-expect-error the Herdr panel's plain ES module, without type declarations
  const panel = await import("../../src/workflow/mod/herdr/api.js")
  const [seen, list] = await Promise.all([panel.taskView(id), panel.list(null)])
  expect(seen).toMatchObject({ ok: true, data: { turn: "plan" } })
  expect(list).toMatchObject({ ok: true, data: { kind: "board" } })
  await sessions.forget()
  expect(await panel.decide(id, await approval())).toMatchObject({ ok: true })
  expect(await decision()).toBe("approved")
  lock = null
  expect(await panel.taskView(id)).toMatchObject({ ok: false, offline: true })
})

test("only the key gets the panel a session, and a machine takes it for a paired browser", async () => {
  const url = `http://127.0.0.1:${server.port}/api/herdr/session`
  expect((await fetch(url, { method: "POST" })).status).toBe(401)
  const cookie = await byBrowser(false)
  expect((await fetch(url, { method: "POST", headers: cookie })).status).toBe(403)
  const given = await fetch(url, { method: "POST", headers: byKey })
  const { session } = (await given.json()) as { session: string }
  const passed = new Request(url, { headers: { [SESSION_HEADER]: session } })
  expect(proofOf(passed, { token: KEY, port: 0, sessions })).toBe("paired")
})
