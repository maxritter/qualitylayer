// POST /api/tasks/<id>/artifacts/draft-on against a real repository and handler: a task's draft is a
// copy of a lasting artifact of its project (or of one page and what it uses) that remembers where it
// came from; the draft then lists with draftOn. The refusals: an unknown artifact or page, a taken or
// bad name, a closed task, a body that is not the shape.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { Artifact } from "../../src/core/artifact/format.ts"
import { saveStage, type Task } from "../../src/core/task/store.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Hub } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"
import { config, page, type Repo, type World, world } from "../helpers/lastingWorld.ts"

const TOKEN = "artifact-draft-on-token-artifact-draft"
const PORT = 41983
const BASE = `http://127.0.0.1:${PORT}`
const ARTIFACTS = ".qualitylayer/artifacts"
const enc = encodeURIComponent

let w: World
let site: Repo
let handle: (request: Request) => Promise<Response>

async function call(path: string, init: { method?: string; body?: unknown } = {}) {
  const response = await handle(
    new Request(`${BASE}${path}`, {
      method: init.method ?? "GET",
      headers: { host: `127.0.0.1:${PORT}`, origin: BASE, "x-qualitylayer-token": TOKEN },
      ...(init.body !== undefined
        ? { body: typeof init.body === "string" ? init.body : JSON.stringify(init.body) }
        : {}),
    }),
  )
  const text = await response.text()
  let json: Record<string, unknown> = {}
  try {
    json = JSON.parse(text)
  } catch {
    // a plain refusal
  }
  return { status: response.status, json }
}

const idOf = (task: Task) => `${task.repoId}~${task.slug}`
const draftOn = (task: Task, body: unknown) =>
  call(`/api/tasks/${enc(idOf(task))}/artifacts/draft-on`, { method: "POST", body })

beforeAll(async () => {
  w = await world()
  site = await w.repo("site")
  await site.write({
    [`${ARTIFACTS}/app-model/artifact.json`]: config({
      title: "App Model",
      purpose: "Every screen.",
    }),
    [`${ARTIFACTS}/app-model/index.html`]: page("Home", '<link rel="stylesheet" href="style.css">'),
    [`${ARTIFACTS}/app-model/settings.html`]: page("Settings"),
    [`${ARTIFACTS}/app-model/style.css`]: "body { color: black }\n",
  })
  await site.commit("the App Model, kept")
  handle = createHandler(admitted(site.ctx), { port: PORT, token: TOKEN }, new Hub())
}, 120_000)

afterAll(async () => {
  await w?.cleanup()
})

describe("POST /api/tasks/<id>/artifacts/draft-on", () => {
  test("copies a whole artifact into the task's artifact folder and says where it came from", async () => {
    const task = await site.task("Rework the app")
    const made = await draftOn(task, { artifact: "app-model" })
    expect(made.status).toBe(200)
    expect(made.json).toMatchObject({
      ok: true,
      draft: "app-model",
      file: "artifacts/app-model/index.html",
      draftOn: { artifact: "app-model", project: site.ref.id },
    })
    expect((made.json.copied as string[]).sort()).toEqual([
      "index.html",
      "settings.html",
      "style.css",
    ])
    expect(await readFile(join(task.dir, "artifacts", "app-model", "style.css"), "utf8")).toBe(
      "body { color: black }\n",
    )
    // The draft lists with what it drafts on.
    const listed = await call(`/api/tasks/${enc(idOf(task))}/artifacts`)
    const mine = (listed.json.task as Artifact[]).find((d) => d.name === "app-model")
    expect(mine?.draftOn).toMatchObject({ artifact: "app-model", project: site.ref.id })
    expect(mine?.pages?.map((p) => p.page)).toEqual(["index.html", "settings.html"])
  })

  test("one page and what it uses, under a name of the caller's choosing", async () => {
    const task = await site.task("Redo settings")
    const made = await draftOn(task, {
      artifact: "app-model",
      page: "settings",
      as: "settings-redo",
    })
    expect(made.json).toMatchObject({
      ok: true,
      draft: "settings-redo",
      file: "artifacts/settings-redo/settings.html",
      draftOn: { artifact: "app-model", page: "settings.html" },
    })
    expect(made.json.copied).toEqual(["settings.html"])
  })

  test("refuses what cannot be drafted on, and says why", async () => {
    const task = await site.task("Refusals")
    const ghost = await draftOn(task, { artifact: "ghost" })
    expect(ghost.status).toBe(400)
    expect(String((ghost.json.error as { message: string }).message)).toContain("ghost")
    const nopage = await draftOn(task, { artifact: "app-model", page: "nope" })
    expect(nopage.status).toBe(400)
    expect(String((nopage.json.error as { message: string }).message)).toContain("no page")
    expect((await draftOn(task, { artifact: "app-model", as: "Bad Name" })).status).toBe(400)
    expect((await draftOn(task, {})).status).toBe(400)
    expect((await draftOn(task, { artifact: 7 })).status).toBe(400)
    expect((await draftOn(task, { artifact: "app-model", page: 3 })).status).toBe(400)
    expect((await draftOn(task, { artifact: "app-model", as: 3 })).status).toBe(400)
    expect((await draftOn(task, "[1]")).status).toBe(400)
    // The first copy is made; the same name again is taken.
    expect((await draftOn(task, { artifact: "app-model" })).status).toBe(200)
    const again = await draftOn(task, { artifact: "app-model" })
    expect(again.status).toBe(400)
    expect(String((again.json.error as { message: string }).message)).toContain("already exists")
    expect(
      (await call(`/api/tasks/nope~nothing/artifacts/draft-on`, { method: "POST", body: {} }))
        .status,
    ).not.toBe(200)
  })

  test("a draft the task already made is recorded as a draft on an artifact: a single page as a new page", async () => {
    const task = await site.task("Add a page")
    await mkdir(join(task.dir, "artifacts"), { recursive: true })
    await writeFile(join(task.dir, "artifacts", "add-project.html"), page("Add a project"))
    const made = await draftOn(task, {
      draft: "add-project",
      artifact: "app-model",
      page: "add-project",
    })
    expect(made.status, JSON.stringify(made.json)).toBe(200)
    expect(made.json).toMatchObject({
      ok: true,
      draft: "add-project",
      file: "artifacts/add-project.html",
      draftOn: { artifact: "app-model", page: "add-project.html" },
      copied: [],
    })
    const html = await readFile(join(task.dir, "artifacts", "add-project.html"), "utf8")
    expect(html).toContain('<meta name="ql:draft-on" content="app-model/add-project.html">')
    // It lists with what it drafts on.
    const listed = await call(`/api/tasks/${enc(idOf(task))}/artifacts`)
    const mine = (listed.json.task as Artifact[]).find((d) => d.name === "add-project")
    expect(mine?.draftOn).toMatchObject({ artifact: "app-model", page: "add-project.html" })
    // Once it drafts on an artifact it is not recorded again.
    const again = await draftOn(task, { draft: "add-project", artifact: "app-model" })
    expect(again.status).toBe(400)
    expect(String((again.json.error as { message: string }).message)).toContain("already drafts on")
  })

  test("a folder draft records the artifact in its artifact.json, all its pages", async () => {
    const task = await site.task("Add a folder")
    await mkdir(join(task.dir, "artifacts", "flow"), { recursive: true })
    await writeFile(join(task.dir, "artifacts", "flow", "index.html"), page("Flow"))
    await writeFile(join(task.dir, "artifacts", "flow", "second.html"), page("Second"))
    const made = await draftOn(task, { draft: "flow", artifact: "app-model" })
    expect(made.status, JSON.stringify(made.json)).toBe(200)
    expect(made.json).toMatchObject({
      file: "artifacts/flow/index.html",
      draftOn: { artifact: "app-model", project: site.ref.id },
    })
    const config = JSON.parse(
      await readFile(join(task.dir, "artifacts", "flow", "artifact.json"), "utf8"),
    )
    expect(config.draftOn).toMatchObject({ artifact: "app-model", project: site.ref.id })
    // One page of the draft only.
    const one = await site.task("Add one page")
    await mkdir(join(one.dir, "artifacts", "flow"), { recursive: true })
    await writeFile(join(one.dir, "artifacts", "flow", "index.html"), page("Flow"))
    await writeFile(join(one.dir, "artifacts", "flow", "second.html"), page("Second"))
    const picked = await draftOn(one, { draft: "flow", artifact: "app-model", page: "second" })
    expect(picked.json).toMatchObject({ draftOn: { artifact: "app-model", page: "second.html" } })
    const missing = await draftOn(one, { draft: "flow", artifact: "app-model", page: "nope" })
    expect(missing.status).toBe(400)
  })

  test("a draft just kept and then recorded begins from what it became: no change until it is edited", async () => {
    const task = await site.task("Keep a folder")
    await mkdir(join(task.dir, "artifacts", "queue"), { recursive: true })
    await writeFile(join(task.dir, "artifacts", "queue", "index.html"), page("Queue"))
    await writeFile(join(task.dir, "artifacts", "queue", "second.html"), page("Second"))
    const kept = await call(`/api/projects/${enc(site.ref.id)}/artifacts/keep`, {
      method: "POST",
      body: {
        name: "queue",
        title: "Queue",
        purpose: "The queue.",
        where: "repository",
        from: { task: idOf(task), draft: "queue" },
      },
    })
    expect(kept.status, JSON.stringify(kept.json)).toBe(200)
    const made = await draftOn(task, { draft: "queue", artifact: "queue" })
    expect(made.status, JSON.stringify(made.json)).toBe(200)
    const config = JSON.parse(
      await readFile(join(task.dir, "artifacts", "queue", "artifact.json"), "utf8"),
    )
    expect(Object.keys(config.draftOn.base).sort()).toEqual(["index.html", "second.html"])
    const changing = async () => {
      const overview = (await call("/api/artifacts")).json as unknown as {
        projects: { id: string; lasting: { name: string; changing?: { pages: string[] }[] }[] }[]
      }
      return overview.projects
        .find((p) => p.id === site.ref.id)
        ?.lasting.find((d) => d.name === "queue")?.changing
    }
    expect(await changing()).toMatchObject([{ pages: [] }])
    // Editing a page makes it a change.
    await writeFile(join(task.dir, "artifacts", "queue", "second.html"), page("Second, edited"))
    expect(await changing()).toMatchObject([{ pages: ["second.html"] }])
  })

  test("recording refuses what does not exist, and a draft that is also copied", async () => {
    const task = await site.task("Record refusals")
    expect((await draftOn(task, { draft: "ghost", artifact: "app-model" })).status).toBe(400)
    await mkdir(join(task.dir, "artifacts"), { recursive: true })
    await writeFile(join(task.dir, "artifacts", "x.html"), page("X"))
    const gone = await draftOn(task, { draft: "x", artifact: "ghost" })
    expect(gone.status).toBe(400)
    expect(String((gone.json.error as { message: string }).message)).toContain("ghost")
    expect((await draftOn(task, { draft: "x", artifact: "app-model", page: "../x" })).status).toBe(
      400,
    )
    expect((await draftOn(task, { draft: "x", artifact: "app-model", as: "y" })).status).toBe(400)
    expect((await draftOn(task, { draft: 3, artifact: "app-model" })).status).toBe(400)
  })

  test("a shipped task's artifacts are read-only", async () => {
    const task = await site.task("Already shipped")
    await saveStage(site.ctx, task, "shipped")
    const refused = await draftOn(task, { artifact: "app-model" })
    expect(refused.status).toBe(400)
    expect(String((refused.json.error as { message: string }).message)).toContain("closed")
  })

  test("only a POST draws a draft", async () => {
    const task = await site.task("Reading only")
    const read = await call(`/api/tasks/${enc(idOf(task))}/artifacts/draft-on`)
    expect(read.status).not.toBe(200)
  })
})
