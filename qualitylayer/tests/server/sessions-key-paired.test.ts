import { afterEach, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { readConfig } from "../../src/core/config.ts"
import { realCtx } from "../../src/ctx.ts"
import { sessionAuthority } from "../../src/server/guard.ts"
import { createHandler } from "../../src/server/serve.ts"
import {
  loadSessions,
  REMEMBER_SECONDS,
  Sessions,
  sessionCookieName,
} from "../../src/server/sessions.ts"
import { Hub } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"

const token = "session-authority-key"
const base = "http://127.0.0.1:41997"
const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "ql-session-authority-"))
  roots.push(root)
  const ctx = realCtx({ cwd: root, env: { HOME: root, QUALITYLAYER_HOME: join(root, "ql") } })
  let now = Date.now()
  ctx.clock = { ...ctx.clock, now: () => now }
  const sessions = new Sessions(ctx)
  const guard = { token, port: 41997, sessions }
  const hub = new Hub()
  const handle = createHandler(admitted(ctx), guard, hub)
  const request = (
    path: string,
    headers: Record<string, string> = {},
    method = "POST",
    body = "{}",
  ) =>
    new Request(`${base}${path}`, {
      method,
      headers: { host: "127.0.0.1:41997", origin: base, ...headers },
      ...(method === "GET" ? {} : { body }),
    })
  const cookie = (response: Response) =>
    (response.headers.get("set-cookie") ?? "").split(";")[0] ?? ""
  return {
    ctx,
    sessions,
    guard,
    handle,
    request,
    cookie,
    advance: (ms: number) => {
      now += ms
    },
  }
}

test("authority survives redemption, persistence and reuse, and ends on expiry or revocation", async () => {
  const f = await fixture()
  const redeemed = f.sessions.redeem(await f.sessions.pair(true, true))
  expect(redeemed).toEqual({ remember: true, keyPaired: true })
  const id = await f.sessions.start(redeemed?.keyPaired)
  const authority = { keyPaired: true, expiresAt: f.ctx.clock.now() + REMEMBER_SECONDS * 1000 }
  expect(f.sessions.authority(id)).toEqual(authority)
  const proof = f.sessions.authorityProof(id)
  if (!proof) throw new Error("Fixture authority proof missing")
  expect(f.sessions.proofAuthority(proof)).toEqual(authority)
  const restored = await loadSessions(f.ctx)
  restored.bindServer(token)
  expect(restored.proofAuthority(proof)).toEqual(authority)
  expect(restored.authority(id)).toEqual(authority)
  const request = f.request("/api/config", { cookie: `${sessionCookieName(token)}=${id}` })
  expect(sessionAuthority(request, { ...f.guard, sessions: restored })).toEqual({
    id,
    ...authority,
  })
  f.advance(REMEMBER_SECONDS * 1000)
  expect(restored.proofAuthority(proof)).toBeNull()
  expect(restored.authority(id)).toBeNull()
  expect(sessionAuthority(request, { ...f.guard, sessions: restored })).toBeNull()
  const fresh = await restored.start(true)
  const freshProof = restored.authorityProof(fresh)
  await restored.forget()
  expect(restored.authority(fresh)).toBeNull()
  expect(restored.proofAuthority(freshProof ?? "")).toBeNull()
})

test("old persisted sessions have no key authority", async () => {
  const f = await fixture()
  const id = "legacy-id"
  await f.ctx.fs.mkdir(f.ctx.home)
  await f.ctx.fs.writeFile(
    join(f.ctx.home, "cockpit.sessions"),
    JSON.stringify([
      { hash: createHash("sha256").update(id).digest("hex"), at: f.ctx.clock.now() },
    ]),
  )
  expect((await loadSessions(f.ctx)).authority(id)).toEqual({
    keyPaired: false,
    expiresAt: f.ctx.clock.now() + REMEMBER_SECONDS * 1000,
  })
})

test("local links survive time, reuse and restart with their original authority", async () => {
  const f = await fixture()
  const code = await f.sessions.pair(false, true)
  f.advance(365 * 24 * 60 * 60 * 1000)
  expect(f.sessions.redeem(code)).toEqual({ remember: false, keyPaired: true })
  expect(f.sessions.redeem(code)).toEqual({ remember: false, keyPaired: true })
  const restored = await loadSessions(f.ctx)
  restored.bindServer(token)
  expect(restored.redeem(code)).toEqual({ remember: false, keyPaired: true })
  expect(await restored.pair(false, true)).toBe(code)
  expect(await restored.pair(false)).not.toBe(code)
  const many = await Promise.all(Array.from({ length: 25 }, () => restored.pair(true)))
  expect(new Set(many).size).toBe(1)
  const stored = JSON.parse(await f.ctx.fs.readFile(join(f.ctx.home, "cockpit.pairings")))
  expect(stored).toHaveLength(3)
  const mode = await f.ctx.fs.stat?.(join(f.ctx.home, "cockpit.pairings"))
  expect((mode?.mode ?? 0) & 0o777).toBe(0o600)
  await restored.forget()
  expect(restored.redeem(code)).toBeNull()
  expect((await loadSessions(f.ctx)).redeem(code)).toBeNull()
})

test("a local link cannot grant access under a different server identity", async () => {
  const f = await fixture()
  const code = await f.sessions.pair(false, true)
  const proof = f.sessions.authorityProof(await f.sessions.start(true))
  const restored = await loadSessions(f.ctx)
  restored.bindServer("different-server-key")
  expect(restored.redeem(code)).toBeNull()
  expect(restored.proofAuthority(proof ?? "")).toBeNull()
})

test("old bootstrap URLs return to the App rather than an expiry error", async () => {
  const f = await fixture()
  const response = await f.handle(f.request("/pair/unknown-local-code?in=browser", {}, "GET"))
  expect(response.status).toBe(302)
  expect(response.headers.get("location")).toBe("/?in=browser")
  expect(response.headers.get("set-cookie")).toBeNull()
  expect(await response.text()).toBe("")
})

test("authority subscribers observe revocation and bounded eviction without polling", async () => {
  const f = await fixture()
  const first = await f.sessions.start()
  let notifications = 0
  const unsubscribe = f.sessions.subscribe(() => {
    notifications++
  })
  await f.sessions.reuse(first, true)
  expect(notifications).toBe(1)
  expect(f.sessions.authority(first)?.keyPaired).toBe(true)
  await f.sessions.reuse(first)
  expect(notifications).toBe(1)
  for (let index = 0; index < 50; index++) await f.sessions.start()
  expect(f.sessions.authority(first)).toBeNull()
  expect(notifications).toBe(51)
  await f.sessions.forget()
  expect(notifications).toBe(52)
  unsubscribe()
  await f.sessions.start()
  expect(notifications).toBe(52)
})

test("only the matching header mints proof; query, cookies and client flags cannot", async () => {
  const f = await fixture()
  const mint = async (path: string, headers: Record<string, string>) => {
    const response = await f.handle(
      f.request(path, headers, "POST", JSON.stringify({ keyPaired: true })),
    )
    expect(response.status).toBe(200)
    const { code } = (await response.json()) as { code: string }
    const paired = await f.handle(f.request(`/pair/${code}?keyPaired=true`, {}, "GET"))
    expect(paired.status).toBe(302)
    const cookie = f.cookie(paired)
    const authority = sessionAuthority(f.request("/api/config", { cookie }), f.guard)
    return { cookie, authority }
  }
  const key = await mint("/api/pair", { "x-qualitylayer-token": token })
  expect(key.authority?.keyPaired).toBe(true)
  expect((await mint("/api/pair", { cookie: key.cookie })).authority?.keyPaired).toBe(false)
  // A token in the URL opens nothing, with or without an empty header.
  for (const headers of [{}, { "x-qualitylayer-token": "" }] as Record<string, string>[]) {
    const byQuery = await f.handle(
      f.request(`/api/pair?token=${token}`, headers, "POST", JSON.stringify({ keyPaired: true })),
    )
    expect(byQuery.status).toBe(401)
  }
  const refused = await f.handle(
    f.request(`/api/pair?token=${token}`, { "x-qualitylayer-token": "wrong" }),
  )
  expect(refused.status).toBe(401)
  expect(
    sessionAuthority(
      f.request(`/api/config?token=${token}`, { "x-qualitylayer-token": token }),
      f.guard,
    ),
  ).toBeNull()
})

test("direct sessions and reused cookies retain proof; fresh key pairing upgrades an old cookie", async () => {
  const f = await fixture()
  const direct = await f.handle(f.request("/api/session", { "x-qualitylayer-token": token }))
  const keyCookie = f.cookie(direct)
  expect(
    sessionAuthority(f.request("/api/config", { cookie: keyCookie }), f.guard)?.keyPaired,
  ).toBe(true)
  const reuse = await f.handle(f.request("/api/session", { cookie: keyCookie }))
  expect(f.cookie(reuse)).toBe(keyCookie)
  expect(
    sessionAuthority(f.request("/api/config", { cookie: keyCookie }), f.guard)?.keyPaired,
  ).toBe(true)
  const watcher = await f.handle(f.request(`/pair/${await f.sessions.pair(false)}`, {}, "GET"))
  const watcherCookie = f.cookie(watcher)
  expect(
    sessionAuthority(f.request("/api/config", { cookie: watcherCookie }), f.guard)?.keyPaired,
  ).toBe(false)
  // Asking for its session again gives a watcher's page nothing it did not have.
  const again = await f.handle(f.request("/api/session", { cookie: watcherCookie }))
  expect(f.cookie(again)).toBe(watcherCookie)
  expect(
    sessionAuthority(f.request("/api/config", { cookie: watcherCookie }), f.guard)?.keyPaired,
  ).toBe(false)
  const code = await f.sessions.pair(false, true)
  const promoted = await f.handle(f.request(`/pair/${code}`, { cookie: watcherCookie }, "GET"))
  expect(f.cookie(promoted)).toBe(watcherCookie)
  expect(
    sessionAuthority(f.request("/api/config", { cookie: watcherCookie }), f.guard)?.keyPaired,
  ).toBe(true)
  const plainCode = await f.sessions.pair(false)
  const kept = await f.handle(f.request(`/pair/${plainCode}`, { cookie: keyCookie }, "GET"))
  expect(f.cookie(kept)).toBe(keyCookie)
  expect((await loadSessions(f.ctx)).authority(keyCookie.split("=")[1] ?? "")?.keyPaired).toBe(true)
})

test("Watch pull requests changes only through a key-paired page: a watcher's page is refused, on or off", async () => {
  const f = await fixture()
  const direct = await f.handle(f.request("/api/session", { "x-qualitylayer-token": token }))
  const keyCookie = f.cookie(direct)
  const watcher = await f.handle(f.request(`/pair/${await f.sessions.pair(false)}`, {}, "GET"))
  const watcherCookie = f.cookie(watcher)
  const put = (cookie: string, watch: boolean) =>
    f.handle(
      f.request("/api/config", { cookie }, "PUT", JSON.stringify({ pullRequests: { watch } })),
    )
  for (const watch of [true, false]) {
    const refused = await put(watcherCookie, watch)
    expect(refused.status).toBe(403)
  }
  expect((await readConfig(f.ctx)).pullRequests.watch).toBe(true)
  expect((await put(keyCookie, false)).status).toBe(200)
  expect((await readConfig(f.ctx)).pullRequests.watch).toBe(false)
  // An ordinary switch is this computer's too: the App changes it, the watcher's page does not.
  for (const [cookie, status] of [
    [watcherCookie, 403],
    [keyCookie, 200],
  ] as const) {
    const editor = await f.handle(
      f.request("/api/config", { cookie }, "PUT", JSON.stringify({ editor: "zed" })),
    )
    expect(editor.status).toBe(status)
  }
})
