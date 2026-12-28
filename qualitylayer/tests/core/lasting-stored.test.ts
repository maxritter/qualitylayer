// A lasting design stored before the rename, in `.qualitylayer/designs/<name>/design.json`, is read
// as a lasting artifact. The next save copies it to `.qualitylayer/artifacts/<name>/artifact.json`;
// the old folder stays as it was.

import { afterAll, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { listLasting, readLasting } from "../../src/core/artifact/lasting.ts"
import { libraryRevision, manageLibrary } from "../../src/core/artifact/library-manage.ts"
import { config, page, type World, world } from "../helpers/lastingWorld.ts"

const worlds: World[] = []
afterAll(async () => {
  for (const w of worlds) await w.cleanup()
})
const stored = ".qualitylayer/designs/model"
const current = ".qualitylayer/artifacts/model"

async function fresh() {
  const w = await world()
  worlds.push(w)
  const repo = await w.repo("site")
  await repo.write({
    [`${stored}/design.json`]: config({}),
    [`${stored}/index.html`]: page("Home", "<h1>Home</h1>"),
    [`${stored}/settings.html`]: page("Settings", "Settings"),
  })
  return repo
}

test("the old manifest design.json is read: the folder lists and reads as an artifact", async () => {
  const repo = await fresh()
  const read = await readLasting(repo.dir, "model")
  if (!read.ok) throw new Error(read.error.message)
  expect(read.data.stored).toBe(true)
  expect(read.data.folder).toBe(stored)
  expect(read.data.pages).toEqual(["index.html", "settings.html"])
  const listed = await listLasting(repo.dir)
  expect(listed.map((e) => [e.name, e.ok])).toEqual([["model", true]])
})

test("an artifact folder of the same name wins over the old one", async () => {
  const repo = await fresh()
  await repo.write({
    [`${current}/artifact.json`]: config({ title: "The new one" }),
    [`${current}/index.html`]: page("New home", "<h1>New</h1>"),
  })
  const read = await readLasting(repo.dir, "model")
  expect(read.ok && read.data.config.title).toBe("The new one")
  expect(read.ok && read.data.stored).toBeUndefined()
  expect((await listLasting(repo.dir)).length).toBe(1)
})

test("a Library change saves into the artifact folder and leaves the old folder untouched", async () => {
  const repo = await fresh()
  const before = await readLasting(repo.dir, "model")
  if (!before.ok) throw new Error(before.error.message)
  const revision = await libraryRevision(before.data)
  if (!revision.ok) throw new Error(revision.error.message)
  const oldManifest = await readFile(join(repo.dir, stored, "design.json"), "utf8")
  const renamed = await manageLibrary(repo.ctx, repo.dir, "model", {
    action: "rename",
    expected: revision.data,
    title: "Navigation",
    purpose: "App navigation",
  })
  expect(renamed.ok).toBe(true)
  const after = await readLasting(repo.dir, "model")
  expect(after.ok && after.data.stored).toBeUndefined()
  expect(after.ok && after.data.config.title).toBe("Navigation")
  expect(after.ok && after.data.folder).toBe(current)
  expect(await readFile(join(repo.dir, current, "settings.html"), "utf8")).toContain("Settings")
  expect(await readFile(join(repo.dir, stored, "design.json"), "utf8")).toBe(oldManifest)
  expect(existsSync(join(repo.dir, stored, "index.html"))).toBe(true)
})
