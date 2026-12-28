// The person's own ShipStatic key, and keys that would leave with a shared page, through the App's
// server and against a stand-in that answers as ShipStatic does.

import { afterAll, afterEach, beforeEach, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdir, readFile, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { textFile } from "../../src/core/share/bundle.ts"
import { readBundle } from "../../src/core/share/bundle-read.ts"
import type { Gathered } from "../../src/core/share/gather.ts"
import { foundKeys, packedTexts } from "../../src/core/share/keys.ts"
import type { ShareState } from "../../src/core/share/types.ts"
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
function hurried(ctx: Ctx): Ctx {
  let ahead = 0
  const clock = {
    now: () => ctx.clock.now() + ahead,
    sleep: async (ms: number) => {
      ahead += ms
    },
  }
  return { ...ctx, clock }
}

let ship: ReturnType<typeof shipstatic>
let w: World
beforeEach(async () => {
  ship = shipstatic()
  const made = await person(ship)
  w = { ...made, ctx: hurried(made.ctx) }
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
const saveKey = () => call<{ key: string }>("PUT", KEY, { key: ship.key })
const sharePath = (name = "tide") =>
  `/api/projects/${encodeURIComponent(w.repo.id)}/artifacts/${encodeURIComponent(`docs/artifacts/${name}.html`)}/share`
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
