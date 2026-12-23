// The server's port from the outside: the setting and QUALITYLAYER_PORT choose it, a taken port falls
// back to the next free one and says so without changing the setting, `app status` prints it, and a
// restart from Settings › About moves the running server to the setting's port. Real server, temp HOME.

import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { pidAlive } from "../../src/core/self.ts"
import { testPort } from "../helpers/cockpit.ts"
import { killTree } from "../helpers/processTree.ts"
import { BINARY, ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

beforeAll(ensureBuilt)

let repo: TmpRepo
beforeEach(async () => {
  repo = await tmpRepo()
})
afterEach(() => repo.cleanup())

type Lock = { pid: number; port: number; token: string; wanted?: number }

async function readLock(): Promise<Lock | null> {
  try {
    return (await Bun.file(join(repo.home, ".qualitylayer", "cockpit.lock")).json()) as Lock
  } catch {
    return null
  }
}

async function untilGone(pid: number, ms = 10_000): Promise<boolean> {
  for (let waited = 0; waited < ms && pidAlive(pid); waited += 50) await Bun.sleep(50)
  return !pidAlive(pid)
}

/** `serve` the way the App starts it: no `--port`, so the setting and the environment choose. */
async function start(extra: Record<string, string> = {}): Promise<Lock> {
  const proc = Bun.spawn([BINARY, "serve"], {
    cwd: repo.repo,
    env: { ...repo.env, ...extra },
    stdout: "ignore",
    stderr: "ignore",
  })
  repo.onCleanup(() => killTree(proc.pid))
  for (let i = 0; i < 300; i++) {
    await Bun.sleep(50)
    const lock = await readLock()
    if (lock !== null && lock.pid === proc.pid) return lock
  }
  throw new Error("the server wrote no lock")
}

const call = (lock: Lock, port: number, path: string, init: RequestInit = {}) =>
  fetch(`http://127.0.0.1:${port}${path}`, {
    ...init,
    headers: {
      "x-qualitylayer-token": lock.token,
      origin: `http://127.0.0.1:${port}`,
      ...(init.headers as Record<string, string> | undefined),
    },
  })

const view = async (lock: Lock, port = lock.port) =>
  (await (await call(lock, port, "/api/server")).json()) as Record<string, unknown>

/** Something else holding `port`, as a program that is already running would. */
function occupy(port: number): void {
  const held = Bun.listen({ hostname: "127.0.0.1", port, socket: { data() {} } })
  repo.onCleanup(() => held.stop(true))
}

describe("which port the server takes", () => {
  test("the setting, when nothing else says", async () => {
    const port = testPort()
    await repo.run(["settings", "set", "cockpit.port", String(port)])
    const lock = await start()
    expect(lock.port).toBe(port)
    expect(lock.wanted).toBe(port)
    expect(await view(lock)).toEqual({
      ok: true,
      port,
      wanted: port,
      from: "setting",
      ignored: null,
    })
  })

  test("QUALITYLAYER_PORT wins over the setting for that process", async () => {
    const setting = testPort()
    await repo.run(["settings", "set", "cockpit.port", String(setting)])
    const env = testPort()
    const lock = await start({ QUALITYLAYER_PORT: String(env) })
    expect(lock.port).toBe(env)
    expect(await view(lock)).toMatchObject({ port: env, wanted: env, from: "environment" })
    expect((await repo.run(["settings", "get", "cockpit.port"])).json).toMatchObject({
      key: "cockpit.port",
      value: setting,
    })
  })

  test("a QUALITYLAYER_PORT that is not a port is ignored and named", async () => {
    const setting = testPort()
    await repo.run(["settings", "set", "cockpit.port", String(setting)])
    const lock = await start({ QUALITYLAYER_PORT: "99" })
    expect(lock.port).toBe(setting)
    expect(await view(lock)).toMatchObject({ from: "setting", ignored: "99" })
  })

  test("a taken port falls back to the next free one, says so, and leaves the setting alone", async () => {
    const port = testPort()
    occupy(port)
    await repo.run(["settings", "set", "cockpit.port", String(port)])
    const lock = await start()
    expect(lock.port).toBeGreaterThan(port)
    expect(lock.port).toBeLessThan(port + 20)
    expect(lock.wanted).toBe(port)
    expect(await view(lock)).toMatchObject({ port: lock.port, wanted: port, from: "setting" })
    expect((await repo.run(["settings", "get", "cockpit.port"])).json).toMatchObject({
      key: "cockpit.port",
      value: port,
    })
  })
})

describe("what the command line prints", () => {
  test("`app status` says the port in use, and that it fell back", async () => {
    const port = testPort()
    occupy(port)
    await repo.run(["settings", "set", "cockpit.port", String(port)])
    const lock = await start()
    const status = await repo.run(["app", "status"])
    expect(status.code).toBe(0)
    expect(status.json).toMatchObject({
      running: true,
      port: lock.port,
      url: `http://127.0.0.1:${lock.port}/`,
      setting: port,
      fellBack: true,
    })
    expect(String(status.json.message)).toContain(`${port} was taken, so it uses ${lock.port}`)
  })

  test("`app status` without a server says where it will listen", async () => {
    await repo.run(["settings", "set", "cockpit.port", "43111"])
    const status = await repo.run(["app", "status"])
    expect(status.json).toMatchObject({ running: false, setting: 43111, port: 43111 })
    const env = await repo.run(["app", "status"], { env: { QUALITYLAYER_PORT: "43222" } })
    expect(env.json).toMatchObject({ running: false, port: 43222 })
  })

  test("`settings set cockpit.port` refuses a port outside 1024 to 65535", async () => {
    const refused = await repo.run(["settings", "set", "cockpit.port", "80"])
    expect(refused.code).not.toBe(0)
    expect(refused.stdout).toContain("Use a whole number from 1024 to 65535.")
    const saved = await repo.run(["settings", "set", "cockpit.port", "43111"])
    expect(saved.code).toBe(0)
    expect(String(saved.json.note)).toContain("app restart")
  })

  test("`app restart` starts the server again on the setting's port", async () => {
    const before = await start({ QUALITYLAYER_PORT: String(testPort()) })
    const next = testPort()
    await repo.run(["settings", "set", "cockpit.port", String(next)])
    // The started server keeps its own environment; the new one is started by the command, which has none.
    const restarted = await repo.run(["app", "restart"])
    repo.onCleanup(() => {
      if (typeof restarted.json.pid === "number") killTree(restarted.json.pid)
    })
    expect(restarted.code).toBe(0)
    expect(restarted.json.port).toBe(next)
    expect(await untilGone(before.pid)).toBe(true)
    expect((await readLock())?.port).toBe(next)
  })
})

describe("a restart from Settings", () => {
  test("moves the running server to the new port and the old port goes quiet", async () => {
    const first = testPort()
    await repo.run(["settings", "set", "cockpit.port", String(first)])
    const old = await start()
    expect(old.port).toBe(first)

    // What the App does: save the port in the setting, then ask for the restart.
    const next = testPort()
    const saved = await call(old, old.port, "/api/config", {
      method: "PUT",
      body: JSON.stringify({ cockpit: { port: next } }),
      headers: { "content-type": "application/json" },
    })
    expect(saved.status).toBe(200)
    const reply = await call(old, old.port, "/api/server/restart", { method: "POST" })
    const answer = (await reply.json()) as {
      ok: boolean
      port: number
      url: string
      wanted: number
    }
    expect(answer).toEqual({
      ok: true,
      port: next,
      url: `http://127.0.0.1:${next}/`,
      wanted: next,
    })

    const now = await readLock()
    expect(now?.port).toBe(next)
    expect(now?.pid).not.toBe(old.pid)
    repo.onCleanup(() => {
      if (now !== null) killTree(now.pid)
    })
    // The same key still works on the new server: a tab that follows keeps its sign-in.
    expect(await view(now as Lock)).toMatchObject({ port: next, wanted: next })
    expect(await untilGone(old.pid)).toBe(true)
    await expect(call(old, first, "/api/server")).rejects.toThrow()
  })

  test("a restart request without the key is refused and leaves the server running", async () => {
    const lock = await start({ QUALITYLAYER_PORT: String(testPort()) })
    const noKey = await fetch(`http://127.0.0.1:${lock.port}/api/server/restart`, {
      method: "POST",
      headers: { origin: `http://127.0.0.1:${lock.port}` },
    })
    expect(noKey.status).toBeGreaterThanOrEqual(400)
    expect(pidAlive(lock.pid)).toBe(true)
  })
})
