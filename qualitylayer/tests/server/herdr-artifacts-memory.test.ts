import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { createMemoryService } from "../../src/core/memory/index.ts"
import { registerProject } from "../../src/core/task/store.ts"
import { PERSONAL_PROJECT } from "../../src/memory-contracts.ts"
import { herdrRoute } from "../../src/server/herdr-view.ts"
import { type HerdrArtifactsReply, herdrArtifacts } from "../../src/server/herdr-view-artifacts.ts"
import { type HerdrMemoryReply, herdrMemory } from "../../src/server/herdr-view-memory.ts"
import { config, page, type Repo, type World, world } from "../helpers/lastingWorld.ts"

const ARTIFACTS = ".qualitylayer/artifacts"

describe("herdrArtifacts", () => {
  let w: World
  let app: Repo
  let site: Repo
  let draftTaskId = ""

  beforeAll(async () => {
    w = await world()
    app = await w.repo("app")
    site = await w.repo("site")
    await registerProject(app.ctx, app.ref)
    await registerProject(site.ctx, site.ref)

    // Active lasting artifact, archived lasting artifact, deleted lasting artifact, and broken artifact
    await app.write({
      [`${ARTIFACTS}/app-model/artifact.json`]: config({
        title: "App Model",
        purpose: "Primary screens.",
      }),
      [`${ARTIFACTS}/app-model/index.html`]: page("Home Screen"),
      [`${ARTIFACTS}/app-model/settings.html`]: page("Settings"),
      [`${ARTIFACTS}/old-model/artifact.json`]: config({
        title: "Archived Model",
        archivedAt: 1700000000000,
      }),
      [`${ARTIFACTS}/old-model/index.html`]: page("Old"),
      [`${ARTIFACTS}/gone-model/artifact.json`]: config({
        title: "Deleted Model",
        deletedAt: 1700000000000,
      }),
      [`${ARTIFACTS}/gone-model/index.html`]: page("Gone"),
      [`${ARTIFACTS}/broken-model/artifact.json`]: "{not valid json",
      "docs/artifacts/scratch.html": page("Local Scratch"),
    })
    await app.commit("add app artifacts")

    // Open task draft targeting app-model
    const task = await app.task("Update settings layout")
    draftTaskId = `${app.ref.id}~${task.slug}`
    const draftDir = join(task.dir, "artifacts")
    await mkdir(draftDir, { recursive: true })
    await writeFile(
      join(draftDir, "settings-draft.html"),
      page(
        "Settings Draft",
        "<h1>Draft</h1>",
        '<meta name="ql:draft-on" content="app-model/settings.html">',
      ),
    )

    // Second project's lasting artifact
    await site.write({
      [`${ARTIFACTS}/landing/artifact.json`]: config({
        title: "Landing",
        purpose: "Public site.",
      }),
      [`${ARTIFACTS}/landing/index.html`]: page("Landing"),
    })
    await site.commit("add site artifact")
  })

  afterAll(async () => {
    await w.cleanup()
  })

  test("returns project-scoped drafts and lasting artifacts, skips archived/deleted/broken, and fills all", async () => {
    const res = await herdrArtifacts(app.ctx, join(app.dir, "src"))
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.data.project).toEqual({ id: app.ref.id, name: "app", root: app.dir })
    expect(res.data.current.lasting.map((item) => item.name)).toEqual(["app-model"])
    const lasting = res.data.current.lasting[0]
    expect(lasting?.kind).toBe("lasting")
    expect(lasting?.changingCount).toBe(1)
    expect(lasting?.pages.map((p) => p.id)).toEqual(["index.html", "settings.html"])

    expect(res.data.current.drafts.map((item) => item.kind).sort()).toEqual(["draft", "personal"])
    const draft = res.data.current.drafts.find((item) => item.kind === "draft")
    expect(draft?.taskId).toBe(draftTaskId)
    expect(draft?.taskTitle).toBe("Update settings layout")
    expect(draft?.taskStage).toBe("plan")

    expect(res.data.projects).toHaveLength(2)
    expect(res.data.all.some((item) => item.projectId === site.ref.id)).toBe(true)
    expect(res.data.all.some((item) => item.name === "old-model")).toBe(false)
    expect(res.data.all.some((item) => item.name === "gone-model")).toBe(false)
    expect(res.data.all.some((item) => item.name === "broken-model")).toBe(false)
  })

  test("serves /api/herdr/artifacts via herdrRoute with null project on unmatched folder", async () => {
    const url = new URL("http://127.0.0.1:41999/api/herdr/artifacts?folder=/unmatched")
    const response = await herdrRoute(app.ctx, { port: 41999, token: "key" }, new Request(url), url)
    expect(response?.status).toBe(200)
    const body = (await response?.json()) as { ok: true } & HerdrArtifactsReply
    expect(body.ok).toBe(true)
    expect(body.project).toBeNull()
    expect(body.current).toEqual({ drafts: [], lasting: [] })
    expect(body.all.length).toBeGreaterThanOrEqual(3)
  })
})

describe("herdrMemory", () => {
  let w: World
  let app: Repo
  let other: Repo

  beforeAll(async () => {
    w = await world()
    app = await w.repo("app")
    other = await w.repo("other")
    await registerProject(app.ctx, app.ref)
    await registerProject(other.ctx, other.ref)

    const service = createMemoryService(app.ctx)
    try {
      await service.registerProject({ id: app.ref.id, name: "app", root: app.dir })
      await service.registerProject({ id: other.ref.id, name: "other", root: other.dir })
      await service.registerPersonal()

      const pinned = await service.store({
        project: app.ref.id,
        title: "Keep server routes pure",
        content: "Keep pure folder matching in herdr-view-model.ts for fast tests.",
        kind: "pattern",
      })
      await service.pin(pinned.id, true)

      await service.store({
        project: app.ref.id,
        title: "Avoid throwing on missing memory",
        content: "Always degrade cleanly with available: false.",
        kind: "decision",
      })

      const retired = await service.store({
        project: app.ref.id,
        title: "Old retired rule",
        content: "No longer applies.",
        kind: "discovery",
      })
      await service.retire(retired.id, false, { reason: "Superseded", by: "you" })

      await service.store({
        project: other.ref.id,
        title: "Other repo note",
        content: "Scoped to other.",
        kind: "discovery",
      })

      await service.store({
        project: PERSONAL_PROJECT,
        title: "Prefer concise replies",
        content: "User-wide preference.",
        kind: "preference",
      })
    } finally {
      await service.close()
    }
  })

  afterAll(async () => {
    await w.cleanup()
  })

  test("returns active pinned and recent lessons scoped to the matched project", async () => {
    const res = await herdrMemory(app.ctx, join(app.dir, "src"), () => createMemoryService(app.ctx))
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.data.available).toBe(true)
    expect(res.data.project).toEqual({ id: app.ref.id, name: "app" })
    expect(res.data.total).toBe(2)
    expect(res.data.pinned).toHaveLength(1)
    expect(res.data.pinned[0]).toMatchObject({
      title: "Keep server routes pure",
      kind: "pattern",
      content: "Keep pure folder matching in herdr-view-model.ts for fast tests.",
      scope: "project",
      pinned: true,
    })
    expect(res.data.recent.map((item) => item.title).sort()).toEqual([
      "Avoid throwing on missing memory",
      "Keep server routes pure",
    ])
  })

  test("returns catalog-wide and personal lessons when no project matches the folder", async () => {
    const res = await herdrMemory(app.ctx, "/unmatched", () => createMemoryService(app.ctx))
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.data.available).toBe(true)
    expect(res.data.project).toBeNull()
    expect(res.data.total).toBe(4)
    expect(res.data.pinned).toHaveLength(1)
    const userItem = res.data.recent.find((item) => item.title === "Prefer concise replies")
    expect(userItem?.scope).toBe("user")
  })

  test("degrades gracefully with HTTP 200 when memory throws or is paused", async () => {
    const broken = await herdrMemory(app.ctx, app.dir, () => {
      throw new Error("Engine binary not installed")
    })
    expect(broken.ok).toBe(true)
    if (!broken.ok) return
    expect(broken.data).toEqual({
      project: { id: app.ref.id, name: "app" },
      available: false,
      reason: "Engine binary not installed",
      total: 0,
      pinned: [],
      recent: [],
    })

    const service = createMemoryService(app.ctx)
    try {
      await service.settings({ enabled: false })
    } finally {
      await service.close()
    }
    try {
      const url = new URL(
        `http://127.0.0.1:41999/api/herdr/memory?folder=${encodeURIComponent(app.dir)}`,
      )
      const response = await herdrRoute(
        app.ctx,
        { port: 41999, token: "key" },
        new Request(url),
        url,
      )
      expect(response?.status).toBe(200)
      const body = (await response?.json()) as { ok: true } & HerdrMemoryReply
      expect(body).toEqual({
        ok: true,
        project: { id: app.ref.id, name: "app" },
        available: false,
        reason: "Memory is paused.",
        total: 0,
        pinned: [],
        recent: [],
      })
    } finally {
      const restore = createMemoryService(app.ctx)
      try {
        await restore.settings({ enabled: true })
      } finally {
        await restore.close()
      }
    }
  })
})
