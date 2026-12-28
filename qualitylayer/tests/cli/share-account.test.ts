// `share key`, `share links` and `share delete`, as a person or an agent runs them.

import { afterAll, afterEach, beforeEach, expect, test } from "bun:test"
import { mkdir, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { type KeyInput, shareCmd } from "../../src/cli/commands/share-account.ts"
import { projectRuntimeDir } from "../../src/core/paths.ts"
import { page, person, stdin } from "../helpers/shareWorld.ts"
import { shipstatic } from "../helpers/shipstatic.ts"
import { cleanWorlds, unwrap, type World } from "../helpers/stopWorld.ts"

let ship: ReturnType<typeof shipstatic>
let w: World
beforeEach(async () => {
  ship = shipstatic()
  w = await person(ship)
  await mkdir(join(w.cwd, "docs/artifacts"), { recursive: true })
  await writeFile(join(w.cwd, "docs/artifacts/tide.html"), page("High water"))
})
afterEach(() => ship.stop())
afterAll(cleanWorlds)

type Reply = Record<string, unknown> & { message: string }
const pipe = (text = ""): KeyInput => ({
  ...{ terminal: false, typed: () => Promise.reject(new Error("asked")), piped: stdin(text) },
})
const run = async (args: string[], input = pipe()) =>
  unwrap(await shareCmd(w.ctx, args, input)) as Reply
const problem = async (args: string[], input = pipe()) => {
  const result = await shareCmd(w.ctx, args, input)
  if (result.ok) throw new Error(JSON.stringify(result.data))
  return result.error.message
}
const share = async (...more: string[]) =>
  unwrap(await artifactCmd(w.ctx, ["share", "tide", "--project", ...more])) as Reply & {
    url: string
    ends: string | null
  }
const nameOf = (url: string) => new URL(url).hostname.split(".")[0] ?? ""

test("a key is typed on a terminal or piped in, and no reply repeats it", async () => {
  expect((await run(["key"])).message).toContain("No ShipStatic key")
  const typed = { ...pipe(), terminal: true, typed: async () => ship.key }
  const saved = await run(["key"], typed)
  expect(saved.message).toContain("Anyone using QualityLayer on this computer")
  expect(JSON.stringify(saved)).not.toContain(ship.key)
  expect(await run(["key"])).toMatchObject({ key: saved.key })
  expect(await run(["key", "test"])).toMatchObject({ key: saved.key })
  expect(await problem(["key"], { ...typed, typed: async () => null })).toContain("nothing changed")
  expect(await problem(["key", ship.key])).not.toContain(ship.key)
  await share("--no-end")
  expect((await run(["key", "remove"])).message).toContain("1 link without an end stays online")
  expect(await run(["key", "--stdin"], pipe(`${ship.key}\n`))).toMatchObject({ key: saved.key })
})

test("a ShipStatic key on a page is told before anything is sent, and not repeated", async () => {
  await writeFile(join(w.cwd, "docs/artifacts/tide.html"), page(`Our key is ${ship.key}`))
  const refused = await artifactCmd(w.ctx, ["share", "tide", "--project"])
  if (refused.ok) throw new Error("It was shared")
  expect(refused.error.message).toContain("looks like a key")
  expect(refused.error.message).not.toContain(ship.key)
  expect(ship.requests).toHaveLength(0)
})

test("a link lasts as long as the person says, and says how it is deleted", async () => {
  const bare = await share()
  expect(bare.message).toContain("cannot be deleted sooner")
  expect(await artifactCmd(w.ctx, ["share", "tide", "--project", "--days", "3"])).toMatchObject({
    ok: false,
    error: { reason: "key" },
  })
  await run(["key", "--stdin"], pipe(ship.key))
  const kept = await share("--no-end")
  expect(kept).toMatchObject({ ends: null })
  expect(kept.message).toContain(`qualitylayer share delete ${nameOf(kept.url)}`)
  expect(kept.message).toContain("1 earlier link of this page still works")
  const days = (Date.parse((await share("--days", "30")).ends ?? "") - Date.now()) / 86_400_000
  expect(Math.round(days)).toBe(30)
  for (const wrong of [
    ["--days", "0"],
    ["--days", "many"],
    ["--days"],
    ["--days", "3", "--no-end"],
  ])
    expect((await artifactCmd(w.ctx, ["share", "tide", "--project", ...wrong])).ok).toBe(false)
})

test("links are listed without their passwords, and found by words", async () => {
  await run(["key", "--stdin"], pipe(ship.key))
  const locked = await share("--password")
  const listed = await run(["links"])
  expect(listed.links).toMatchObject([{ id: nameOf(locked.url), locked: true, deletable: true }])
  expect(JSON.stringify(listed)).not.toContain(String(locked.password))
  expect(await run(["links", "tide"])).toMatchObject({ matched: 1, total: 1 })
  expect(await run(["links", "nothing", "--show", "open"])).toMatchObject({ matched: 0 })
  for (const wrong of [["--show", "far"], ["--show", "x"], ["--page", "0"], ["--all"]])
    expect(await problem(["links", ...wrong])).toContain("usage")
})

test("a link of a project the App does not list is listed and deleted all the same", async () => {
  await run(["key", "--stdin"], pipe(ship.key))
  const { url } = await share()
  await rm(join(projectRuntimeDir(w.ctx, w.repo.id), "project.json"), { force: true })
  expect((await run(["links"])).links).toMatchObject([{ id: nameOf(url), title: "Tide" }])
  expect(await run(["delete", url])).toMatchObject({ deleted: [nameOf(url)] })
})

test("several links are deleted one by one, and the reply says what became of each", async () => {
  const bare = nameOf((await share()).url)
  await run(["key", "--stdin"], pipe(ship.key))
  const [one, two, three] = [await share(), await share(), await share("--no-end")]
  const done = await run([
    "delete",
    one.url,
    `${nameOf(two.url)}.shipstatic.com`,
    bare,
    "never-was",
  ])
  expect(done).toMatchObject({
    deleted: [nameOf(one.url), nameOf(two.url)],
    failed: [{ id: bare }, { id: "never-was" }],
    untouched: [],
  })
  expect((done.still_live as string[]).sort()).toEqual([bare, nameOf(three.url)].sort())
  expect(done.message).toContain("2 other links of the same pages still open")
  expect(await problem(["delete", "never-was"])).toContain("Nothing was deleted")
  expect(await problem(["delete", "https://example.com/"])).toContain("not the address")
  expect(await problem(["delete"])).toContain("usage")
  expect(await problem([])).toContain("share delete")
})

test("a key nobody accepts any more ends the run, and the rest is left as it is", async () => {
  await run(["key", "--stdin"], pipe(ship.key))
  const [one, two] = [await share(), await share()]
  ship.next.api = () =>
    Response.json({ error: "authentication_failed", message: "No", status: 401 }, { status: 401 })
  expect(await problem(["delete", one.url, two.url])).toContain("does not accept your key")
  expect((await run(["links"])).matched).toBe(2)
})

test("a link of another computer is not a command's to delete", async () => {
  await run(["key", "--stdin"], pipe(ship.key))
  await share()
  const [mine] = ship.account.held
  if (mine) ship.account.held.push({ ...mine, deployment: "far-one.shipstatic.com" })
  expect(await problem(["delete", "far-one"])).toContain("not in the list of this computer")
  expect(ship.account.held).toHaveLength(2)
})
