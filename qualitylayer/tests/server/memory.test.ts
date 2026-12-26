import { afterEach, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createMemoryService } from "../../src/core/memory/index.ts"
import { realCtx } from "../../src/ctx.ts"
import { createMemoryHandler } from "../../src/server/memory.ts"
import type { MemoryHandlerService } from "../../src/server/memory-http.ts"
import { listMemoryRecords } from "../../src/server/memory-search.ts"

const folders: string[] = []
afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true })
})
async function fixture(separateState = false) {
  const root = realpathSync(await mkdtemp(join(tmpdir(), "ql-memory-api-")))
  folders.push(root)
  const state = separateState
    ? realpathSync(await mkdtemp(join(tmpdir(), "ql-memory-api-state-")))
    : root
  if (separateState) folders.push(state)
  const repo = join(root, "repo"),
    home = join(state, "ql")
  await mkdir(repo)
  await mkdir(join(home, "projects", "example"), { recursive: true })
  await Bun.write(
    join(home, "projects", "example", "project.json"),
    JSON.stringify({ name: "Example", paths: [repo] }),
  )
  const ctx = realCtx({
    cwd: repo,
    env: { HOME: state, QUALITYLAYER_HOME: home, PATH: process.env.PATH },
  })
  const handle = createMemoryHandler(ctx, () => createMemoryService(ctx))
  const request = async (path: string, method = "GET", body?: unknown, paired = true) => {
    const response = await handle(
      new Request(`http://127.0.0.1:49999/api/memory/${path}`, {
        method,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      paired,
    )
    if (response === null) throw new Error("Expected a memory API route.")
    return response
  }
  return { ctx, handle, request }
}

test("global settings persist and writes require an App-paired session", async () => {
  const f = await fixture()
  expect((await f.request("overview"))?.status).toBe(200)
  expect((await f.request("settings", "PUT", { enabled: false }, false))?.status).toBe(403)
  expect((await (await f.request("overview")).json()).enabled).toBe(true)
  expect((await f.request("settings", "PUT", { enabled: false }))?.status).toBe(200)
  expect((await (await f.request("overview")).json()).enabled).toBe(false)
  expect((await f.request("settings", "PUT", { enabled: "false" }))?.status).toBe(400)
})

test("registered project and bounded record query share the real catalog", async () => {
  const f = await fixture()
  expect((await (await f.request("projects?limit=1")).json()).items[0].id).toBe("example")
  const service = createMemoryService(f.ctx)
  const saved = await service.store({
    project: "example",
    title: "Use parser suffix rules",
    content: "Parser suffixes are case sensitive.",
  })
  await service.close()
  const page = await (await f.request("records?project=example&query=parser&limit=1"))?.json()
  expect(page.total).toBe(1)
  expect(page.items[0].id).toBe(saved.id)
  expect(page.items[0].content).toBeUndefined()
  expect((await (await f.request(`records/${saved.id}`)).json()).content).toContain(
    "case sensitive",
  )
  expect((await f.request("records?limit=100000"))?.status).toBe(400)
  expect((await f.request("records?source=transcript"))?.status).toBe(400)
})

test("retirement, malformed JSON and oversized streamed input are bounded", async () => {
  const f = await fixture()
  await f.request("overview")
  const service = createMemoryService(f.ctx)
  const saved = await service.store({
    project: "example",
    title: "A reusable project rule",
    content: "Use bounded lock timeouts.",
  })
  await service.close()
  expect(
    (await (await f.request(`records/${saved.id}`, "PUT", { active: false })).json()).state,
  ).toBe("retired")
  expect(
    (
      await f.request("import/pilot", "POST", {
        project: "example",
        files: [{ name: "future.jsonl", content: "{}" }],
      })
    )?.status,
  ).toBe(200)
  expect(
    (
      await f.handle(
        new Request("http://127.0.0.1/api/memory/settings", { method: "PUT", body: "{" }),
        true,
      )
    )?.status,
  ).toBe(400)
  expect(
    (
      await f.handle(
        new Request("http://127.0.0.1/api/memory/settings", {
          method: "PUT",
          body: "x".repeat(3 * 1024 * 1024 + 1),
        }),
        true,
      )
    )?.status,
  ).toBe(413)
  expect(await f.handle(new Request("http://127.0.0.1/api/other"), true)).toBeNull()
})

test("overview reports stored lessons separately from the active count within each scope", async () => {
  const f = await fixture()
  const overview = async (scope = "") => (await f.request(`overview${scope}`)).json()
  expect(await overview()).toMatchObject({ total: 0, hasRecords: false })
  const service = createMemoryService(f.ctx)
  const saved = await service.store({
    project: "example",
    title: "A retained parser lesson",
    content: "Keep the original parse evidence available.",
  })
  await service.registerPersonal()
  await service.close()
  expect(await overview("?project=example")).toMatchObject({ total: 1, hasRecords: true })
  expect((await f.request(`records/${saved.id}`, "PUT", { active: false })).ok).toBe(true)
  expect(await overview()).toMatchObject({ total: 0, hasRecords: true, recent: [] })
  expect(await overview("?project=example")).toMatchObject({ total: 0, hasRecords: true })
  expect(await overview("?project=personal")).toMatchObject({ total: 0, hasRecords: false })
  for (const project of ["", "&project=example"]) {
    const retired = await f.request(`records?query=parser&state=retired${project}`)
    expect(await retired.json()).toMatchObject({ items: [{ id: saved.id, state: "retired" }] })
    const active = await f.request(`records?query=parser&state=active${project}`)
    expect(await active.json()).toMatchObject({ items: [], total: 0 })
  }
})

test("a state filter lists active or retired lessons, newest first, in lists and searches", async () => {
  const f = await fixture()
  await f.request("overview")
  const service = createMemoryService(f.ctx)
  const old = await service.store({
    project: "example",
    title: "Older parser rule",
    content: "Parser suffixes are case sensitive.",
  })
  const kept = await service.store({
    project: "example",
    title: "Newer parser rule",
    content: "Parser prefixes are case sensitive.",
  })
  await service.close()
  // Retiring touches the older lesson last, so an unfiltered list puts it first.
  await f.request(`records/${old.id}`, "PUT", { active: false })
  const ids = async (path: string) =>
    (await (await f.request(path)).json()).items.map((item: { id: string }) => item.id)
  expect((await ids("records?project=example"))[0]).toBe(old.id)
  expect(await ids("records?project=example&state=active")).toEqual([kept.id])
  expect(await ids("records?project=example&state=retired")).toEqual([old.id])
  expect(await ids("records?project=example&query=parser&state=active")).toEqual([kept.id])
  expect(await ids("records?project=example&query=parser&state=retired")).toEqual([old.id])
  expect((await f.request("records?state=gone")).status).toBe(400)
})

test("one unavailable or malformed repository cannot hide every project's memories", async () => {
  const f = await fixture()
  const unavailable = join(f.ctx.home, "projects", "unavailable")
  await mkdir(unavailable)
  await Bun.write(
    join(unavailable, "project.json"),
    JSON.stringify({
      name: "Unavailable",
      paths: [f.ctx.env.cwd()],
      commonDir: join(f.ctx.env.cwd(), "foreign.git"),
    }),
  )
  const response = await f.request("overview")
  expect(response.status).toBe(200)
  const overview = await response.json()
  expect(overview.projects).toBe(1)
  // A project that cannot be checked is listed, never turned into an overview-wide error.
  expect(overview.issue).toBeUndefined()
  expect(overview.projectIssues).toEqual([
    { id: "unavailable", name: "Unavailable", reason: "registration-failed" },
  ])
  expect((await (await f.request("projects")).json()).items[0].id).toBe("example")
})

test("missing project folders have named typed diagnostics without exposing paths", async () => {
  const f = await fixture()
  const unavailable = join(f.ctx.home, "projects", "offline")
  const missingRoot = join(f.ctx.env.cwd(), "disconnected-private-folder")
  await mkdir(missingRoot)
  const offline = createMemoryService(f.ctx)
  await offline.registerProject({ id: "offline", name: "Offline project", root: missingRoot })
  const lesson = await offline.store({
    project: "offline",
    title: "Offline parser",
    content: "Saved parser lessons remain local.",
  })
  await offline.close()
  await rm(missingRoot, { recursive: true })
  await mkdir(unavailable)
  await Bun.write(
    join(unavailable, "project.json"),
    JSON.stringify({
      name: "Offline project",
      paths: [missingRoot],
    }),
  )
  const first = await (await f.request("overview")).json()
  expect(first.projectIssues).toEqual([
    { id: "offline", name: "Offline project", reason: "root-unavailable" },
  ])
  expect(JSON.stringify(first.projectIssues)).not.toContain(missingRoot)
  expect((await (await f.request("overview")).json()).projectIssues).toEqual(first.projectIssues)
  const scoped = await (await f.request("overview?project=example")).json()
  expect(scoped.projectIssues).toBeUndefined()
  expect(scoped.issue).toBeUndefined()
  expect((await (await f.request("records")).json()).total).toBe(1)
  expect((await (await f.request(`records/${lesson.id}`)).json()).content).toBe(lesson.content)
  expect((await (await f.request("records?project=offline&query=parser")).json()).items[0].id).toBe(
    lesson.id,
  )
})

test("malformed project labels cannot make diagnostics hide readable memories", async () => {
  const f = await fixture()
  const folder = join(f.ctx.home, "projects", "bad-name")
  await mkdir(folder)
  await Bun.write(
    join(folder, "project.json"),
    JSON.stringify({
      name: { invalid: "not a display name" },
      paths: [join(f.ctx.env.cwd(), "offline")],
    }),
  )
  const response = await (await f.request("overview")).json()
  expect(response.projectIssues).toBeUndefined()
  expect((await (await f.request("projects")).json()).items[0].name).toBe("Example")
})

test("cached discovery registers each request's transient service; only explicit import persists its project", async () => {
  for (const persistent of [false, true]) {
    const f = await fixture(true)
    f.ctx.clock.now = () => 1_792_000_000_000
    if (persistent) {
      const service = createMemoryService(f.ctx)
      await service.registerProject({ id: "example", name: "Example", root: f.ctx.env.cwd() })
      await service.close()
    }
    expect((await f.request("overview?project=example")).status).toBe(200)
    expect((await f.request("overview?project=example")).status).toBe(200)
    expect((await f.request("records?project=example&query=parser")).status).toBe(200)
    const before = createMemoryService(f.ctx)
    try {
      expect((await before.projects()).total).toBe(persistent ? 1 : 0)
    } finally {
      await before.close()
    }
    const imported = await f.request("import/pilot", "POST", {
      project: "example",
      files: [
        {
          name: "parser.md",
          content: "---\ntype: pattern\ntitle: Parser rule\n---\nKeep the parser bounded.\n",
        },
      ],
    })
    expect(imported.status).toBe(200)
    expect((await imported.json()).imported).toBe(1)
    const found = await (await f.request("records?project=example&query=parser")).json()
    expect(found.items).toHaveLength(1)
    const after = createMemoryService(f.ctx)
    try {
      expect((await after.projects()).items.map((project) => project.id)).toEqual(["example"])
    } finally {
      await after.close()
    }
  }
})

test("a search of every project shows the lesson that says the word before each project's closest one", async () => {
  const found: Record<string, { ids: string[]; exact: string[] }> = {
    birds: { ids: ["hawk", "owl"], exact: [] },
    logs: { ids: ["kestrel", "disk"], exact: ["kestrel"] },
  }
  const service = {
    settings: async () => ({ enabled: true }),
    projects: async () => ({
      items: Object.keys(found).map((id) => ({ id, count: 2 })),
      next: null,
    }),
    search: async (project: string) => ({
      lessons: found[project]?.ids.map((id) => ({ id, state: "active" })),
      exact: found[project]?.exact,
      semantic: "full",
    }),
  } as unknown as MemoryHandlerService
  const page = await listMemoryRecords(service, { query: "kestrel" })
  expect(page.items.map(({ id }) => id)).toEqual(["kestrel", "hawk", "owl", "disk"])
})
