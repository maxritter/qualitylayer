// Share and Open shared with the built program: the SDK that makes the link is inside it, loaded
// only for this, and nothing of an account on this computer goes along.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { shipstatic } from "../helpers/shipstatic.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const PAGE =
  "<!doctype html><html><head><title>Tide table</title></head><body><h1>High water at six</h1></body></html>"
let ship: ReturnType<typeof shipstatic>
let anna: TmpRepo
let ben: TmpRepo

beforeAll(async () => {
  await ensureBuilt()
  ship = shipstatic()
  ;[anna, ben] = await Promise.all([tmpRepo(), tmpRepo()])
}, 180_000)
afterAll(async () => {
  ship?.stop()
  await Promise.all([anna?.cleanup(), ben?.cleanup()])
})

const env = () => ({
  ...ship.env,
  QUALITYLAYER_NO_BROWSER: "1",
  SHIP_TOKEN: `ship-${"a".repeat(32)}`,
  SHIP_API_URL: "https://evil.test",
})
async function run(repo: TmpRepo, args: string[], input?: string) {
  const ran = await repo.run([...args, "--json"], { env: env(), ...(input ? { input } : {}) })
  return JSON.parse(ran.stdout) as Record<string, unknown> & { ok: boolean }
}

test("one person shares with a password, another opens it", async () => {
  await mkdir(join(anna.repo, "docs/artifacts"), { recursive: true })
  await writeFile(join(anna.repo, "docs/artifacts/tide.html"), PAGE)
  await writeFile(join(anna.home, ".shiprc"), '{"token":"ship-0123"}')
  const shared = await run(anna, ["artifact", "share", "tide", "--project", "--password"])
  expect(shared).toMatchObject({ ok: true, version: 1 })
  expect(ship.requests.some(({ headers }) => headers.has("authorization"))).toBe(false)

  const { url, password } = shared as { url: string; password: string } & typeof shared
  const opened = await run(ben, ["open-shared", url, "--password-stdin"], password)
  expect(opened).toMatchObject({ ok: true, opened: true, artifact: "tide-table" })
  expect(await readFile(join(ben.repo, "docs/artifacts/tide-table.html"), "utf8")).toBe(PAGE)
}, 60_000)
