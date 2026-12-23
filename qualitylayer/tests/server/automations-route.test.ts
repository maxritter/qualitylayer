// The sender in the local server: it sends what waits when it starts, hears a command's flush call,
// holds one timer for the next retry and none for an empty queue, and keeps the server up exactly
// while a delivery waits for a retry.

import { afterEach, describe, expect, spyOn, test } from "bun:test"
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { automationsCmd } from "../../src/cli/commands/automations.ts"
import { PUBLIC_EVENTS } from "../../src/core/automations/events.ts"
import {
  appendDelivery,
  logFile,
  readDeliveries,
  trimDeliveries,
} from "../../src/core/automations/log.ts"
import type { EventPayload } from "../../src/core/automations/payload.ts"
import {
  dropQueued,
  onQueued,
  type Queued,
  queueDir,
  readQueue,
  wakeServerToSend,
  writeQueued,
} from "../../src/core/automations/queue.ts"
import {
  automationsWaiting,
  sendDue,
  sendTest,
  startAutomationSender,
} from "../../src/core/automations/sender.ts"
import {
  type Automation,
  addAutomation,
  readAutomations,
} from "../../src/core/automations/store.ts"
import { registerProject } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import {
  type AutomationsReply,
  type AutomationView,
  automationsRoute,
  type DeliveryView,
  startAutomations,
} from "../../src/server/automations.ts"
import { type Lock, lockPath, readLock } from "../../src/server/lock.ts"
import { serve } from "../../src/server/serve.ts"
import { admitted } from "../helpers/admission.ts"
import { memCtx } from "../helpers/memCtx.ts"

const MINUTE = 60_000

type Seen = { event: string | null; id: string | null }

/** A receiver on a port of its own. */
function listen(answer: () => number = () => 200) {
  const seen: Seen[] = []
  const server = Bun.serve({
    port: 0,
    fetch: (request) => {
      seen.push({
        event: request.headers.get("qualitylayer-event"),
        id: request.headers.get("qualitylayer-delivery"),
      })
      return new Response("", { status: answer() })
    },
  })
  servers.push(server)
  return { seen, url: `http://127.0.0.1:${server.port}/hook` }
}

const servers: ReturnType<typeof Bun.serve>[] = []
const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop(true)
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const until = async (done: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 500 && !(await done()); i++) await Bun.sleep(10)
  expect(await done()).toBe(true)
}

/** An event as the writers queue it, made by hand: these tests are about sending, not about mapping. */
function queuedFor(automation: Automation, n: number, at: number): Queued {
  const payload: EventPayload = {
    id: `evt_${String(n).padStart(16, "0")}`,
    event: "task.step_changed",
    at: new Date(at).toISOString(),
    version: 1,
    project: { id: "proj", name: "proj" },
    // A task of its own each, so no delivery waits behind another.
    task: {
      id: `proj~task-${n}`,
      slug: `task-${n}`,
      title: "Task",
      type: "feature",
      step: "plan",
      link: "",
    },
    data: { from: "plan", to: "implement" },
  }
  return {
    id: `${String(at + n).padStart(14, "0")}-000-aaaaaa`,
    automation: automation.id,
    payload,
    tries: 0,
    next: at,
  }
}

/** Timers a test can read and fire; the sender gets these in place of the real ones. */
function fakeTimers() {
  const live = new Map<number, { run: () => void; ms: number }>()
  let count = 0
  return {
    live,
    timers: {
      set: (run: () => void, ms: number) => {
        const handle = ++count
        // A timer that has fired is gone.
        live.set(handle, {
          run: () => {
            live.delete(handle)
            run()
          },
          ms,
        })
        return handle
      },
      clear: (handle: unknown) => {
        live.delete(handle as number)
      },
    },
  }
}

async function memWorld(answer: () => number = () => 503) {
  const hook = listen(answer)
  const mem = memCtx({ http: (target, init) => fetch(target, init) })
  const added = await addAutomation(mem.ctx, { kind: "url", target: hook.url })
  if (!added.ok) throw new Error(added.error.message)
  return { mem, hook, automation: added.data }
}

describe("the sender's timer", () => {
  test("an empty queue holds no timer, and a delivery that goes through leaves none", async () => {
    const { mem, hook, automation } = await memWorld(() => 200)
    const fake = fakeTimers()
    const stop = startAutomationSender(mem.ctx, { timers: fake.timers })
    cleanups.push(stop)
    await Bun.sleep(30)
    expect(fake.live.size).toBe(0)

    await writeQueued(mem.ctx, queuedFor(automation, 1, mem.clock.now()))
    await sendDue(mem.ctx)
    await until(() => hook.seen.length === 1)
    expect(fake.live.size).toBe(0)
  })

  test("a failed try sets one timer for the next try, and each retry replaces it", async () => {
    const { mem, hook, automation } = await memWorld()
    const fake = fakeTimers()
    await writeQueued(mem.ctx, queuedFor(automation, 1, mem.clock.now()))
    const stop = startAutomationSender(mem.ctx, { timers: fake.timers })
    cleanups.push(stop)

    await until(() => fake.live.size === 1)
    expect([...fake.live.values()].map((t) => t.ms)).toEqual([MINUTE])

    // The minute passes and the timer fires: the second try, and one timer for the one after.
    const [first] = [...fake.live.values()]
    mem.clock.set(mem.clock.now() + MINUTE)
    first?.run()
    await until(() => hook.seen.length === 2)
    await until(() => [...fake.live.values()].some((t) => t.ms === 5 * MINUTE))
    expect(fake.live.size).toBe(1)
    expect(hook.seen[0]?.id).toBe(hook.seen[1]?.id)

    // Stopping puts the timer away.
    stop()
    expect(fake.live.size).toBe(0)
  })

  test("a delivery queued in this process is sent at once", async () => {
    const { mem, hook, automation } = await memWorld(() => 200)
    const fake = fakeTimers()
    cleanups.push(startAutomationSender(mem.ctx, { timers: fake.timers }))
    await writeQueued(mem.ctx, queuedFor(automation, 1, mem.clock.now()))
    // Another process queued it; a wake (the flush route) is what tells the sender.
    const wake = new Request("http://127.0.0.1/api/automations/flush", { method: "POST" })
    expect((await automationsRoute(mem.ctx, wake, false))?.status).toBe(200)
    await until(() => hook.seen.length === 1)
  })
})

describe("what keeps the server up", () => {
  test("a delivery waiting for a retry does; an empty queue, an off automation and none do not", async () => {
    const { mem, automation } = await memWorld()
    expect(await automationsWaiting(mem.ctx)).toBe(false)
    await writeQueued(mem.ctx, queuedFor(automation, 1, mem.clock.now()))
    await sendDue(mem.ctx)
    const [waiting] = await readQueue(mem.ctx)
    expect(waiting).toMatchObject({ tries: 1, next: mem.clock.now() + MINUTE })
    expect(await automationsWaiting(mem.ctx)).toBe(true)

    // Off: its deliveries are not waiting for anything.
    await mem.fs.atomicWrite(
      join(mem.ctx.home, "automations.json"),
      JSON.stringify([{ ...automation, on: false }]),
    )
    expect(await automationsWaiting(mem.ctx)).toBe(false)
    await mem.fs.atomicWrite(join(mem.ctx.home, "automations.json"), JSON.stringify([automation]))
    expect(await automationsWaiting(mem.ctx)).toBe(true)

    await dropQueued(mem.ctx, waiting?.id ?? "")
    expect(await automationsWaiting(mem.ctx)).toBe(false)
  })

  test("an automations file that cannot be read keeps the server up while deliveries are queued", async () => {
    const { mem, automation } = await memWorld()
    await writeQueued(mem.ctx, queuedFor(automation, 1, mem.clock.now()))
    await mem.fs.atomicWrite(join(mem.ctx.home, "automations.json"), "{ not json")
    expect((await readAutomations(mem.ctx)).problem).not.toBeNull()
    // The deliveries are kept, not lost, so they still wait for the file to be fixed.
    expect(await automationsWaiting(mem.ctx)).toBe(true)

    // An empty queue waits for nothing, readable file or not.
    const [waiting] = await readQueue(mem.ctx)
    await dropQueued(mem.ctx, waiting?.id ?? "")
    expect(await automationsWaiting(mem.ctx)).toBe(false)
  })
})

describe("a command wakes the server", () => {
  /** A stand-in for the local server: a lock that names this process and a listener that records calls. */
  async function standIn(env: Record<string, string> = {}) {
    const calls: { path: string; method: string; key: string | null }[] = []
    const server = Bun.serve({
      port: 0,
      fetch: (request) => {
        calls.push({
          path: new URL(request.url).pathname,
          method: request.method,
          key: request.headers.get("x-qualitylayer-token"),
        })
        return Response.json({ ok: true })
      },
    })
    servers.push(server)
    const mem = memCtx({
      env: { QUALITYLAYER_NO_COCKPIT: "1", ...env },
      http: (target, init) => fetch(target, init),
    })
    const lock: Lock = {
      pid: process.pid,
      port: server.port ?? 0,
      token: "stand-in-key",
      started: 1,
      version: "fixture",
      build: "fixture",
      exe: "fixture",
    }
    await mem.fs.atomicWrite(lockPath(mem.ctx), JSON.stringify(lock))
    return { mem, calls }
  }

  /** Queue something in this process, as a command that wrote an event does. */
  async function queueOne(mem: ReturnType<typeof memCtx>) {
    const added = await addAutomation(mem.ctx, { kind: "url", target: "http://127.0.0.1:9/x" })
    if (!added.ok) throw new Error(added.error.message)
    const { advance } = await import("../../src/core/task/machine.ts")
    const { createTask } = await import("../../src/core/task/store.ts")
    const { resolveRepo } = await import("../../src/core/paths.ts")
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error("repo resolution failed")
    const task = await createTask(mem.ctx, repo.data, "Add CSV export", { title: "CSV export" })
    expect((await advance(mem.ctx, task, "gate_approved")).ok).toBe(true)
  }

  test("a process that queued an event calls the flush route with the key, once", async () => {
    const { mem, calls } = await standIn()
    await queueOne(mem)
    await wakeServerToSend(mem.ctx)
    expect(calls).toEqual([{ path: "/api/automations/flush", method: "POST", key: "stand-in-key" }])
    await wakeServerToSend(mem.ctx)
    expect(calls).toHaveLength(1)
  })

  test("a process that queued nothing does not touch the server", async () => {
    const { mem, calls } = await standIn()
    await wakeServerToSend(mem.ctx)
    expect(calls).toEqual([])
  })

  test("the server's own process has a sender to wake and does not call itself", async () => {
    const { mem, calls } = await standIn()
    cleanups.push(onQueued(() => {}))
    await queueOne(mem)
    await wakeServerToSend(mem.ctx)
    expect(calls).toEqual([])
  })

  test("a server that cannot be reached never fails the command", async () => {
    const { mem } = await standIn()
    await queueOne(mem)
    await mem.fs.remove(lockPath(mem.ctx))
    // QUALITYLAYER_NO_COCKPIT is set: no server is started, none is found, nothing throws.
    await expect(wakeServerToSend(mem.ctx)).resolves.toBeUndefined()
  })
})

describe("the real server", () => {
  async function runServer(orphanCheckMs = "10000000") {
    const root = await mkdtemp(join(tmpdir(), "ql-automations-route-"))
    const home = join(root, "state")
    const user = join(root, "home")
    await mkdir(home)
    await mkdir(user)
    const ctx: Ctx = realCtx({
      cwd: root,
      env: {
        HOME: user,
        QUALITYLAYER_HOME: home,
        QUALITYLAYER_BUILD_ID: "automations-route-fixture",
        QUALITYLAYER_ORPHAN_CHECK_MS: orphanCheckMs,
        PATH: "/usr/bin:/bin",
      },
    })
    return { root, ctx }
  }

  async function lockOf(ctx: Ctx): Promise<Lock> {
    let lock: Lock | null = null
    await until(async () => {
      lock = await readLock(ctx)
      return lock !== null
    })
    return lock as unknown as Lock
  }

  test("sends what waits at its start, hears the flush call, and stays up while a retry waits", async () => {
    const { root, ctx } = await runServer()
    cleanups.push(() => rm(root, { recursive: true, force: true }))
    let answer = 503
    const hook = listen(() => answer)
    const added = await addAutomation(ctx, { kind: "url", target: hook.url })
    if (!added.ok) throw new Error(added.error.message)
    await ctx.fs.mkdir(queueDir(ctx), { mode: 0o700 })
    await writeQueued(ctx, queuedFor(added.data, 1, ctx.clock.now()))

    // The idle check is the server's own interval; this test runs it by hand.
    const idle: Array<() => Promise<void>> = []
    const realSetInterval = globalThis.setInterval
    const interval = spyOn(globalThis, "setInterval").mockImplementation(((
      handler: () => void,
      ms?: number,
      ...rest: unknown[]
    ) => {
      if (ms === 30_000 && String(handler).includes("anyOpenGate"))
        idle.push(handler as () => Promise<void>)
      return realSetInterval(handler, ms, ...rest)
    }) as typeof setInterval)
    const serving = serve(admitted(ctx), { port: 0 })
    let ended = false
    void serving.then(() => {
      ended = true
    })
    cleanups.push(async () => {
      interval.mockRestore()
      const lock = await readLock(ctx)
      if (lock !== null) await ctx.fs.remove(lockPath(ctx))
      await serving
    })

    // Sent without any request: the first try is refused, so the retry waits.
    await until(() => hook.seen.length === 1)
    await until(async () => (await readQueue(ctx))[0]?.tries === 1)
    expect(await automationsWaiting(ctx)).toBe(true)

    // A second delivery, queued by another process, goes out when that process calls the flush route.
    const lock = await lockOf(ctx)
    const base = `http://127.0.0.1:${lock.port}`
    expect((await fetch(`${base}/api/automations/flush`, { method: "POST" })).status).toBe(401)
    answer = 200
    await writeQueued(ctx, queuedFor(added.data, 2, ctx.clock.now()))
    const flushed = await fetch(`${base}/api/automations/flush`, {
      method: "POST",
      headers: { "x-qualitylayer-token": lock.token },
    })
    expect(flushed.status).toBe(200)
    await until(() => hook.seen.some((s) => s.id === `evt_${"2".padStart(16, "0")}`))

    // Long idle, with a retry waiting: the idle check leaves the server up.
    expect(idle).toHaveLength(1)
    // The clock stays moved until the check has read it: the check reads the activity after other awaits.
    const tooLate = spyOn(Date, "now").mockReturnValue(Date.now() + 24 * 60 * MINUTE)
    try {
      await idle[0]?.()
    } finally {
      tooLate.mockRestore()
    }
    await Bun.sleep(200)
    expect(ended).toBe(false)

    // The queue empty (the retry went through or was given up): the server stops as before.
    for (const entry of await readQueue(ctx)) await dropQueued(ctx, entry.id)
    expect(await automationsWaiting(ctx)).toBe(false)
    const later = spyOn(Date, "now").mockReturnValue(Date.now() + 24 * 60 * MINUTE)
    try {
      await idle[0]?.()
    } finally {
      later.mockRestore()
    }
    await until(() => ended)
  })

  test("the App's routes sit behind the guard: no key is 401, the key may do what the command line may", async () => {
    // The server ends soon after its lock is removed, which is how this test stops it.
    const { root, ctx } = await runServer("50")
    cleanups.push(() => rm(root, { recursive: true, force: true }))
    const hook = listen(() => 200)
    const serving = serve(admitted(ctx), { port: 0 })
    cleanups.push(async () => {
      const lock = await readLock(ctx)
      if (lock !== null) await ctx.fs.remove(lockPath(ctx))
      await serving
    })
    const lock = await lockOf(ctx)
    const base = `http://127.0.0.1:${lock.port}/api/automations`
    const key = { "x-qualitylayer-token": lock.token, "content-type": "application/json" }

    for (const [method, path] of [
      ["GET", ""],
      ["POST", ""],
      ["PUT", "/au_00000000"],
      ["DELETE", "/au_00000000"],
      ["POST", "/au_00000000/test"],
      ["POST", "/test"],
      ["GET", "/deliveries"],
      ["GET", "/au_00000000/secret"],
    ] as const)
      expect((await fetch(`${base}${path}`, { method })).status).toBe(401)

    // With the key, with no paired browser at all: the same as `qualitylayer automations`.
    const added = await fetch(base, {
      method: "POST",
      headers: key,
      body: JSON.stringify({ kind: "url", target: hook.url }),
    })
    expect(added.status).toBe(200)
    const id = ((await added.json()) as { automation: AutomationView }).automation.id
    const tested = await fetch(`${base}/${id}/test`, { method: "POST", headers: key })
    expect(((await tested.json()) as { delivered: boolean }).delivered).toBe(true)
    const list = (await (await fetch(base, { headers: key })).json()) as AutomationsReply
    expect(list.automations.map((entry) => entry.id)).toEqual([id])
    expect(list.automations[0]?.last).toMatchObject({ result: "200", ok: true })

    // Only the server's key in its header opens them: not a wrong key, not the key anywhere else,
    // and not the automation's own signing secret, which signs events and opens nothing.
    const shown = await fetch(`${base}/${id}/secret`, { headers: key })
    const signing = ((await shown.json()) as { secret: string }).secret
    expect(signing.length).toBeGreaterThan(20)
    const wrong = `${lock.token.slice(0, -1)}${lock.token.endsWith("0") ? "1" : "0"}`
    const closed: [string, string, Record<string, string>][] = [
      ["a wrong key", "", { "x-qualitylayer-token": wrong }],
      ["the signing secret as the key", "", { "x-qualitylayer-token": signing }],
      ["the key in the address", `?token=${lock.token}`, {}],
      ["the key in the address, named as the header", `?x-qualitylayer-token=${lock.token}`, {}],
      ["the key as a cookie", "", { cookie: `x-qualitylayer-token=${lock.token}` }],
      ["the key as a bearer", "", { authorization: `Bearer ${lock.token}` }],
    ]
    for (const [name, query, headers] of closed)
      for (const [method, path] of [
        ["GET", `/${id}/secret`],
        ["POST", `/${id}/test`],
        ["DELETE", `/${id}`],
      ] as const)
        expect([
          name,
          path,
          (await fetch(`${base}${path}${query}`, { method, headers })).status,
        ]).toEqual([name, path, 401])
    expect(hook.seen).toHaveLength(1)
    // What was written while it ran holds neither the key nor the signing secret, beyond their own files.
    const log = await ctx.fs.readFile(logFile(ctx))
    expect(log).not.toContain(lock.token)
    expect(log).not.toContain(signing)

    expect((await fetch(`${base}/${id}`, { method: "DELETE", headers: key })).status).toBe(200)
  })

  test("startAutomations returns the way to stop, as the server's other starts do", async () => {
    const { mem } = await memWorld(() => 200)
    const stop = startAutomations(mem.ctx)
    expect(typeof stop).toBe("function")
    stop()
  })
})

describe("the routes of Settings › Automations", () => {
  type Body = Record<string, unknown>

  /** A request to the route module, as the server hands it over once its guard has passed. */
  async function call(ctx: Ctx, method: string, path: string, body?: Body, mayChange = true) {
    const response = await automationsRoute(
      ctx,
      new Request(`http://127.0.0.1:41888/api/automations${path}`, {
        method,
        ...(body !== undefined
          ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } }
          : {}),
      }),
      mayChange,
    )
    if (response === null) throw new Error(`no route for ${method} ${path}`)
    return { status: response.status, body: (await response.json()) as Body }
  }

  test("a browser that may only watch reads the list and the deliveries and changes nothing", async () => {
    const mem = memCtx()
    const added = await call(mem.ctx, "POST", "", {
      kind: "url",
      target: "https://example.com/hook",
    })
    expect(added.status).toBe(200)
    const id = String((added.body.automation as Body).id)
    expect((await call(mem.ctx, "GET", "", undefined, false)).status).toBe(200)
    expect((await call(mem.ctx, "GET", "/deliveries", undefined, false)).status).toBe(200)
    const tries: [string, string, Body?][] = [
      ["POST", "", { kind: "command", target: "touch /tmp/x" }],
      ["POST", "/test", { kind: "command", target: "touch /tmp/x" }],
      ["PUT", `/${id}`, { kind: "command", target: "touch /tmp/x" }],
      ["DELETE", `/${id}`],
      ["POST", `/${id}/test`],
      ["GET", `/${id}/secret`],
    ]
    for (const [method, path, body] of tries)
      expect((await call(mem.ctx, method, path, body, false)).status).toBe(403)
    const after = await call(mem.ctx, "GET", "")
    const list = after.body.automations as Body[]
    expect(list).toHaveLength(1)
    expect(list[0]?.kind).toBe("url")
  })

  const listed = async (ctx: Ctx) =>
    (await call(ctx, "GET", "")).body as unknown as AutomationsReply & { ok: true }
  const cliIds = async (ctx: Ctx) => {
    const result = await automationsCmd(ctx, ["list"])
    if (!result.ok) throw new Error(result.error.message)
    return (result.data as { automations: { id: string; on: boolean }[] }).automations
  }
  const SHOP = "shop-0123456789ab"
  async function world(answer?: () => number) {
    const hook = listen(answer)
    const mem = memCtx({ http: (target, init) => fetch(target, init) })
    await mem.ctx.fs.atomicWrite(
      join(mem.ctx.home, "projects", SHOP, "project.json"),
      JSON.stringify({ name: "shop" }),
    )
    return { mem, ctx: mem.ctx, hook }
  }

  test("the list holds the automations with masked secrets, the ten events and the projects", async () => {
    const { ctx } = await world()
    const url = await addAutomation(ctx, { kind: "url", target: "https://hooks.example.test/ql" })
    await addAutomation(ctx, { kind: "command", target: "./run.sh", events: ["task.shipped"] })
    if (!url.ok) throw new Error(url.error.message)
    const { status, body } = await call(ctx, "GET", "")
    expect(status).toBe(200)
    const reply = body as unknown as AutomationsReply
    expect(body.ok).toBe(true)
    expect(reply.automations).toHaveLength(2)
    expect(reply.events).toEqual([...PUBLIC_EVENTS])
    expect(reply.projects).toEqual([{ id: SHOP, name: "shop" }])
    // The secret is masked in the list, and nowhere in the reply whole.
    expect(reply.automations[0]?.secret).toContain("•")
    expect(JSON.stringify(body)).not.toContain(url.data.secret ?? "no secret")
    expect(reply.automations[1]?.secret).toBeUndefined()
    // Nothing was sent yet.
    expect(reply.automations.map((entry) => [entry.last, entry.failing])).toEqual([
      [null, null],
      [null, null],
    ])
  })

  test("a failed test send leaves a healthy automation healthy, and its line says nothing was given up", async () => {
    // The receiver answers 503: the test send fails.
    const { mem, ctx, hook } = await world(() => 503)
    const added = await addAutomation(ctx, { kind: "url", target: hook.url })
    if (!added.ok) throw new Error(added.error.message)
    await appendDelivery(ctx, {
      at: mem.clock.now() - MINUTE,
      automation: added.data.id,
      event: "evt_0000000000000001",
      name: "task.step_changed",
      result: "200",
      gaveUp: false,
    })
    const sent = await sendTest(ctx, added.data, { timeoutMs: 2000 })
    expect(sent.delivered).toBe(false)
    const logged = (await readDeliveries(ctx, added.data.id)).at(-1)
    expect(logged).toMatchObject({ name: "automation.test", result: sent.result, gaveUp: false })
    const entry = (await listed(ctx)).automations[0] as AutomationView
    // The person's events still arrive: the automation is not failing, and nothing was given up.
    expect(entry.failing).toBeNull()
    // The test is still the newest try the row shows, and the list says what came back, no more.
    expect(entry.last).toMatchObject({ result: sent.result, ok: false, event: "automation.test" })
    const got = await call(ctx, "GET", "/deliveries")
    const first = (got.body as unknown as { deliveries: DeliveryView[] }).deliveries[0]
    expect(first).toMatchObject({ event: "automation.test", ok: false, text: sent.result })
    // An automation whose own deliveries fail stays failing through a failed test.
    await appendDelivery(ctx, {
      at: mem.clock.now(),
      automation: added.data.id,
      event: "evt_0000000000000002",
      name: "task.step_changed",
      result: "503",
      gaveUp: true,
    })
    await sendTest(ctx, added.data, { timeoutMs: 2000 })
    const failing = (await listed(ctx)).automations[0] as AutomationView
    expect(failing.failing).toMatch(/^Failing since \d\d:\d\d · 503 · given up$/)
  })

  test("each automation shows its last delivery, and says failing while its newest tries failed", async () => {
    const { mem, ctx } = await world()
    const added = await addAutomation(ctx, { kind: "url", target: "https://hooks.example.test/ql" })
    if (!added.ok) throw new Error(added.error.message)
    const id = added.data.id
    const t = mem.clock.now()
    const line = (at: number, result: string, gaveUp = false) =>
      appendDelivery(ctx, {
        at,
        automation: id,
        event: "evt_0000000000000001",
        name: "task.step_changed",
        result,
        gaveUp,
      })
    await line(t - 5 * MINUTE, "200")
    await line(t - 3 * MINUTE, "503")
    await line(t - 2 * MINUTE, "503")
    await writeQueued(ctx, { ...queuedFor(added.data, 1, t), tries: 2, next: t + 4 * MINUTE })
    let entry = (await listed(ctx)).automations[0] as AutomationView
    expect(entry.last).toMatchObject({ result: "503", ok: false, event: "task.step_changed" })
    // Since the first failure of the run, not since the last success.
    expect(entry.failing).toMatch(/^Failing since \d\d:\d\d · 503 · next try in 4 min$/)

    // Given up: nothing waits any more.
    for (const queued of await readQueue(ctx)) await dropQueued(ctx, queued.id)
    await line(t - MINUTE, "503", true)
    entry = (await listed(ctx)).automations[0] as AutomationView
    expect(entry.failing).toMatch(/^Failing since \d\d:\d\d · 503 · given up$/)

    // A later success ends it; an off automation never says failing.
    await line(t, "200")
    entry = (await listed(ctx)).automations[0] as AutomationView
    expect(entry.failing).toBeNull()
    expect(entry.last).toMatchObject({ result: "200", ok: true })
    await line(t + MINUTE, "503", true)
    await call(ctx, "PUT", `/${id}`, { on: false })
    expect(((await listed(ctx)).automations[0] as AutomationView).failing).toBeNull()
  })

  test("add, change and remove change what `automations list` prints, and a refused change says why", async () => {
    const { ctx } = await world()
    const added = await call(ctx, "POST", "", {
      kind: "url",
      target: "https://hooks.example.test/ql",
      events: ["task.shipped", "task.created"],
      projects: [SHOP],
    })
    expect(added.status).toBe(200)
    const entry = added.body.automation as AutomationView
    expect(entry).toMatchObject({
      kind: "url",
      on: true,
      events: ["task.shipped", "task.created"],
      projects: [SHOP],
    })
    expect(entry.secret).toContain("•")
    expect((await cliIds(ctx)).map((a) => a.id)).toEqual([entry.id])

    // A command, for every event and project.
    const command = await call(ctx, "POST", "", { kind: "command", target: "./on-event.sh" })
    expect((command.body.automation as AutomationView).secret).toBeUndefined()

    // Refusals are the CLI's own words, with a 400.
    const badUrl = await call(ctx, "POST", "", { kind: "url", target: "ftp://nope" })
    expect(badUrl.status).toBe(400)
    expect(JSON.stringify(badUrl.body)).toContain("http://")
    const badEvent = await call(ctx, "POST", "", {
      kind: "url",
      target: "https://x.test/h",
      events: ["task.exploded"],
    })
    expect(badEvent.status).toBe(400)
    expect(JSON.stringify(badEvent.body)).toContain("Unknown event")
    const badProject = await call(ctx, "POST", "", {
      kind: "url",
      target: "https://x.test/h",
      projects: ["nowhere"],
    })
    expect(badProject.status).toBe(400)
    expect(JSON.stringify(badProject.body)).toContain("Unknown project")
    expect(await cliIds(ctx)).toHaveLength(2)

    // Change: events, projects and target; the URL keeps its secret.
    const secretBefore = (await call(ctx, "GET", `/${entry.id}/secret`)).body.secret
    const changed = await call(ctx, "PUT", `/${entry.id}`, {
      target: "https://other.example.test/hook",
      events: "all",
      projects: "all",
    })
    expect(changed.status).toBe(200)
    expect(changed.body.automation).toMatchObject({
      target: "https://other.example.test/hook",
      events: "all",
      projects: "all",
    })
    expect((await call(ctx, "GET", `/${entry.id}/secret`)).body.secret).toBe(secretBefore)
    // Becoming a command drops the secret.
    const turned = await call(ctx, "PUT", `/${entry.id}`, { kind: "command", target: "./x.sh" })
    expect(turned.body.automation).toMatchObject({ kind: "command", target: "./x.sh" })
    expect((turned.body.automation as AutomationView).secret).toBeUndefined()
    // An unknown id says which there are.
    const unknown = await call(ctx, "PUT", "/au_00000000", { on: false })
    expect(unknown.status).toBe(400)
    expect(JSON.stringify(unknown.body)).toContain(entry.id)

    // Remove.
    const removed = await call(ctx, "DELETE", `/${entry.id}`)
    expect(removed.status).toBe(200)
    expect((await cliIds(ctx)).map((a) => a.id)).not.toContain(entry.id)
    expect((await call(ctx, "DELETE", `/${entry.id}`)).status).toBe(400)
  })

  test("a signing secret made in the form is the one that is kept, and shown whole only by its own route", async () => {
    const { ctx } = await world()
    const made = "form-made-secret-0123456789abcdef"
    const added = await call(ctx, "POST", "", {
      kind: "url",
      target: "https://hooks.example.test/ql",
      secret: made,
    })
    const id = (added.body.automation as AutomationView).id
    expect(JSON.stringify(added.body)).not.toContain(made)
    expect((await call(ctx, "GET", `/${id}/secret`)).body).toMatchObject({ id, secret: made })
    const short = await call(ctx, "POST", "", {
      kind: "url",
      target: "https://hooks.example.test/ql",
      secret: "short",
    })
    expect(short.status).toBe(400)
    // A command has none.
    const command = await call(ctx, "POST", "", { kind: "command", target: "./run.sh" })
    const refused = await call(
      ctx,
      "GET",
      `/${(command.body.automation as AutomationView).id}/secret`,
    )
    expect(refused.status).toBe(400)
    expect(JSON.stringify(refused.body)).toContain("no signing secret")
  })

  test("off and remove drop what waits for the automation, on the page as on the command line", async () => {
    const { mem, ctx } = await world()
    const added = await addAutomation(ctx, { kind: "url", target: "https://hooks.example.test/ql" })
    if (!added.ok) throw new Error(added.error.message)
    await writeQueued(ctx, queuedFor(added.data, 1, mem.clock.now()))
    await writeQueued(ctx, queuedFor(added.data, 2, mem.clock.now()))
    await call(ctx, "PUT", `/${added.data.id}`, { on: false })
    expect(await readQueue(ctx)).toHaveLength(0)
    expect((await cliIds(ctx))[0]?.on).toBe(false)
    await call(ctx, "PUT", `/${added.data.id}`, { on: true })
    await writeQueued(ctx, queuedFor(added.data, 3, mem.clock.now()))
    await call(ctx, "DELETE", `/${added.data.id}`)
    expect(await readQueue(ctx)).toHaveLength(0)
  })

  test("a test send reaches the receiver at once, is a line in the delivery log, and says what came back", async () => {
    const { ctx, hook } = await world()
    const added = await addAutomation(ctx, { kind: "url", target: hook.url })
    if (!added.ok) throw new Error(added.error.message)
    const sent = await call(ctx, "POST", `/${added.data.id}/test`)
    expect(sent.status).toBe(200)
    expect(sent.body).toMatchObject({ result: "200", delivered: true, event: "automation.test" })
    expect(hook.seen).toHaveLength(1)
    expect(hook.seen[0]?.event).toBe("automation.test")
    expect(await readDeliveries(ctx, added.data.id)).toHaveLength(1)
    const log = (await call(ctx, "GET", "/deliveries")).body.deliveries as DeliveryView[]
    expect(log[0]).toMatchObject({ event: "automation.test", ok: true, text: "200" })
    expect(log[0]?.to).toBe(new URL(hook.url).host)
    // A receiver that refuses is a result, not a failed call.
    const down = listen(() => 503)
    const failing = await addAutomation(ctx, { kind: "url", target: down.url })
    if (!failing.ok) throw new Error(failing.error.message)
    const refused = await call(ctx, "POST", `/${failing.data.id}/test`)
    expect(refused.status).toBe(200)
    expect(refused.body).toMatchObject({ result: "503", delivered: false })
    expect((await call(ctx, "POST", "/au_00000000/test")).status).toBe(400)
  })

  test("the form's test goes to a target that is not saved: nothing is stored or logged", async () => {
    const { ctx, hook } = await world()
    const sent = await call(ctx, "POST", "/test", { kind: "url", target: hook.url })
    expect(sent.status).toBe(200)
    expect(sent.body).toMatchObject({ result: "200", delivered: true })
    expect(hook.seen.map((s) => s.event)).toEqual(["automation.test"])
    expect(await cliIds(ctx)).toHaveLength(0)
    expect(await readDeliveries(ctx)).toHaveLength(0)
    const bad = await call(ctx, "POST", "/test", { kind: "url", target: "not a url" })
    expect(bad.status).toBe(400)
  })

  const posix = process.platform === "win32" ? test.skip : test

  posix(
    "the form's test of a command runs in a project's checkout, never in the home folder",
    async () => {
      const mem = memCtx()
      const ctx = mem.ctx
      const form = { kind: "command", target: "sh ./where.sh" }
      // No project on this computer: it says so and runs nothing.
      const none = await call(ctx, "POST", "/test", form)
      expect(none.body).toMatchObject({ delivered: false })
      expect(String(none.body.result)).toContain("project")

      const root = await mkdtemp(join(tmpdir(), "ql-automations-form-"))
      cleanups.push(() => rm(root, { recursive: true, force: true }))
      const places: Record<string, string> = {}
      for (const [name, seen] of [
        ["alpha-aaaaaaaaaaaa", 1_000],
        ["beta-bbbbbbbbbbbb", 2_000],
      ] as const) {
        const folder = await realpath(await mkdtemp(join(root, `${name}-`)))
        await writeFile(join(folder, "where.sh"), "pwd -P\n")
        mem.fs.dirs.add(folder)
        mem.clock.set(seen)
        await registerProject(ctx, { id: name, root: folder, commonDir: join(folder, ".git") })
        places[name] = folder
      }
      // Unsaved, no project chosen: the most recently seen one.
      const latest = await call(ctx, "POST", "/test", form)
      expect(latest.body).toMatchObject({ delivered: true, result: "exit 0" })
      expect(String(latest.body.output).trim()).toBe(places["beta-bbbbbbbbbbbb"] ?? "")
      // Unsaved, with a project chosen in the form: that one.
      const chosen = await call(ctx, "POST", "/test", { ...form, projects: ["alpha-aaaaaaaaaaaa"] })
      expect(String(chosen.body.output).trim()).toBe(places["alpha-aaaaaaaaaaaa"] ?? "")
    },
  )

  test("the deliveries are the newest first, each with the receiver, the result and its try", async () => {
    const { mem, ctx } = await world()
    const url = await addAutomation(ctx, { kind: "url", target: "https://hooks.acme.test/ql" })
    const command = await addAutomation(ctx, {
      kind: "command",
      target: "./scripts/move-ticket.sh --quiet",
    })
    if (!url.ok || !command.ok) throw new Error("not added")
    const t = mem.clock.now()
    let n = 0
    const log = (automation: string, event: string, result: string, gaveUp = false) =>
      appendDelivery(ctx, {
        at: t - (100 - ++n) * MINUTE,
        automation,
        event: `evt_${event}`,
        name: "approval.requested",
        result,
        gaveUp,
      })
    for (let i = 1; i <= 5; i++) await log(url.data.id, "a", "503")
    await log(url.data.id, "a", "503", true)
    await log(url.data.id, "b", "200")
    await log(command.data.id, "c", "exit 1", true)
    await log(command.data.id, "d", "exit 0")
    const rows = (await call(ctx, "GET", "/deliveries")).body.deliveries as DeliveryView[]
    expect(rows.map((row) => row.text)).toEqual([
      "exit 0",
      "exit 1 · given up",
      "200",
      "503 · try 6 of 6, given up",
      "503 · try 5 of 6",
      "503 · try 4 of 6",
      "503 · try 3 of 6",
      "503 · try 2 of 6",
      "503 · try 1 of 6",
    ])
    expect(rows[0]).toMatchObject({ to: "move-ticket.sh", ok: true, event: "approval.requested" })
    expect(rows[2]?.to).toBe("hooks.acme.test")
    expect(rows[1]?.ok).toBe(false)
    // One automation's, and no more than the page shows.
    const own = (await call(ctx, "GET", `/deliveries?automation=${command.data.id}`)).body
    expect((own.deliveries as DeliveryView[]).map((row) => row.to)).toEqual([
      "move-ticket.sh",
      "move-ticket.sh",
    ])
    for (let i = 0; i < 30; i++) await log(url.data.id, `x${i}`, "200")
    expect(((await call(ctx, "GET", "/deliveries")).body.deliveries as DeliveryView[]).length).toBe(
      10,
    )
  })

  test("a damaged automations file is a problem the page can say, never a failed call", async () => {
    const { ctx } = await world()
    await ctx.fs.atomicWrite(`${ctx.home}/automations.json`, "{ not json")
    const reply = await listed(ctx)
    expect(reply.automations).toEqual([])
    expect(reply.problem).toContain("not valid JSON")
    const refused = await call(ctx, "POST", "", { kind: "url", target: "https://x.test/h" })
    expect(refused.status).toBe(400)
  })
})

describe("the delivery log under the real lock", () => {
  test("lines appended while others trim the log are all kept", async () => {
    const root = await mkdtemp(join(tmpdir(), "ql-automations-log-"))
    cleanups.push(() => rm(root, { recursive: true, force: true }))
    const ctx: Ctx = realCtx({
      cwd: root,
      env: { HOME: root, QUALITYLAYER_HOME: join(root, "state"), PATH: "/usr/bin:/bin" },
    })
    const line = (automation: string, n: number) => ({
      at: n,
      automation,
      event: `evt_${n}`,
      name: "task.created",
      result: "200",
      gaveUp: false,
    })
    for (let n = 1; n <= 260; n++) await appendDelivery(ctx, line("au_aaaaaaaa", n))
    const work: Promise<unknown>[] = []
    for (let n = 1; n <= 30; n++) {
      work.push(appendDelivery(ctx, line("au_bbbbbbbb", n)))
      if (n % 5 === 0) work.push(trimDeliveries(ctx))
    }
    await Promise.all(work)
    await trimDeliveries(ctx)
    expect(await readDeliveries(ctx, "au_bbbbbbbb")).toHaveLength(30)
    expect(await readDeliveries(ctx, "au_aaaaaaaa")).toHaveLength(200)
  })
})
