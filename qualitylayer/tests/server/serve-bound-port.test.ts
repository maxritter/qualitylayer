import { expect, spyOn, test } from "bun:test"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { realCtx } from "../../src/ctx.ts"
import { cockpitUrl, type Lock, lockPath, readLock } from "../../src/server/lock.ts"
import { serve } from "../../src/server/serve.ts"
import { ADMITTED } from "../helpers/admission.ts"
import { memCtx } from "../helpers/memCtx.ts"

async function publishedLock(ctx: ReturnType<typeof realCtx>, ms = 3000): Promise<Lock> {
  const fs = ctx.fs
  const deadline = Date.now() + ms
  const published = Promise.withResolvers<void>()
  let settled = false
  const timer = setTimeout(() => {
    settled = true
    published.reject(new Error(`The isolated server did not publish its lock within ${ms}ms`))
  }, ms)
  const observed = {
    ...fs,
    writeFile: async (path: string, text: string, options?: Parameters<typeof fs.writeFile>[2]) => {
      await fs.writeFile(path, text, options)
      if (path !== lockPath(ctx) || settled) return
      settled = true
      clearTimeout(timer)
      if (Date.now() > deadline)
        published.reject(new Error(`The isolated server published its lock after ${ms}ms`))
      else published.resolve()
    },
  }
  ctx.fs = observed
  try {
    await published.promise
    const lock = await readLock(ctx)
    if (lock !== null) return lock
    throw new Error("The completed publication did not contain a valid lock")
  } finally {
    clearTimeout(timer)
    if (ctx.fs === observed) ctx.fs = fs
  }
}

/** How long `serve` waits for a requested port that is held (the 5_000 in src/server/serve.ts). */
const PORT_WAIT_MS = 5_000

const publication = {
  pid: process.pid,
  port: 1234,
  token: "fixture-token",
  started: 1,
  version: "fixture",
  build: "fixture",
  exe: "fixture",
}

test("a timely completed lock write survives delayed waiter scheduling", async () => {
  const { ctx } = memCtx()
  const fs = ctx.fs
  const release = Promise.withResolvers<void>()
  ctx.fs = {
    ...fs,
    writeFile: async (path, text, options) => {
      await release.promise
      await fs.writeFile(path, text, options)
    },
  }
  const clock = spyOn(Date, "now").mockReturnValue(0)
  try {
    const waiting = publishedLock(ctx)
    await Promise.resolve()
    let settled = false
    void waiting.then(
      () => {
        settled = true
      },
      () => {},
    )
    const writing = ctx.fs.writeFile(lockPath(ctx), JSON.stringify(publication))
    await Promise.resolve()
    expect(settled).toBe(false)
    clock.mockReturnValue(2999)
    release.resolve()
    await writing
    clock.mockReturnValue(3001)
    await expect(waiting).resolves.toEqual(publication)
    expect(await readLock(ctx)).toEqual(publication)
  } finally {
    release.resolve()
    clock.mockRestore()
  }
})

test("a lock write that starts early but completes after three seconds is refused", async () => {
  const { ctx } = memCtx()
  const fs = ctx.fs
  const release = Promise.withResolvers<void>()
  ctx.fs = {
    ...fs,
    writeFile: async (path, text, options) => {
      await release.promise
      await fs.writeFile(path, text, options)
    },
  }
  const clock = spyOn(Date, "now").mockReturnValue(0)
  try {
    const waiting = publishedLock(ctx)
    const rejected = waiting.catch((cause: unknown) => cause)
    const writing = ctx.fs.writeFile(lockPath(ctx), JSON.stringify(publication))
    clock.mockReturnValue(3001)
    release.resolve()
    await writing
    expect(await rejected).toBeInstanceOf(Error)
    expect(((await rejected) as Error).message).toContain("published its lock after 3000ms")
    expect(await readLock(ctx)).toEqual(publication)
  } finally {
    release.resolve()
    clock.mockRestore()
  }
})

test("an absent publication is refused at the unchanged three-second deadline", async () => {
  const { ctx } = memCtx()
  const clock = spyOn(Date, "now").mockReturnValue(0)
  const nativeTimeout = globalThis.setTimeout
  let expire: (() => void) | undefined
  const timeout = spyOn(globalThis, "setTimeout").mockImplementation(
    new Proxy(nativeTimeout, {
      apply(target, receiver, args: unknown[]) {
        const [handler, ms] = args
        if (ms === 3000 && typeof handler === "function")
          expire = () => Reflect.apply(handler, undefined, args.slice(2))
        return Reflect.apply(target, receiver, args)
      },
    }),
  )
  try {
    const waiting = publishedLock(ctx)
    const rejected = waiting.catch((cause: unknown) => cause)
    expect(expire).toBeDefined()
    clock.mockReturnValue(3000)
    expire?.()
    expect(await rejected).toBeInstanceOf(Error)
    expect(((await rejected) as Error).message).toContain("did not publish its lock within 3000ms")
    expect(await readLock(ctx)).toBeNull()
  } finally {
    timeout.mockRestore()
    clock.mockRestore()
  }
})

for (const occupied of [false, true])
  test(
    occupied
      ? "an occupied requested port publishes the fallback listener and keeps pairing guarded"
      : "port zero publishes the actual loopback listener and keeps pairing guarded",
    async () => {
      const root = await mkdtemp(join(tmpdir(), "ql-serve-bound-port-"))
      const home = join(root, "home")
      const state = join(root, "state")
      await mkdir(home)
      await mkdir(state)
      const ctx = realCtx({
        cwd: root,
        env: {
          HOME: home,
          QUALITYLAYER_HOME: state,
          QUALITYLAYER_BUILD_ID: "serve-bound-port-fixture",
          QUALITYLAYER_ORPHAN_CHECK_MS: "10",
          PATH: "/usr/bin:/bin",
        },
      })
      expect(ctx.home).toBe(state)
      expect(ctx.env.cwd()).toBe(root)
      ctx.admission = ADMITTED
      const taken = occupied
        ? Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("occupied") })
        : null
      const bind = Bun.serve.bind(Bun)
      let listener: ReturnType<typeof Bun.serve> | undefined
      const capture = spyOn(Bun, "serve").mockImplementation((options) => {
        const server = bind(options)
        listener = server
        return server
      })
      const serving = serve(ctx, { port: taken?.port ?? 0 })
      try {
        // A server started with a port waits up to PORT_WAIT_MS for it before its own fallback runs
        // (src/server/port-wait.ts), so the lock of a server whose port stays held comes that much later.
        const lock = await publishedLock(ctx, occupied ? PORT_WAIT_MS + 3000 : 3000)
        expect(listener).toBeDefined()
        expect(lock.port).toBeGreaterThan(0)
        expect(lock.port).toBe(listener?.port ?? 0)
        if (taken !== null) expect(lock.port).not.toBe(taken.port)
        expect(listener?.hostname).toBe("127.0.0.1")
        const base = `http://127.0.0.1:${lock.port}`
        const pair = await fetch(`${base}/api/pair`, {
          method: "POST",
          headers: { origin: base, "x-qualitylayer-token": lock.token },
          body: JSON.stringify({ remember: false }),
        })
        expect(pair.status).toBe(200)
        const { code } = (await pair.json()) as { code: string }
        expect(typeof code).toBe("string")
        const redeemed = await fetch(`${base}/pair/${code}`, { redirect: "manual" })
        expect(redeemed.status).toBe(302)
        const cookie = redeemed.headers.get("set-cookie")?.split(";")[0]
        expect(cookie).toBeDefined()
        const authorized = await fetch(`${base}/api/viewers`, {
          headers: { origin: base, cookie: cookie as string },
        })
        expect(authorized.status).toBe(200)
        expect(await authorized.json()).toMatchObject({ ok: true, tabs: 0 })
        const wrongOrigin = await fetch(`${base}/api/viewers`, {
          headers: { origin: "http://127.0.0.1:1", cookie: cookie as string },
        })
        expect(wrongOrigin.status).toBe(403)
        expect(await wrongOrigin.text()).toBe("foreign origin")
        const unpaired = await fetch(`${base}/api/viewers`, { headers: { origin: base } })
        expect(unpaired.status).toBe(401)
        await ctx.fs.remove(lockPath(ctx))
        const result = await serving
        expect(result).toEqual({ ok: true, data: { url: cockpitUrl(lock) } })
        expect(await readLock(ctx)).toBeNull()
        await expect(
          fetch(`${base}/api/viewers`, { signal: AbortSignal.timeout(1000) }),
        ).rejects.toThrow()
      } finally {
        capture.mockRestore()
        await ctx.fs.remove(lockPath(ctx))
        try {
          await serving
        } finally {
          await listener?.stop(true)
          await taken?.stop(true)
          await rm(root, { recursive: true, force: true })
        }
      }
    },
  )
