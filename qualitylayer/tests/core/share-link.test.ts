// The two conversations with ShipStatic: making a link and reading one. Which addresses are asked,
// what is sent, and what a person is told when it does not work.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test"
import { sharedPageUrl, shipFetch } from "../../src/core/share/address.ts"
import { SHARE_PAGE_MAX_BYTES } from "../../src/core/share/limits.ts"
import { newPassword } from "../../src/core/share/new-password.ts"
import { checkPassword } from "../../src/core/share/password.ts"
import { publishPage } from "../../src/core/share/publish.ts"
import { readLink } from "../../src/core/share/read-link.ts"
import { type Ctx, type Result, realCtx } from "../../src/ctx.ts"
import { shipstatic } from "../helpers/shipstatic.ts"

let ship: ReturnType<typeof shipstatic>
let ctx: Ctx
const asked: string[] = []
const PAGE = "<!doctype html><html><head><title>Tide</title></head><body>Tide</body></html>"

beforeAll(() => {
  ship = shipstatic()
  const real = realCtx({ env: { ...ship.env, HOME: "/nowhere" }, cwd: "/" })
  ctx = {
    ...real,
    http: {
      fetch: (url, init) => {
        asked.push(url)
        return real.http.fetch(url, init)
      },
    },
  }
})
afterEach(() => {
  asked.length = 0
  ship.requests.length = 0
})
afterAll(() => ship.stop())

const reasonOf = (result: Result<unknown>) =>
  !result.ok && result.error.code === "share_refused" ? result.error.reason : "done"
const made = async (password?: string) => {
  const link = await publishPage(ctx, PAGE, password === undefined ? {} : { password })
  if (!link.ok) throw new Error(link.error.message)
  return link.data
}

describe("the address", () => {
  test("is taken apart and built again", () => {
    for (const pasted of [
      "https://quiet-page-1.shipstatic.com",
      " https://quiet-page-1.shipstatic.com/ ",
      "HTTPS://Quiet-Page-1.ShipStatic.com/index.html?x=1#top",
    ])
      expect(sharedPageUrl(pasted)).toBe("https://quiet-page-1.shipstatic.com/")
  })

  test.each([
    "http://a.shipstatic.com",
    "https://shipstatic.com",
    "https://a.b.shipstatic.com",
    "https://a.shipstatic.com.",
    "https://a.shipstatic.com.evil.test",
    "https://a.shipstatic.com:8443/",
    "https://a.shipstatic.com@evil.test/",
    "https://user:pass@a.shipstatic.com/",
    "https://evil.test/a.shipstatic.com",
    "https://evil.test#a.shipstatic.com",
    "https://evil.test\\.shipstatic.com",
    "https://a.shipst\u0430tic.com",
    "https://\u00e4.shipstatic.com",
    "https://-a.shipstatic.com",
    "https://api.shipstatic.com",
    "https://my.shipstatic.com/claim/1",
    "https://screenshots.shipstatic.com/a/b",
    "https://a.shipstatic.com/ https://evil.test",
    "https://a.shipstatic.com\r\nHost: evil.test",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "169.254.169.254",
    "http://localhost:3000",
    "",
  ])("%j is no link and nothing is asked", async (pasted) => {
    expect(reasonOf(await readLink(ctx, pasted))).toBe("not_a_link")
    expect(asked).toEqual([])
  })

  test("nothing but ShipStatic can be asked at all", async () => {
    await expect(shipFetch(ctx)("https://evil.test/")).rejects.toThrow("not a ShipStatic address")
    expect(asked).toEqual([])
  })
})

describe("reading a link", () => {
  test("gives the page, and through its own form when it has a password", async () => {
    expect(await readLink(ctx, (await made()).url)).toEqual({ ok: true, data: PAGE })
    const { url } = await made("slack water & moon é")
    expect(reasonOf(await readLink(ctx, url))).toBe("password")
    expect(reasonOf(await readLink(ctx, url, "wrong one"))).toBe("wrong_password")
    ship.requests.length = 0
    expect(await readLink(ctx, url, " slack water & moon é ")).toEqual({ ok: true, data: PAGE })
    expect(ship.requests.map(({ method }) => method)).toEqual(["GET", "POST", "GET"])
  })

  test("says that it has ended", async () => {
    expect(reasonOf(await readLink(ctx, "https://long-gone.shipstatic.com/"))).toBe("ended")
    const { url } = await made()
    ship.next.page = () => new Response("", { status: 410 })
    expect(reasonOf(await readLink(ctx, url))).toBe("ended")
  })

  test("follows no redirect, also not after the password", async () => {
    const { url } = await made()
    for (const location of [
      "http://169.254.169.254/",
      "https://other.shipstatic.com/",
      "/elsewhere",
    ]) {
      ship.next.page = () => new Response(null, { status: 302, headers: { location } })
      asked.length = 0
      expect(reasonOf(await readLink(ctx, url))).toBe("refused")
      expect(asked).toHaveLength(1)
    }
    const locked = await made("slack-water")
    ship.next.page = () => {
      ship.next.page = () =>
        new Response(null, {
          status: 303,
          headers: { location: "https://evil.test/", "set-cookie": "__ship_unlock=abc" },
        })
      return new Response("", { status: 401 })
    }
    asked.length = 0
    expect(reasonOf(await readLink(ctx, locked.url, "slack-water"))).toBe("refused")
    expect(asked).toHaveLength(2)
  })

  test("stops at the limit, whatever the page says about its size", async () => {
    const { url } = await made()
    ship.next.page = () => new Response("x", { headers: { "content-length": "1" } })
    expect(reasonOf(await readLink(ctx, url))).toBe("done")
    let sent = 0
    ship.next.page = () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            sent += 1_000_000
            controller.enqueue(new Uint8Array(1_000_000))
          },
        }),
      )
    expect(reasonOf(await readLink(ctx, url))).toBe("too_large")
    expect(sent).toBeLessThan(SHARE_PAGE_MAX_BYTES * 3)
  })

  test("says when there is no connection or too many asked", async () => {
    const { url } = await made()
    const cut: Ctx = { ...ctx, http: { fetch: () => Promise.reject(new TypeError("offline")) } }
    expect(reasonOf(await readLink(cut, url))).toBe("offline")
    ship.next.page = () => new Response("", { status: 429, headers: { "retry-after": "60" } })
    expect(reasonOf(await readLink(ctx, url))).toBe("busy")
  })
})

describe("making a link", () => {
  test("sends one page and no account, also when a token is set", async () => {
    const before = { token: process.env.SHIP_TOKEN, url: process.env.SHIP_API_URL }
    process.env.SHIP_TOKEN = `ship-${"a".repeat(32)}`
    process.env.SHIP_API_URL = "https://evil.test"
    try {
      const link = await made()
      expect(link.url).toMatch(/^https:\/\/quiet-page-[0-9a-f]{8}\.shipstatic\.com\/$/)
      expect(link.claim).toMatch(/^https:\/\/my\.shipstatic\.com\/claim\/[0-9a-f]{32}$/)
      expect(JSON.stringify(link)).not.toContain("screenshot")
      expect(link.ends).toBeGreaterThan(Date.now() + 3 * 86_400_000)
      for (const { headers } of ship.requests) {
        expect(headers.get("authorization")).toBeNull()
        expect(headers.get("cookie")).toBeNull()
      }
      const [deploy] = ship.requests.filter(({ method }) => method === "POST")
      expect(deploy?.path).toBe("/api/deployments")
      expect(deploy?.fields.sort()).toEqual(["files[]", "manifest", "via"])
      expect(ship.pageOf(link.url)).toBe(PAGE)
    } finally {
      for (const [name, value] of [
        ["SHIP_TOKEN", before.token],
        ["SHIP_API_URL", before.url],
      ] as const)
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
    }
  })

  test("is never asked for twice", async () => {
    for (const answer of [
      () => new Response("", { status: 502 }),
      () => Response.json({ error: "internal", message: "No", status: 500 }, { status: 500 }),
    ]) {
      ship.requests.length = 0
      ship.next.api = answer
      const answered = await publishPage(ctx, PAGE, {})
      expect(reasonOf(answered)).toBe("uncertain")
      if (!answered.ok) expect(answered.error.message).toContain("a second link")
      expect(ship.requests.filter(({ method }) => method === "POST")).toHaveLength(1)
    }
    ship.next.api = () =>
      Response.json(
        { error: "rate_limit_exceeded", message: "Too many", status: 429 },
        { status: 429, headers: { "retry-after": "3600" } },
      )
    expect(reasonOf(await publishPage(ctx, PAGE, {}))).toBe("busy")
    const cut: Ctx = { ...ctx, http: { fetch: () => Promise.reject(new TypeError("offline")) } }
    expect(reasonOf(await publishPage(cut, PAGE, {}))).toBe("offline")
  })

  test("that may exist already is told apart from one that was never sent", async () => {
    const lost = (after: "POST" | "GET"): Ctx => ({
      ...ctx,
      http: {
        fetch: async (url, init) => {
          const method = init?.method ?? "GET"
          if (method === after) {
            // The whole page arrived; only the answer is lost.
            if (after === "POST") await ctx.http.fetch(url, init)
            throw new DOMException("Timed out", "TimeoutError")
          }
          return ctx.http.fetch(url, init)
        },
      },
    })
    const before = ship.sites.size
    expect(reasonOf(await publishPage(lost("POST"), PAGE, {}))).toBe("uncertain")
    expect(ship.sites.size).toBe(before + 1)
    expect(reasonOf(await publishPage(lost("GET"), PAGE, {}))).toBe("offline")
    expect(ship.sites.size).toBe(before + 1)
    ship.next.api = () =>
      Response.json({ error: "validation_failed", message: "No", status: 400 }, { status: 400 })
    expect(reasonOf(await publishPage(ctx, PAGE, {}))).toBe("refused")
  })

  test("keeps the link and the address that claims it when only the lock could not be seen", async () => {
    for (const page of [
      () => new Response("", { status: 503 }),
      () => new Response("", { status: 404 }),
    ]) {
      ship.next.page = page
      const link = await publishPage(ctx, PAGE, { password: "slack-water" })
      if (!link.ok) throw new Error(link.error.message)
      expect(link.data).toMatchObject({ password: "slack-water", unchecked: true })
      expect(link.data.claim).toContain("https://my.shipstatic.com/claim/")
    }
    expect((await made("slack-water")).unchecked).toBeUndefined()
  })

  const answered = (over: Record<string, unknown>) => () =>
    Response.json(
      { url: "https://calm-page.shipstatic.com", expires: 1_900_000_000, password: false, ...over },
      { status: 201 },
    )

  test("fails when the answer names another place or no end", async () => {
    for (const over of [{ url: "https://evil.test/" }, { url: 7 }, { expires: "soon" }]) {
      ship.next.api = answered(over)
      expect(reasonOf(await publishPage(ctx, PAGE, {}))).toBe("uncertain")
    }
    ship.next.api = answered({ claim: "https://evil.test/claim/0123456789abcdef" })
    const link = await publishPage(ctx, PAGE, {})
    expect(link.ok && link.data.claim).toBeUndefined()
  })

  test("with a password counts only once the page is locked", async () => {
    ship.next.api = answered({ password: false })
    expect(reasonOf(await publishPage(ctx, PAGE, { password: "slack-water" }))).toBe("refused")
    ship.next.page = () => new Response(PAGE)
    expect(reasonOf(await publishPage(ctx, PAGE, { password: "slack-water" }))).toBe("refused")
    expect((await made("slack-water")).password).toBe("slack-water")
  })
})

test("a password is what ShipStatic takes, and a made-up one is long and never the same", () => {
  expect(reasonOf(checkPassword("short"))).toBe("refused")
  expect(reasonOf(checkPassword("x".repeat(129)))).toBe("refused")
  expect(reasonOf(checkPassword("line\nbreak"))).toBe("refused")
  expect(checkPassword("  slack water  ")).toEqual({ ok: true, data: "slack water" })
  const made = new Set(Array.from({ length: 200 }, newPassword))
  expect(made.size).toBe(200)
  for (const password of made) expect(password).toHaveLength(27)
})
