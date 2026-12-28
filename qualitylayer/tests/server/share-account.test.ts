// The person's own ShipStatic key, the list of all links and their deletion, through the App's server
// and against a stand-in that answers as ShipStatic does.

import { afterAll, afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { projectRuntimeDir } from "../../src/core/paths.ts"
import { textFile } from "../../src/core/share/bundle.ts"
import { readBundle } from "../../src/core/share/bundle-read.ts"
import type { Gathered } from "../../src/core/share/gather.ts"
import { foundKeys, packedTexts } from "../../src/core/share/keys.ts"
import type { SharedLink, SharedLinks, ShareState } from "../../src/core/share/types.ts"
import type { Ctx } from "../../src/ctx.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Hub } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"
import { page, person } from "../helpers/shareWorld.ts"
import { shipstatic } from "../helpers/shipstatic.ts"
import { cleanWorlds, type World } from "../helpers/stopWorld.ts"

const TOKEN = "share-account-token-share-account"
const PORT = 41988
const BASE = `http://127.0.0.1:${PORT}`

/** The same world with a clock that never waits: a sleep only moves it on. */
function hurried(ctx: Ctx): { ctx: Ctx; slept: number[] } {
  let ahead = 0
  const slept: number[] = []
  const clock = {
    now: () => ctx.clock.now() + ahead,
    sleep: async (ms: number) => {
      slept.push(ms)
      ahead += ms
    },
  }
  return { ctx: { ...ctx, clock }, slept }
}

let ship: ReturnType<typeof shipstatic>
let w: World
let slept: number[]

beforeEach(async () => {
  ship = shipstatic()
  const made = await person(ship)
  const fast = hurried(made.ctx)
  slept = fast.slept
  w = { ...made, ctx: fast.ctx }
  await draw("tide", "High water")
})
afterEach(() => ship.stop())
afterAll(cleanWorlds)

async function draw(name: string, words: string) {
  await mkdir(join(w.cwd, "docs/artifacts"), { recursive: true })
  await writeFile(join(w.cwd, `docs/artifacts/${name}.html`), page(words))
}

type Refused = { error?: { code: string; reason?: string; message: string; retryAfter?: number } }
async function call<T>(method: string, path: string, body?: unknown, token = TOKEN) {
  const handle = createHandler(admitted(w.ctx), { port: PORT, token: TOKEN }, new Hub(), {})
  const response = await handle(
    new Request(`${BASE}${path}`, {
      method,
      headers: { host: `127.0.0.1:${PORT}`, origin: BASE, "x-qualitylayer-token": token },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  )
  const text = await response.text()
  return {
    status: response.status,
    text,
    json: (text.startsWith("{") ? JSON.parse(text) : {}) as T & Refused,
  }
}

const KEY = "/api/share/key"
const LINKS = "/api/share/links"
const saveKey = () => call<{ key: string }>("PUT", KEY, { key: ship.key })
const sharePath = (name = "tide") =>
  `/api/projects/${encodeURIComponent(w.repo.id)}/artifacts/${encodeURIComponent(`docs/artifacts/${name}.html`)}/share`
async function share(asked: object = {}, name = "tide") {
  const { json } = await call<ShareState>("POST", sharePath(name), asked)
  if (!json.link) throw new Error(JSON.stringify(json.error))
  return json as typeof json & { link: NonNullable<ShareState["link"]> }
}
const idOf = (url: string) => new URL(url).hostname.split(".")[0] ?? ""
const list = async (query = "") => (await call<SharedLinks>("GET", `${LINKS}${query}`)).json
const remove = (id: string, more: object = {}) =>
  call<{ gone: boolean }>("POST", `${LINKS}/delete`, { id, ...more })
const refuses = (status: number, error: string) => () =>
  Response.json({ error, message: `no ${ship.key}`, status }, { status })

const UNANSWERED = [
  new TypeError("fetch failed"),
  new DOMException("Timed out after 20000ms", "TimeoutError"),
]
/** The same call while nothing on the network answers. */
async function unanswered<T>(cause: Error, run: () => Promise<T>): Promise<T> {
  const online = w
  w = { ...w, ctx: { ...w.ctx, http: { fetch: () => Promise.reject(cause) } } }
  return run().finally(() => {
    w = online
  })
}

test("a key is tried before it is saved, kept for its owner alone and never shown whole", async () => {
  expect((await call("GET", KEY)).json).toMatchObject({ key: null, noEnd: 0 })
  const file = join(w.ctx.home, "shipstatic.json")
  const saved = await saveKey()
  expect(saved.json.key).toBe(`••••••••••••${ship.key.slice(-4)}`)
  if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o600)

  const wrong = `ship-${"0".repeat(32)}`
  const refused = await call("PUT", KEY, { key: wrong })
  expect(refused.json.error).toMatchObject({ code: "share_refused", reason: "key" })
  expect(await readFile(file, "utf8")).toContain(ship.key)
  expect((await call("PUT", KEY, { key: "ship-short" })).json.error?.reason).toBe("key")
  expect((await call("POST", `${KEY}/test`)).json).toMatchObject({ key: saved.json.key })

  for (const answer of [saved, refused, await call("GET", KEY), await call("POST", `${KEY}/test`)])
    for (const secret of [ship.key, wrong]) expect(answer.text).not.toContain(secret)
  expect((await call("DELETE", KEY)).json).toMatchObject({ key: null })
  expect(existsSync(file)).toBe(false)
})

test("a key nobody could ask about is not saved, and no error repeats it", async () => {
  for (const [answer, reason] of [
    [refuses(500, "internal_server_error"), "offline"],
    [refuses(403, "forbidden"), "refused"],
  ] as const) {
    ship.next.api = answer
    const { json, text } = await saveKey()
    expect(json.error?.reason).toBe(reason)
    expect(text).not.toContain(ship.key)
  }
  for (const cause of UNANSWERED)
    expect((await unanswered(cause, saveKey)).json.error?.reason).toBe("offline")
  expect((await call("GET", KEY)).json).toMatchObject({ key: null })
})

test("without a key a link is made as before and cannot be deleted", async () => {
  const { link, key } = await share()
  expect(key).toBe(false)
  expect(link.deletable).toBeUndefined()
  expect(link.ends).toBeGreaterThan(Date.now())
  const sent = ship.requests.at(-1)
  expect(sent?.headers.has("authorization")).toBe(false)
  expect(sent?.fields).not.toContain("labels")
  expect((await call("POST", sharePath(), { days: 30 })).json.error?.reason).toBe("key")
  await saveKey()
  expect((await remove(idOf(link.url))).json.error?.message).toContain("ends by itself")
})

test("with a key the person chooses the end, and nothing but a label is said about the page", async () => {
  await saveKey()
  const day = 86_400_000
  for (const [asked, days] of [
    [{}, 7],
    [{ days: 30 }, 30],
  ] as const) {
    const { link } = await share(asked)
    expect(Math.round(((link.ends ?? 0) - Date.now()) / day)).toBe(days)
    expect(link.deletable).toBe(true)
  }
  const kept = await share({ days: null, password: "slack-water-1" })
  expect(kept).toMatchObject({ key: true, earlier: 2, link: { ends: null } })
  expect(ship.account.held.at(-1)).toMatchObject({ labels: ["qualitylayer"], expires: null })
  expect(ship.requests.at(-2)?.fields.sort()).toEqual(
    ["files[]", "labels", "manifest", "password", "via"].sort(),
  )
  for (const days of [0, 366, 1.5, -1])
    expect((await call("POST", sharePath(), { days })).json.error?.reason).toBe("refused")
  expect((await call("POST", sharePath(), { days: "7" })).status).toBe(400)
})

test("a page keeps every link that works, and each is listed with what is known of it", async () => {
  await saveKey()
  const first = await share({ days: null })
  await draw("tide", "Low water")
  const second = await share({ password: "slack-water-2" })
  await draw("ebb", "Ebb")
  const other = await share({}, "ebb")
  const { links, total, matched } = await list()
  expect(links.map(({ id }) => id)).toEqual(
    [other, second, first].map(({ link }) => idOf(link.url)),
  )
  expect(total).toEqual({ links: 3, pages: 2 })
  expect(matched).toEqual(total)
  expect(links[1]).toMatchObject({
    ...{ title: "Tide", kind: "artifact", round: 2, pages: 1, projectId: w.repo.id },
    ...{ locked: true, passwordKnown: true, deletable: true, page: links[2]?.page },
  })
  expect(JSON.stringify(links)).not.toContain("slack-water-2")
  const password = await call("GET", `${LINKS}/password?id=${idOf(second.link.url)}`)
  expect(password.json).toMatchObject({ password: "slack-water-2" })
  expect(
    (await call("GET", `${LINKS}/password?id=${idOf(first.link.url)}`)).json.error?.reason,
  ).toBe("not_here")

  expect((await list("?show=tidy")).links.map(({ id }) => id)).toEqual([idOf(first.link.url)])
  expect((await list("?query=version%202")).matched).toEqual({ links: 1, pages: 1 })
  expect((await list("?size=1&page=1")).links).toHaveLength(2)
  expect((await call("GET", `${LINKS}?show=nothing`)).status).toBe(400)
  const changed = await call<{ changed: string[] }>(
    "GET",
    `${LINKS}/changed?of=${encodeURIComponent(links[1]?.page ?? "")}&of=nowhere/x`,
  )
  expect(changed.json.changed).toEqual([idOf(first.link.url)])
})

test("a deleted link is gone only once its address no longer opens", async () => {
  await saveKey()
  const { link } = await share({ password: "slack-water-3" })
  const id = idOf(link.url)
  ship.account.set.deletes = "later"
  expect((await remove(id)).json).toMatchObject({ gone: false })
  expect((await list()).links).toMatchObject([{ id, deleting: true }])
  const card = await call<ShareState>("GET", sharePath())
  expect(card.json).toMatchObject({ link: null, earlier: 0 })
  expect((await remove(id)).json).toMatchObject({ gone: false })
  ship.account.finish(`${id}.shipstatic.com`)
  expect((await remove(id)).json).toMatchObject({ gone: true })
  expect((await list()).links).toEqual([])
  expect((await remove(id)).json.error?.reason).toBe(undefined)
})

/** Nothing at a page's address answers, while ShipStatic's API does. */
async function addressSilent<T>(run: () => Promise<T>, onLook: (ms: number) => void = () => {}) {
  const online = w
  const waits: number[] = []
  const timeout = spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    waits.push(ms)
    return new AbortController().signal
  })
  const { fetch } = w.ctx.http
  const http = {
    fetch: (url: string, init?: RequestInit) => {
      if (url.includes("/api/")) return fetch(url, init)
      onLook(waits.at(-1) ?? 0)
      return Promise.reject(new DOMException("Timed out", "TimeoutError"))
    },
  }
  w = { ...w, ctx: { ...w.ctx, http } }
  return run().finally(() => {
    timeout.mockRestore()
    w = online
  })
}

test("only an address that was seen closed counts as deleted, also after a restart", async () => {
  await saveKey()
  const id = idOf((await share()).link.url)
  ship.account.set.deletes = "later"
  expect((await remove(id)).json).toMatchObject({ gone: false })
  // The account has forgotten it, and nobody can say what its address shows.
  ship.account.held.length = 0
  const again = await addressSilent(() => remove(id, { several: true }))
  expect(again.json).toMatchObject({ gone: false })
  expect((await list()).links).toMatchObject([{ id, deleting: true }])
  // The card of the page still knows it, beside the link that takes its place.
  const { link } = await share()
  expect((await call<ShareState>("GET", sharePath())).json).toMatchObject({
    ...{ deleting: [id], earlier: 0, link: { url: link.url } },
  })
  ship.sites.clear()
  for (const each of [idOf(link.url), id])
    expect((await remove(each)).json).toMatchObject({ gone: true })
  expect((await list()).links).toEqual([])
})

test("no look at an address lasts longer than the time that is left", async () => {
  await saveKey()
  for (const [more, budget] of [
    [{ several: true }, 3000],
    [{}, 15_000],
  ] as const) {
    const id = idOf((await share()).link.url)
    const began = w.ctx.clock.now()
    const looks: number[] = []
    const { json } = await addressSilent(
      () => remove(id, more),
      (ms) => {
        looks.push(ms)
        void w.ctx.clock.sleep(ms)
      },
    )
    expect(json).toMatchObject({ gone: false })
    expect(looks[0]).toBeLessThanOrEqual(budget)
    expect(w.ctx.clock.now() - began).toBeLessThan(budget + 1000)
  }
})

test("a link of another computer stays in sight until its address is closed", async () => {
  await saveKey()
  const { url } = (await share({ days: 30 })).link
  const id = idOf(url)
  // As on another computer: the account has the link, and no record here names it.
  await rm(join(projectRuntimeDir(w.ctx, w.repo.id), "sharing.json"))
  ship.account.set.deletes = "later"
  expect((await remove(id)).json).toMatchObject({ gone: false })
  ship.account.held.length = 0
  expect((await list()).links).toMatchObject([{ id, far: true, deleting: true }])
  expect((await call<{ links: SharedLink[] }>("GET", `${LINKS}/far`)).json.links).toEqual([])
  expect((await remove(id)).json).toMatchObject({ gone: false })
  ship.sites.clear()
  expect((await remove(id)).json).toMatchObject({ gone: true })
  expect((await list()).links).toEqual([])
})

test("two first shares of one page at the same time are one history", async () => {
  await saveKey()
  // The second starts while the first one's page is on its way.
  const { fetch } = w.ctx.http
  let second: ReturnType<typeof share> | undefined
  const http = {
    fetch: async (url: string, init?: RequestInit) => {
      if (init?.method === "POST" && second === undefined) {
        second = share()
        await Promise.race([second, Bun.sleep(300)])
      }
      return fetch(url, init)
    },
  }
  w = { ...w, ctx: { ...w.ctx, http } }
  const first = await share()
  const made = [first, await second].filter((each) => each !== undefined)
  const lineages = await Promise.all(
    made.map(async ({ link }) => {
      const read = await readBundle(ship.pageOf(link.url))
      return read.ok ? read.data.bundle?.lineage : undefined
    }),
  )
  expect(new Set(lineages.map((lineage) => lineage?.id)).size).toBe(1)
  expect(new Set(lineages.map((lineage) => lineage?.revision)).size).toBe(1)
  expect((await list()).links).toHaveLength(2)
})

test("a refused deletion leaves the link where it is", async () => {
  await saveKey()
  const id = idOf((await share()).link.url)
  for (const [answer, reason] of [
    [refuses(401, "authentication_failed"), "key"],
    [refuses(500, "internal_server_error"), "offline"],
    [refuses(503, "maintenance"), "offline"],
    [refuses(403, "forbidden"), "refused"],
  ] as const) {
    ship.next.api = answer
    const { json, text } = await remove(id)
    expect(json.error?.reason).toBe(reason)
    expect(text).not.toContain(ship.key)
  }
  for (const cause of UNANSWERED)
    expect((await unanswered(cause, () => remove(id))).json.error?.reason).toBe("offline")
  expect((await list()).links).toMatchObject([{ id }])
  expect((await list()).links[0]).not.toHaveProperty("deleting")

  ship.next.api = () =>
    Response.json(
      { error: "rate_limit_exceeded", message: "Slow down", status: 429 },
      { status: 429, headers: { "retry-after": "600" } },
    )
  expect((await remove(id)).json.error).toMatchObject({ reason: "busy", retryAfter: 600 })
  slept.length = 0
  ship.next.api = () =>
    Response.json(
      { error: "rate_limit_exceeded", message: "Slow down", status: 429 },
      { status: 429, headers: { "retry-after": "20" } },
    )
  expect((await remove(id)).json).toMatchObject({ gone: true })
  expect(slept).toContain(20_000)
})

test("a link the account does not hold is not called deleted while it opens", async () => {
  await saveKey()
  const id = idOf((await share()).link.url)
  ship.account.held.length = 0
  expect((await remove(id)).json.error).toMatchObject({ reason: "refused" })
  ship.sites.clear()
  expect((await remove(id)).json).toMatchObject({ gone: true })
})

test("links of other computers come from the account, and only those with our label", async () => {
  await saveKey()
  const here = idOf((await share()).link.url)
  const [mine] = ship.account.held
  if (!mine) throw new Error("Nothing held")
  const held = (name: string, labels: string[]) => ({
    ...mine,
    ...{ deployment: `${name}.shipstatic.com`, url: `https://${name}.shipstatic.com`, labels },
  })
  for (let at = 0; at < 7; at++) ship.account.held.push(held(`far-${at}`, ["qualitylayer"]))
  ship.account.held.push(held("my-website", ["shop"]))
  ship.account.set.pageSize = 3
  ship.sites.set("far-0", { files: new Map([["index.html", new Uint8Array()]]) })
  const far = await call<{ links: SharedLink[] }>("GET", `${LINKS}/far`)
  expect(far.json.links.map(({ id }) => id).sort()).toEqual(
    [0, 1, 2, 3, 4, 5, 6].map((at) => `far-${at}`),
  )
  expect(far.json.links[0]).toMatchObject({ far: true, projectName: "" })
  expect(far.json.links.some(({ id }) => id === here)).toBe(false)

  expect((await remove("my-website")).json.error?.reason).toBe("not_here")
  expect(ship.account.held.some(({ deployment }) => deployment.startsWith("my-website"))).toBe(true)
  expect((await remove("far-0")).json).toMatchObject({ gone: true })
  ship.next.api = refuses(500, "internal_server_error")
  expect((await call("GET", `${LINKS}/far`)).json.error?.reason).toBe("offline")
})

test("only the App's own browser gets here, and only a link's name is taken", async () => {
  await saveKey()
  for (const [method, path] of [
    ["GET", KEY],
    ["PUT", KEY],
    ["DELETE", KEY],
    ["POST", `${KEY}/test`],
    ["GET", LINKS],
    ["GET", `${LINKS}/far`],
    ["GET", `${LINKS}/password?id=x`],
    ["POST", `${LINKS}/delete`],
  ] as const) {
    const { status } = await call(method, path, method === "GET" ? undefined : {}, "")
    expect([401, 403]).toContain(status)
  }
  ship.requests.length = 0
  for (const id of [
    "../account",
    "a/b",
    "api",
    "x.example.com",
    "https://example.com/",
    "",
    7,
    null,
  ])
    expect((await call("POST", `${LINKS}/delete`, { id })).status).toBe(400)
  expect(ship.requests).toHaveLength(0)
})

test("a link that was not locked is taken down again", async () => {
  await saveKey()
  ship.next.page = () => new Response("open", { status: 200 })
  const { json } = await call("POST", sharePath(), { password: "slack-water-4" })
  expect(json.error?.message).toContain("deleted again")
  expect(ship.account.held).toHaveLength(0)
  expect((await list()).links).toEqual([])
})

test("the comments that came with a page are read from its record alone", async () => {
  const at = `${sharePath()}/received`
  expect((await call("GET", at)).json).toMatchObject({ received: null, live: null })
  const records = join(projectRuntimeDir(w.ctx, w.repo.id), "sharing.json")
  await share()
  const saved = JSON.parse(await readFile(records, "utf8"))
  saved.pages[0].received = { at: 5, comments: [{ remark: "Why six?" }] }
  await writeFile(records, JSON.stringify(saved))
  expect((await call("GET", at)).json).toMatchObject({
    received: { at: 5, comments: [{ remark: "Why six?" }] },
    live: { ends: saved.pages[0].links[0].ends },
  })
  saved.pages[0].received = { at: 5, comments: [], vetted: true, renamed: ["CLAUDE.md"] }
  await writeFile(records, JSON.stringify(saved))
  expect((await call("GET", at)).json).toMatchObject({
    ...{ received: { at: 5, comments: [] }, renamed: ["CLAUDE.md"] },
  })
  saved.pages[0].received = { at: 5, comments: [], vetted: true, unsure: ["AGENTS.md"] }
  await writeFile(records, JSON.stringify(saved))
  expect((await call("GET", at)).json).toMatchObject({ unsure: ["AGENTS.md"] })
  expect((await call("POST", at, {})).status).not.toBe(200)
})

const GITHUB = `ghp_${"a1B2".repeat(8)}`
type Secret = { reason: string; found: { what: string; where: string }[]; confirm: string }
const secretOf = (json: Refused) => json.error as unknown as Secret

test("a likely key stops a link and a file until the person confirms exactly this content", async () => {
  await draw("tide", `Token ${GITHUB}`)
  for (const path of [sharePath(), `${sharePath()}/file`]) {
    ship.requests.length = 0
    const first = await call("POST", path, {})
    expect(first.status).toBe(422)
    expect(secretOf(first.json)).toMatchObject({
      ...{ reason: "secret", found: [{ what: "a GitHub token", where: "in the page" }] },
    })
    expect(first.text).not.toContain(GITHUB)
    const { confirm } = secretOf(first.json)
    expect((await call("POST", path, { confirm: "yes" })).json.error?.reason).toBe("secret")

    // Written after the person looked: the word they gave does not cover it.
    await draw("tide", `Token ${GITHUB} and more`)
    const moved = secretOf((await call("POST", path, { confirm })).json)
    expect(moved.reason).toBe("secret")
    expect(ship.requests).toHaveLength(0)
    expect((await call("POST", path, { confirm: moved.confirm })).status).toBe(200)
    await draw("tide", `Token ${GITHUB}`)
  }
})

test("a key is found wherever it is packed, and what stays here is named to the sender alone", async () => {
  const dir = join(w.cwd, "docs/artifacts/bay")
  await mkdir(dir, { recursive: true })
  const load = '<script type="module">import tides from "./data.json"</script>'
  await writeFile(join(dir, "index.html"), page(`Bay${load}`))
  await writeFile(join(dir, "data.json"), JSON.stringify({ text: `next\n${GITHUB}` }))
  await writeFile(join(dir, "AGENTS.md"), "How we work")
  const path = sharePath("bay/index")
  const state = await call<ShareState>("GET", path)
  expect(state.json.omitted).toEqual(["AGENTS.md"])
  const { found, confirm } = secretOf((await call("POST", path, {})).json)
  expect(found).toEqual([{ what: "a GitHub token", where: "in data.json" }])
  const made = await call<ShareState>("POST", path, { confirm })
  const read = await readBundle(ship.pageOf(made.json.link?.url ?? ""))
  if (!read.ok) throw new Error(read.error.message)
  expect(read.data.bundle?.files.map((file) => file.path)).toEqual(["data.json", "index.html"])
  expect(JSON.stringify(read.data.bundle?.omitted)).not.toContain("AGENTS")
})

test("a refusal never repeats a key, whatever carries it", async () => {
  const check = "/api/export/check"
  const other = `ghp_${"Z9y8".repeat(8)}`
  const pages = ["Ebb", `Ebb ${other}`].map((title) => ({
    title,
    html: page(`${title} ${GITHUB}`),
  }))
  const asked = await call("POST", check, { pages })
  expect(asked.status).toBe(422)
  expect(secretOf(asked.json).found.map(({ where }) => where)).toEqual(["in “Ebb”", "in the title"])
  for (const key of [GITHUB, other]) expect(asked.text).not.toContain(key)
  const gathered = {
    ...{ kind: "artifact", shape: "folder", title: "Tide", purpose: "", entry: "index.html" },
    ...{ canvases: [], documents: [], designs: [], omitted: [], readable: [], hidden: 0 },
    files: [textFile(`${other}.js`, `draw("${GITHUB}")`)],
    comments: [{ remark: `Use sk_live_${"x".repeat(24)}`, quote: `${"far ".repeat(12)}${other}` }],
  } as unknown as Gathered
  const told = JSON.stringify(foundKeys(packedTexts(gathered)))
  for (const key of [GITHUB, other, "sk_live"]) expect(told).not.toContain(key.slice(0, 12))
  expect(told).toContain("in a file")
  expect(told).toContain("in a comment")
})

test("the person's word holds for the finished bytes alone", async () => {
  const dir = join(w.cwd, "docs/artifacts/pier")
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, "index.html"), page('Pier<script src="app.config.js"></script>'))
  const settings = (key: string) => writeFile(join(dir, "app.config.js"), `use("${key}")`)
  await settings(GITHUB)
  const path = sharePath("pier/index")
  for (const at of [path, `${path}/file`]) {
    const { confirm } = secretOf((await call("POST", at, {})).json)
    // It does not travel as a file, but it is drawn into the page.
    await settings(`ghp_${"Z9y8".repeat(8)}`)
    ship.requests.length = 0
    expect(secretOf((await call("POST", at, { confirm })).json).reason).toBe("secret")
    expect(ship.requests).toHaveLength(0)
    await settings(GITHUB)
    expect((await call("POST", at, { confirm })).status).toBe(200)
  }
})

test("every export can be asked for a likely key first", async () => {
  const check = "/api/export/check"
  const pages = [
    { title: "Tide", html: page("High water") },
    { title: "Ebb", html: page(GITHUB) },
  ]
  expect((await call("POST", check, { pages: pages.slice(0, 1) })).json).toMatchObject({ ok: true })
  const asked = secretOf((await call("POST", check, { pages })).json)
  expect(asked.found).toEqual([{ what: "a GitHub token", where: "in “Ebb”" }])
  const { confirm } = asked
  expect((await call("POST", check, { pages, confirm })).json).toMatchObject({ ok: true })
  const text = await call("POST", check, { pages: [], markdown: GITHUB, confirm })
  expect(secretOf(text.json).found).toEqual([{ what: "a GitHub token", where: "in its text" }])
  expect((await call("POST", check, {})).status).toBe(400)
  expect([401, 403]).toContain((await call("POST", check, { pages }, "")).status)
})
