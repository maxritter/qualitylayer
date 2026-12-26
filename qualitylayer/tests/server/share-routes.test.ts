// Share and Open shared through the App's server: who may ask, what the card gets, and that nothing
// is written before the person chose.

import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { ExportFile } from "../../src/core/export/types.ts"
import type { OpenedShare, SharePreview, ShareState } from "../../src/core/share/types.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Hub } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"
import { person } from "../helpers/shareWorld.ts"
import { shipstatic } from "../helpers/shipstatic.ts"
import { cleanWorlds } from "../helpers/stopWorld.ts"

const TOKEN = "share-routes-token-share-routes"
const PORT = 41987
const BASE = `http://127.0.0.1:${PORT}`
const page = (words: string) =>
  `<!doctype html><html><head><title>Tide table</title></head><body><h1>${words}</h1></body></html>`

let ship: ReturnType<typeof shipstatic>
let w: Awaited<ReturnType<typeof person>>
let handle: (request: Request) => Promise<Response>
const events: string[] = []

beforeAll(async () => {
  ship = shipstatic()
  w = await person(ship)
  await mkdir(join(w.cwd, "docs/artifacts"), { recursive: true })
  await writeFile(join(w.cwd, "docs/artifacts/tide.html"), page("High water"))
  const hub = new Hub()
  const publish = hub.publish.bind(hub)
  hub.publish = (event) => {
    events.push(event.type)
    return publish(event)
  }
  handle = createHandler(admitted(w.ctx), { port: PORT, token: TOKEN }, hub, {})
})
beforeEach(() => {
  events.length = 0
})
afterAll(async () => {
  ship.stop()
  await cleanWorlds()
})

type Asked = { method?: string; body?: unknown; html?: string; headers?: Record<string, string> }
async function call<T>(path: string, { method = "GET", body, html, headers }: Asked = {}) {
  const response = await handle(
    new Request(`${BASE}${path}`, {
      method,
      headers: {
        host: `127.0.0.1:${PORT}`,
        origin: BASE,
        "x-qualitylayer-token": TOKEN,
        ...(html === undefined ? {} : { "content-type": "text/html" }),
        ...headers,
      },
      ...(html !== undefined
        ? { body: html }
        : body === undefined
          ? {}
          : { body: JSON.stringify(body) }),
    }),
  )
  const text = await response.text()
  const json = text.startsWith("{")
    ? (JSON.parse(text) as T & { error?: { reason?: string } })
    : null
  return { status: response.status, json, text }
}
const post = <T>(path: string, body: unknown) => call<T>(path, { method: "POST", body })
const sharePath = () =>
  `/api/projects/${encodeURIComponent(w.repo.id)}/artifacts/${encodeURIComponent("docs/artifacts/tide.html")}/share`

test("the card reads the page's share, makes a link and sees when the page moved on", async () => {
  const before = await call<ShareState>(sharePath())
  expect(before.json).toMatchObject({ ok: true, link: null, changed: false, round: 1 })
  expect(before.json?.contents).toMatchObject({ pages: ["Tide table"], files: 1, comments: 0 })
  expect(ship.requests).toHaveLength(0)

  const made = await post<ShareState>(sharePath(), { password: "slack-water-1" })
  expect(made.json?.link).toMatchObject({ password: "slack-water-1" })
  expect(made.json?.link?.claim).toContain("https://my.shipstatic.com/claim/")
  expect(made.text).not.toContain("screenshot")
  expect((await call<ShareState>(sharePath())).json).toMatchObject({ changed: false, round: 1 })

  await writeFile(join(w.cwd, "docs/artifacts/tide.html"), page("Low water"))
  const after = await call<ShareState>(sharePath())
  expect(after.json).toMatchObject({ changed: true, round: 2, link: made.json?.link })

  // An exported file is a version of its own, and the older link still reads as older.
  const file = await post<ExportFile>(`${sharePath()}/file`, {})
  expect(file.json).toMatchObject({ name: "tide-table.html", type: "text/html;charset=utf-8" })
  expect((await call<ShareState>(sharePath())).json).toMatchObject({ changed: true, round: 2 })
})

test("a password ShipStatic would refuse makes no link", async () => {
  ship.requests.length = 0
  const short = await post<ShareState>(sharePath(), { password: "abc" })
  expect(short).toMatchObject({ status: 422, json: { error: { reason: "refused" } } })
  expect(ship.requests).toHaveLength(0)
})

test("a browser that only watches neither reads a share nor opens one", async () => {
  for (const [path, method] of [
    [sharePath(), "GET"],
    [sharePath(), "POST"],
    [`${sharePath()}/file`, "POST"],
    ["/api/shared/preview", "POST"],
    ["/api/shared/open", "POST"],
    ["/api/shared/page?ticket=x", "GET"],
  ] as const) {
    const answer = await call(path, {
      method,
      headers: { "x-qualitylayer-token": "" },
      ...(method === "POST" ? { body: {} } : {}),
    })
    expect(answer.status).toBeGreaterThanOrEqual(401)
    expect(answer.status).toBeLessThan(404)
  }
})

test("a link is looked at, shown and only then opened", async () => {
  const other = await person(ship)
  const theirs = createHandler(admitted(other.ctx), { port: PORT, token: TOKEN }, new Hub(), {})
  const mine = handle
  const { json: made } = await post<ShareState>(sharePath(), { password: "slack-water-2" })
  const link = made?.link?.url
  handle = theirs
  try {
    const closed = await post<SharePreview>("/api/shared/preview", { link })
    expect(closed).toMatchObject({ status: 422, json: { error: { reason: "password" } } })
    const seen = await post<SharePreview>("/api/shared/preview", {
      link,
      password: "slack-water-2",
    })
    expect(seen.json).toMatchObject({
      kind: "artifact",
      title: "Tide table",
      ways: ["page"],
      known: [],
    })
    expect(existsSync(join(other.cwd, "docs"))).toBe(false)
    const ticket = seen.json?.ticket ?? ""
    const shown = await call<{ html: string }>(`/api/shared/page?ticket=${ticket}`)
    expect(shown.json?.html).toContain("Low water")
    expect(shown.json?.html).toContain("Content-Security-Policy")

    const asked = ship.requests.length
    const opened = await post<OpenedShare>("/api/shared/open", {
      ...{ ticket, project: other.repo.id, as: "page" },
    })
    expect(opened.json).toMatchObject({
      ...{ kind: "artifact", project: other.repo.id, name: "tide-table", replaced: false },
      file: "docs/artifacts/tide-table.html",
    })
    expect(ship.requests).toHaveLength(asked)
    const again = await post<SharePreview>("/api/shared/preview", {
      link,
      password: "slack-water-2",
    })
    expect(again.json?.known).toMatchObject([
      {
        kind: "artifact",
        file: "docs/artifacts/tide-table.html",
        relation: "same",
        changedHere: false,
      },
    ])
    const state = await call<ShareState>(
      `/api/projects/${other.repo.id}/artifacts/${encodeURIComponent("docs/artifacts/tide-table.html")}/share`,
    )
    expect(state.json).toMatchObject({ link: null, received: { comments: [] } })
  } finally {
    handle = mine
  }
})

test("a file is read as the body, and the App hears of what was opened", async () => {
  const large = page(`${"<p>Water</p>".repeat(900_000)}`)
  const seen = await call<SharePreview>("/api/shared/preview", { method: "POST", html: large })
  expect(seen.json).toMatchObject({ kind: "page", title: "Tide table", round: null })
  const over = await call("/api/shared/preview", { method: "POST", html: "x".repeat(19_100_000) })
  expect(over.status).toBe(413)
  const small = await call<SharePreview>("/api/shared/preview", {
    method: "POST",
    html: page("Ebb"),
  })
  events.length = 0
  const opened = await post<OpenedShare>("/api/shared/open", {
    ...{ ticket: small.json?.ticket, project: w.repo.id, as: "page" },
  })
  if (opened.json?.kind !== "artifact") throw new Error(opened.text)
  expect(await readFile(join(w.cwd, opened.json.file), "utf8")).toBe(page("Ebb"))
  expect(events).toContain("artifact-changed")
})

test("what does not hold together is refused in words", async () => {
  const gone = await post("/api/shared/open", { ticket: "x", project: w.repo.id, as: "page" })
  expect(gone).toMatchObject({ status: 422, json: { error: { reason: "expired" } } })
  const { json } = await call<SharePreview>("/api/shared/preview", {
    method: "POST",
    html: page("A"),
  })
  const ticket = json?.ticket
  for (const body of [
    { ticket, project: w.repo.id },
    { ticket, project: 7, as: "page" },
    { ticket, project: w.repo.id, as: "plan" },
  ])
    expect((await post("/api/shared/open", body)).status).toBe(400)
  expect((await post("/api/shared/open", { ticket, project: "none", as: "page" })).status).toBe(404)
  expect((await post("/api/shared/preview", {})).json?.error?.reason).toBe("not_a_link")
  expect((await call("/api/projects/a/artifacts/%E0%A4%A/share")).status).toBe(400)
  expect((await call(`/api/projects/${w.repo.id}/share/plan`)).status).toBe(400)
})

test("a page is opened once for each choice, however often it is clicked", async () => {
  const look = async (words: string) =>
    (await call<SharePreview>("/api/shared/preview", { method: "POST", html: page(words) })).json
      ?.ticket
  const ticket = await look("Neap")
  const asked = { ticket, project: w.repo.id, as: "page" }
  const opened = await Promise.all(
    [1, 2, 3].map(() => post<OpenedShare>("/api/shared/open", asked)),
  )
  const files = new Set(opened.map(({ json }) => json?.kind === "artifact" && json.file))
  expect(files.size).toBe(1)
  expect((await post<OpenedShare>("/api/shared/open", asked)).json).toEqual(
    opened[0]?.json as never,
  )
  // One that did not work can be tried again, here or in another project.
  const second = await look("Spring")
  const nowhere = { ticket: second, project: "none", as: "page" }
  expect((await post("/api/shared/open", nowhere)).status).toBe(404)
  const again = await post<OpenedShare>("/api/shared/open", { ...nowhere, project: w.repo.id })
  expect(again.json).toMatchObject({ kind: "artifact", replaced: false })
})

test("a link whose lock could not be looked at is kept, and the card says so", async () => {
  ship.next.page = () => new Response("", { status: 503 })
  const made = await post<ShareState>(sharePath(), { password: "slack-water-3" })
  expect(made.json?.link).toMatchObject({ password: "slack-water-3", unchecked: true })
  expect(made.json?.note).toContain("Open the link yourself")
  expect((await call<ShareState>(sharePath())).json?.link).toEqual(made.json?.link as never)

  ship.next.api = () => new Response("", { status: 502 })
  const lost = await post<ShareState>(sharePath(), {})
  expect(lost).toMatchObject({ status: 422, json: { error: { reason: "uncertain" } } })
})
