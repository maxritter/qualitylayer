// What a project remembers of its shared pages: every link that works, whoever writes the page.

import { afterAll, beforeEach, expect, test } from "bun:test"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { SHARED_PAGES_KEPT, SHARED_PAGES_MAX_BYTES } from "../../src/core/home-caps.ts"
import { projectRuntimeDir } from "../../src/core/paths.ts"
import { firstVersion } from "../../src/core/share/lineage.ts"
import type { KeptLink } from "../../src/core/share/record-links.ts"
import {
  artifactPage,
  forgetLink,
  renameSharedArtifact,
  type SharedPage,
  saveSharedLink,
  saveSharedPage,
  sharedPage,
  sharedPages,
} from "../../src/core/share/records.ts"
import { registerProject } from "../../src/core/task/store.ts"
import { cleanWorlds, type World, world } from "../helpers/stopWorld.ts"

let w: World
beforeEach(async () => {
  w = await world()
})
afterAll(cleanWorlds)

const file = () => join(projectRuntimeDir(w.ctx, w.repo.id), "sharing.json")
const link = (id: string, more: Partial<KeptLink> = {}): KeptLink => ({
  ...{ url: `https://${id}.shipstatic.com/`, at: 1, ends: null, holds: "a", deletable: true },
  ...more,
})
const about = (page: string, at = 1): Omit<SharedPage, "links"> => ({
  ...{ page, title: page, at, lineage: firstVersion("a"), content: "a" },
})
const save = async (page: Omit<SharedPage, "links">, link?: KeptLink) => {
  const from = (await sharedPage(w.ctx, w.repo.id, page.page))?.lineage.revision
  return link
    ? saveSharedLink(w.ctx, w.repo.id, page, { link, from })
    : saveSharedPage(w.ctx, w.repo.id, page)
}
const linksOf = async (page: string) =>
  (await sharedPage(w.ctx, w.repo.id, page))?.links.map(
    ({ url }) => new URL(url).hostname.split(".")[0],
  )
async function write(pages: unknown[]) {
  await mkdir(dirname(file()), { recursive: true })
  await writeFile(file(), JSON.stringify({ v: 1, pages }))
}

test("links stay when the page is written again without them, and leave when they end", async () => {
  await save(about("project:tide"), link("one"))
  await save(about("project:tide", 2), link("two", { at: 2 }))
  await save(about("project:tide", 3), link("over", { at: 3, ends: 5 }))
  await save({ ...about("project:tide", 4), received: { at: 4, comments: [] } })
  expect(await linksOf("project:tide")).toEqual(["two", "one"])
  expect(await readFile(file(), "utf8")).not.toContain("https://over.")
  await forgetLink(w.ctx, w.repo.id, "one")
  expect(await linksOf("project:tide")).toEqual(["two"])
})

test("a record of version 15 keeps its link", async () => {
  const ends = Date.now() + 86_400_000
  const old = { url: "https://old.shipstatic.com/", at: 1, ends, password: "slack-water" }
  await write([
    { ...about("project:tide"), link: old, linked: "held" },
    { ...about("project:ebb"), link: { ...old, ends: 5 }, linked: "held" },
    { page: 7 },
  ])
  const pages = await sharedPages(w.ctx, w.repo.id)
  expect(pages.map(({ links }) => links)).toEqual([[{ ...old, holds: "held" }], []])
  expect(pages[0]).not.toHaveProperty("linked")
})

test("the caps never drop a page with a link that works", async () => {
  const many = Array.from({ length: SHARED_PAGES_KEPT + 20 }, (_, at) => ({
    ...about(`project:p${at}`, at),
    links: at < 10 ? [link(`l${at}`)] : [],
  }))
  await write(many)
  await save(about("project:new", 9999))
  const kept = await sharedPages(w.ctx, w.repo.id)
  expect(kept).toHaveLength(SHARED_PAGES_KEPT)
  expect(kept.filter(({ links }) => links.length > 0)).toHaveLength(10)
  expect(kept[0]?.page).toBe("project:new")
  expect(kept.some(({ page }) => page === "project:p10")).toBe(false)
})

test("comments that came with old pages go before any page does", async () => {
  const comments = [{ remark: "x".repeat(SHARED_PAGES_MAX_BYTES / 3) }]
  await write(
    [1, 2, 3, 4].map((at) => ({ ...about(`project:p${at}`, at), received: { at, comments } })),
  )
  await save(about("project:new", 9), link("one"))
  const kept = await sharedPages(w.ctx, w.repo.id)
  expect(kept).toHaveLength(5)
  const left = kept.filter(({ received }) => received?.comments.length).map(({ page }) => page)
  expect(left).toEqual(["project:p4", "project:p3"])
})

test("a page that just came stays although every other page has a link that works", async () => {
  const full = Array.from({ length: SHARED_PAGES_KEPT }, (_, at) => ({
    ...about(`project:p${at}`, at),
    links: [link(`l${at}`)],
  }))
  await write(full)
  const comments = [{ remark: "Why six?" }]
  await save({ ...about("task:add-tide/came", 0), received: { at: 0, comments } })
  const came = () => sharedPage(w.ctx, w.repo.id, "task:add-tide/came")
  expect((await came())?.received?.comments).toEqual(comments)

  // Nor does the next page push it out, as long as its task is here.
  await registerProject(w.ctx, w.repo)
  const task = join(w.cwd, "docs/plans/add-tide")
  await mkdir(task, { recursive: true })
  await save(about("project:next", 9999), link("next"))
  expect((await came())?.received?.comments).toEqual(comments)
  await rm(task, { recursive: true })
  await save(about("project:after", 9999), link("after"))
  expect(await came()).toBeUndefined()
})

test("a link made from an older version does not take the page's later one back", async () => {
  await save(about("project:tide"))
  const from = (await sharedPage(w.ctx, w.repo.id, "project:tide"))?.lineage.revision
  const later = { ...about("project:tide", 5), received: { at: 5, comments: [] } }
  await save(later)
  await saveSharedLink(w.ctx, w.repo.id, about("project:tide", 9), { link: link("one"), from })
  const now = await sharedPage(w.ctx, w.repo.id, "project:tide")
  expect(now).toMatchObject({ lineage: later.lineage, received: { at: 5 } })
  expect(await linksOf("project:tide")).toEqual(["one"])
})

test("a renamed artifact takes its links along, and those of the name it takes over", async () => {
  await save(about(artifactPage("tide", false)), link("one"))
  await save(about(artifactPage("ebb", false)), link("two", { at: 2 }))
  await renameSharedArtifact(
    w.ctx,
    w.repo.id,
    "docs/artifacts/tide.html",
    "docs/artifacts/ebb.html",
  )
  expect(await sharedPages(w.ctx, w.repo.id)).toHaveLength(1)
  expect(await linksOf("project:ebb")).toEqual(["two", "one"])
})
