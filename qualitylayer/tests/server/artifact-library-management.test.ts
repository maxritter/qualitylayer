import { afterAll, expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import type { ArtifactsOverview, LastingArtifact } from "../../src/core/artifact/format.ts"
import { draftOnArtifact } from "../../src/core/artifact/lasting-write.ts"
import { registerProject } from "../../src/core/task/store.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Hub } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"
import { config, page, type Repo, type World, world } from "../helpers/lastingWorld.ts"

const TOKEN = "library-management-test-token"
const BASE = "http://127.0.0.1:41983"
const worlds: World[] = []
afterAll(async () => {
  for (const w of worlds) await w.cleanup()
})
const enc = encodeURIComponent
async function fresh() {
  const w = await world()
  worlds.push(w)
  const repo = await w.repo("site")
  const target = await w.repo("target")
  await registerProject(repo.ctx, repo.ref)
  await registerProject(target.ctx, target.ref)
  await repo.write({
    ".qualitylayer/artifacts/model/artifact.json": config({ source: "app" }),
    "app/index.html": page("Home", "Home", '<link rel="stylesheet" href="style.css">'),
    "app/settings.html": page("Settings", "Settings", '<link rel="stylesheet" href="style.css">'),
    "app/style.css": "body { color: black; }",
  })
  const handle = createHandler(admitted(repo.ctx), { port: 41983, token: TOKEN }, new Hub())
  const call = async (path: string, data?: unknown, auth = true, method?: "PUT") => {
    const reply = await handle(
      new Request(`${BASE}${path}`, {
        method: method ?? (data === undefined ? "GET" : "POST"),
        headers: {
          host: "127.0.0.1:41983",
          origin: BASE,
          ...(auth ? { "x-qualitylayer-token": TOKEN } : {}),
        },
        ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
      }),
    )
    return { status: reply.status, data: await reply.json().catch(() => null) }
  }
  const entry = async (owner: Repo = repo, name = "model") => {
    const response = await call("/api/artifacts")
    expect(response.status).toBe(200)
    const overview = response.data as ArtifactsOverview
    return overview.projects
      .find((p) => p.id === owner.ref.id)
      ?.lasting.find((d) => d.name === name) as LastingArtifact
  }
  const manage = (body: unknown) =>
    call(`/api/projects/${enc(repo.ref.id)}/artifacts/model/manage`, body)
  return { w, repo, target, call, entry, manage }
}

test("real handler persists rename/archive/delete/restore and protects application source", async () => {
  const { repo, call, entry, manage } = await fresh()
  const task = await repo.task("Change navigation")
  expect((await draftOnArtifact(task, { artifact: "model" })).ok).toBe(true)
  let artifact = await entry()
  expect(artifact.managerRevision).toMatch(/^[a-f0-9]{64}$/)
  const renamed = await manage({
    action: "rename",
    expected: artifact.managerRevision,
    title: "Navigation",
    purpose: "App pages",
  })
  expect(renamed.status).toBe(200)
  artifact = await entry()
  expect(artifact.title).toBe("Navigation")
  expect(artifact.name).toBe("model")
  expect(artifact.changing[0]?.task.title).toBe("Change navigation")
  expect((await manage({ action: "archive", expected: artifact.managerRevision })).status).toBe(200)
  artifact = await entry()
  expect(artifact.archivedAt).toBeGreaterThan(0)
  const file = `/api/projects/${enc(repo.ref.id)}/artifacts/${enc(".qualitylayer/artifacts/model/index.html")}`
  expect((await call(file)).status).toBe(200)
  const blocked = await manage({ action: "delete", expected: artifact.managerRevision })
  expect(blocked.status).toBe(400)
  expect(blocked.data.error.message).toContain("Change navigation")
  expect(
    (await manage({ action: "delete", expected: artifact.managerRevision, confirmInUse: true }))
      .status,
  ).toBe(200)
  artifact = await entry()
  expect(artifact.deletedAt).toBeGreaterThan(0)
  expect((await call(file)).status).toBe(404)
  expect((await call(`/api/projects/${enc(repo.ref.id)}/artifacts/model/history`)).status).toBe(200)
  expect(await readFile(join(repo.dir, "app/index.html"), "utf8")).toContain("Home")
  expect((await manage({ action: "restore", expected: artifact.managerRevision })).status).toBe(200)
  expect((await call(file)).status).toBe(200)
  expect((await entry()).archivedAt).toBeUndefined()
})

test("copy and selected-page Save cross projects without promoting or altering the task draft", async () => {
  const { repo, target, call, entry, manage } = await fresh()
  const task = await repo.task("Work on settings")
  const draft = await draftOnArtifact(task, { artifact: "model" })
  if (!draft.ok) throw new Error(draft.error.message)
  const artifact = await entry()
  const copy = await manage({
    action: "copy",
    expected: artifact.managerRevision,
    project: target.ref.id,
    name: "copy",
    title: "Independent app",
    purpose: "A separate copy",
  })
  expect(copy.status).toBe(200)
  expect((await entry(target, "copy")).folder).toBe(".qualitylayer/artifacts/copy")
  const saved = await call(`/api/projects/${enc(target.ref.id)}/artifacts/keep`, {
    name: "settings",
    title: "Settings",
    purpose: "Selected task pages",
    where: "repository",
    pages: ["settings.html"],
    from: { task: `${task.repoId}~${task.slug}`, draft: draft.data.draft },
  })
  expect(saved.status).toBe(200)
  expect((await entry(target, "settings")).pages.map((p) => p.page)).toEqual(["settings.html"])
  expect(
    await readFile(join(target.dir, ".qualitylayer/artifacts/settings/style.css"), "utf8"),
  ).toContain("black")
  expect(await readFile(join(task.dir, "artifacts/model/index.html"), "utf8")).toContain("Home")
})

test("unpaired callers, invalid bodies and stale revisions cannot mutate files", async () => {
  const { repo, call, entry, manage } = await fresh()
  const artifact = await entry()
  const path = `/api/projects/${enc(repo.ref.id)}/artifacts/model/manage`
  expect(
    (await call(path, { action: "delete", expected: artifact.managerRevision }, false)).status,
  ).toBe(401)
  expect(
    (await manage({ action: "delete", expected: artifact.managerRevision, confirmInUse: "yes" }))
      .status,
  ).toBe(400)
  await repo.write({ "app/style.css": "body { color: red; }" })
  const stale = await manage({
    action: "rename",
    expected: artifact.managerRevision,
    title: "Stale",
    purpose: "",
  })
  expect(stale.status).toBe(400)
  expect(stale.data.error.message).toContain("changed since")
  expect((await entry()).title).toBe("App Model")
  expect(await readFile(join(repo.dir, "app/style.css"), "utf8")).toContain("red")
})

test("drafting on another project's artifact preserves its owner", async () => {
  const { repo, target, call } = await fresh()
  const task = await target.task("Reuse navigation")
  const drafted = await call(
    `/api/tasks/${enc(`${task.repoId}~${task.slug}`)}/artifacts/draft-on`,
    {
      project: repo.ref.id,
      artifact: "model",
      as: "navigation",
      page: "settings.html",
    },
  )
  expect(drafted.status).toBe(200)
  expect(drafted.data.draftOn.project).toBe(repo.ref.id)
  expect(drafted.data.draftOn.artifact).toBe("model")
  expect(await readFile(join(task.dir, "artifacts/navigation/settings.html"), "utf8")).toContain(
    "Settings",
  )
  expect(await readFile(join(repo.dir, "app/settings.html"), "utf8")).toContain("Settings")
})

test("removing a cross-project listing leaves the owner, source and other listings intact", async () => {
  const { repo, target, call, entry, w } = await fresh()
  const third = await w.repo("third")
  await registerProject(third.ctx, third.ref)
  const ref = `${repo.ref.id}:model`
  for (const project of [target, third]) {
    expect(
      (await call(`/api/projects/look/${enc(project.ref.id)}`, { artifacts: [ref] }, true, "PUT"))
        .status,
    ).toBe(200)
  }
  expect((await entry()).alsoIn).toEqual(expect.arrayContaining([target.ref.id, third.ref.id]))
  expect(
    (await call(`/api/projects/look/${enc(target.ref.id)}`, { artifacts: [] }, true, "PUT")).status,
  ).toBe(200)
  const artifact = await entry()
  expect(artifact.alsoIn).not.toContain(target.ref.id)
  expect(artifact.alsoIn).toContain(third.ref.id)
  expect(artifact.title).toBe("App Model")
  expect(await readFile(join(repo.dir, "app/index.html"), "utf8")).toContain("Home")
})
