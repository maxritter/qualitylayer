import { describe, expect, test } from "bun:test"
import { mkdir, stat } from "node:fs/promises"
import { join } from "node:path"
import { createMemoryService, type MemoryService } from "../../src/core/memory/index.ts"
import { repoIdFrom } from "../../src/core/paths.ts"
import type { MemoryRecord } from "../../src/memory-contracts.ts"
import { MemoryCatalog } from "../../src/memory-store/catalog.ts"

import { cleanups, fixture, input, noPins } from "./memory-fixture.ts"

describe("local project memories", () => {
  test("local enabled, share off; dedup and updates have stable identity and same-second revisions", async () => {
    const f = await fixture(),
      first = await f.service.store(input()),
      duplicate = await f.service.store(input())
    expect(duplicate).toEqual(first)
    const changed = await f.service.store(input(undefined, "A changed parser rule."))
    expect(changed.id).toBe(first.id)
    expect(changed.revision).toBe(2)
    expect(changed.updatedAt).toBe(first.updatedAt)
    expect((await f.service.overview()).enabled).toBe(true)
    expect((await f.service.projects()).items[0]?.sharing).toBe(false)
    expect((await f.service.exchange("example")).written).toBe(0)
    expect((await f.service.context("example", "parser"))[0]?.id).toBe(first.id)
  })
  test("pausing preserves browsing but stops capture/context and persists across services", async () => {
    const f = await fixture(),
      r = await f.service.store(input())
    await f.service.settings({ enabled: false })
    expect(await f.service.context("example", "parser")).toEqual([])
    await expect(f.service.store(input("Another rule"))).rejects.toThrow("paused")
    expect((await f.service.read(r.id)).id).toBe(r.id)
    await f.service.close()
    const reopened = createMemoryService(f.ctx)
    cleanups.push(() => reopened.close())
    expect((await reopened.overview()).enabled).toBe(false)
  })
  test("retired lesson cannot resurrect through dedup/import replay; restoration is explicit", async () => {
    const f = await fixture(),
      first = await f.service.store(input()),
      retired = await f.service.retire(first.id, false)
    expect(retired.revision).toBe(2)
    expect((await f.service.list()).items[0]?.state).toBe("retired")
    expect((await f.service.overview()).total).toBe(0)
    expect(await f.service.context("example", "parser")).toEqual([])
    await expect(f.service.store(input())).rejects.toThrow("retired")
    expect((await f.service.retire(first.id, true)).revision).toBe(3)
  })
  test("unregistered projects, secrets and traversal are refused, and a caller's verified flag never creates evidence", async () => {
    const f = await fixture()
    await expect(f.service.store({ ...input(), project: "foreign" })).rejects.toThrow("registered")
    await expect(
      f.service.store({ ...input(), content: "api_key=very-secret-value" }),
    ).rejects.toThrow("credential")
    await expect(f.service.store({ ...input(), files: ["../private"] })).rejects.toThrow(
      "repository-relative",
    )
    const forged = { ...input(), task: "fabricated", verified: true }
    expect((await f.service.store(forged)).evidence).toBe(null)
    // Evidence is no longer needed to share: the privacy filter decides.
    expect((await f.service.store(forged)).visibility).toBe("project")
    expect(
      (await f.service.store({ ...input(), title: "Mail", content: "Ask dev@example.com." }))
        .visibility,
    ).toBe("private")
  })
  test("Pilot schema1 and Markdown migration preserve source metadata and stay private/unverified", async () => {
    const f = await fixture(),
      raw = {
        schemaVersion: 1,
        uid: "pilot-record",
        project: "Example",
        type: "bugfix",
        title: "Fix stale parser cache",
        subtitle: null,
        facts: ["Invalidate cache after schema changes."],
        narrative: "A stale AST caused incorrect output.",
        concepts: ["cache"],
        filesRead: ["src/parser.ts"],
        filesModified: [],
        createdAt: "2026-01-01T10:00:00Z",
        author: "human:teammate",
      }
    const files = [
      {
        name: "pilot.jsonl",
        content: [
          JSON.stringify(raw),
          "broken",
          JSON.stringify({ ...raw, uid: "foreign", project: "elsewhere" }),
          JSON.stringify({ ...raw, uid: "future", schemaVersion: 2 }),
        ].join("\n"),
      },
      {
        name: "cache.md",
        content:
          "---\ntype: pattern\ntitle: Cache rules\ngenerated:\n  by: human:author\n  at: 2026-01-01T10:00:00Z\nverified:\n  by: human:reviewer\n  at: 2026-01-02T10:00:00Z\n---\nKeep cache keys tied to the schema.\n",
      },
    ]
    const result = await f.service.importPilot({ project: "example", files })
    expect(result.imported).toBe(2)
    expect(result.skipped).toBe(3)
    const items = (await f.service.list({ source: "pilot" })).items
    for (const r of items) {
      expect(r.visibility).toBe("private")
      expect(r.evidence).toBe(null)
    }
    expect(items.find((r) => r.sourceId === "pilot-record")?.author).toBe(raw.author)
    expect((await f.service.importPilot({ project: "example", files })).imported).toBe(0)
    expect(
      (
        await f.service.importPilot({
          project: "example",
          files: [
            {
              name: "pilot.jsonl",
              content: JSON.stringify({ ...raw, conceptMetadata: { reviewed: true } }),
            },
          ],
        })
      ).updated,
    ).toBe(1)
    const imported = items.find((r) => r.sourceId === "pilot-record")
    if (!imported) throw new Error("Pilot record was not imported")
    await f.service.retire(imported.id, false)
    expect(
      (
        await f.service.importPilot({
          project: "example",
          files: [files[0] as { name: string; content: string }],
        })
      ).updated,
    ).toBe(0)
    expect((await f.service.read(imported.id)).state).toBe("retired")
  })
  test("anonymous Markdown preserves distinct documents while paths and explicit ids preserve revisions", async () => {
    const f = await fixture()
    const first = "---\ntype: pattern\n---\nPreserve code case."
    const second = "---\ntype: pattern\n---\nUse bounded locks."
    const files = [
      { name: "README.md", content: first },
      { name: "README.md", content: second },
    ]
    expect((await f.service.importPilot({ project: "example", files })).imported).toBe(2)
    expect((await f.service.importPilot({ project: "example", files })).skipped).toBe(2)
    const scoped = { name: "knowledge/cache/README.md", content: first }
    expect((await f.service.importPilot({ project: "example", files: [scoped] })).imported).toBe(1)
    expect(
      (await f.service.importPilot({ project: "example", files: [{ ...scoped, content: second }] }))
        .updated,
    ).toBe(1)
    const named = {
      name: "old.md",
      content: "---\ntype: pattern\nid: explicit-cache\n---\nPreserve code case.",
    }
    expect((await f.service.importPilot({ project: "example", files: [named] })).imported).toBe(1)
    expect(
      (
        await f.service.importPilot({
          project: "example",
          files: [
            {
              ...named,
              name: "new.md",
              content: named.content.replace("code case", "schema keys"),
            },
          ],
        })
      ).updated,
    ).toBe(1)
    const items = (await f.service.list({ source: "pilot" })).items
    expect(items).toHaveLength(4)
    expect(
      items.every((record) => record.visibility === "private" && record.evidence === null),
    ).toBe(true)
  })
  test("stale/retired knowledge, unsafe names, large batches and malformed YAML are reported", async () => {
    const f = await fixture()
    const result = await f.service.importPilot({
      project: "example",
      files: [
        { name: "../oops.md", content: "---\ntype: pattern\n---\nText" },
        { name: "retired.md", content: "---\ntype: pattern\nstatus: deprecated\n---\nOld lesson" },
        {
          name: "stale.md",
          content: "---\ntype: pattern\nstale_after: 2020-01-01T00:00:00Z\n---\nOld lesson",
        },
        { name: "bad.md", content: "---\ntype: [\n---\nBroken YAML" },
      ],
    })
    expect(result.imported).toBe(0)
    expect(result.skipped).toBe(4)
    await expect(
      f.service.importPilot({
        project: "example",
        files: [{ name: "huge.jsonl", content: "x".repeat(2 * 1024 * 1024 + 1) }],
      }),
    ).rejects.toThrow("limit")
  })
  test("engine failures are recoverable and do not block local capture/search", async () => {
    const f = await fixture()
    await f.service.close()
    const service: MemoryService = createMemoryService(f.ctx, {
      upsert: async () => {
        throw new Error("engine unavailable")
      },
      search: async () => {
        throw new Error("engine unavailable")
      },
      remove: async () => {},
      ...noPins,
      close: async () => {},
    })
    cleanups.push(() => service.close())
    const r = await service.store(input())
    expect((await service.context("example", "parser"))[0]?.id).toBe(r.id)
    expect((await service.overview()).available).toBe(false)
    expect((await service.overview()).issue).toContain("index is incomplete or unavailable")
    const reopened = createMemoryService(f.ctx, {
      upsert: async () => {},
      search: async () => [],
      remove: async () => {},
      ...noPins,
      close: async () => {},
    })
    cleanups.unshift(() => reopened.close())
    expect((await reopened.overview()).available).toBe(false)
    await reopened.context("example", "parser")
    expect((await reopened.overview()).available).toBe(false)
    await reopened.store(input())
    expect((await reopened.overview()).available).toBe(true)
  })
  test("an empty scoped catalog never starts native indexing or creates a native artifact", async () => {
    const f = await fixture(),
      artifact = join(f.home, "native-search-artifact")
    await f.service.close()
    let searches = 0,
      mutations = 0
    const service = createMemoryService(f.ctx, {
      upsert: async () => {
        mutations++
      },
      remove: async () => {
        mutations++
      },
      search: async () => {
        searches++
        await f.ctx.fs.writeFile(artifact, "native started")
        return []
      },
      ...noPins,
      close: async () => {},
    })
    cleanups.unshift(() => service.close())
    expect(await service.context("example", "parser")).toEqual([])
    await service.contextVersion("example")
    expect(searches).toBe(0)
    expect(mutations).toBe(0)
    expect(await f.ctx.fs.exists(artifact)).toBe(false)
    expect(await f.ctx.fs.exists(join(f.home, "memory/indexes"))).toBe(false)
  })
  test("failed native writes keep canonical ranking and project-scoped health until that revision is indexed", async () => {
    const f = await fixture()
    await f.service.close()
    let failFresh = true,
      searches = 0,
      now = 1_792_000_000_000
    f.ctx.clock.now = () => now++
    const indexed = new Map<string, string[]>(),
      service = createMemoryService(f.ctx, {
        upsert: async (project, record) => {
          if (record.title === "Fresh cache rule" && failFresh)
            throw new Error("/Users/private/native failure")
          const ids = indexed.get(project) ?? []
          if (!ids.includes(record.id)) ids.push(record.id)
          indexed.set(project, ids)
        },
        remove: async () => {},
        search: async (project) => {
          searches++
          return (indexed.get(project) ?? []).slice(0, 32).map((id) => ({ id, preview: "indexed" }))
        },
        ...noPins,
        close: async () => {},
      })
    cleanups.unshift(() => service.close())
    for (let n = 0; n < 32; n++)
      await service.store(input(`Old cache rule ${n}`, `Parser cache rule ${n}.`))
    const fresh = await service.store(
      input("Fresh cache rule", "The parser cache now depends on a fresh schema key."),
    )
    expect((await service.context("example", "parser schema"))[0]?.id).toBe(fresh.id)
    expect(searches).toBe(0)
    expect((await service.overview("example")).available).toBe(false)
    expect((await service.overview("example")).issue).not.toContain("/Users/")
    const other = join(f.temp, "other-project")
    await mkdir(other)
    await service.registerProject({ id: "other", name: "Other", root: other })
    await service.store({
      project: "other",
      title: "Other cache rule",
      content: "A different parser rule.",
    })
    await service.context("other", "parser")
    expect(searches).toBe(1)
    expect((await service.overview("other")).available).toBe(true)
    expect((await service.overview("example")).available).toBe(false)
    expect((await service.overview()).available).toBe(false)
    failFresh = false
    const updated = await service.store(
      input("Fresh cache rule", "The parser cache uses the successfully indexed schema key."),
    )
    expect(updated.revision).toBe(fresh.revision + 1)
    expect((await service.overview("example")).available).toBe(true)
    expect((await service.overview()).available).toBe(true)
    const db = new MemoryCatalog(join(f.home, "memory/catalog.sqlite"))
    try {
      expect(db.pending(updated.id)).toBe(null)
      expect(db.pendingCount()).toBe(0)
    } finally {
      db.close()
    }
  })
  test("an older native acknowledgement cannot clear a newer canonical revision", async () => {
    const f = await fixture(),
      db = new MemoryCatalog(join(f.temp, "revision-ack.sqlite"))
    try {
      const record: MemoryRecord = {
        schema: 1,
        id: "ack-record",
        project: "example",
        origin: "origin",
        revision: 1,
        kind: "pattern",
        title: "Cache revisions",
        content: "Parser cache version one.",
        tags: [],
        files: [],
        source: "manual",
        evidence: null,
        visibility: "private",
        state: "active",
        createdAt: 1,
        updatedAt: 1,
      }
      db.save(record)
      db.save({ ...record, revision: 2, content: "Parser cache version two." })
      db.acknowledgeIndex(record.id, 1)
      expect(db.pending(record.id)).toBe(2)
      expect(db.pendingCount("example")).toBe(1)
      db.acknowledgeIndex(record.id, 2)
      expect(db.pending(record.id)).toBe(null)
      expect(db.pendingCount()).toBe(0)
    } finally {
      db.close()
    }
  })
  test("indexed catalog paginates 1000+ records/projects and scopes search", async () => {
    const f = await fixture(),
      file = join(f.temp, "pages.sqlite"),
      db = new MemoryCatalog(file)
    try {
      for (let n = 0; n < 1030; n++) {
        const project = `p-${String(n).padStart(4, "0")}`
        db.register({
          id: project,
          name: project,
          root: join(f.temp, project),
          sharing: false,
          git: false,
          commonDir: null,
          indexPath: null,
        })
        db.save({
          schema: 1,
          id: `r-${n}`,
          project: "p-0000",
          origin: "origin",
          revision: 1,
          kind: "pattern",
          title: `Parser lesson ${n}`,
          content: "Parser caching lesson",
          tags: [],
          files: [],
          source: "manual",
          evidence: null,
          visibility: "private",
          state: "active",
          createdAt: n,
          updatedAt: n,
        })
      }
      const seen = new Set<string>()
      let cursor: string | undefined
      do {
        const page = db.list({ project: "p-0000", query: "parser", limit: 100, cursor })
        for (const r of page.items) seen.add(r.id)
        expect(page.items.length).toBeLessThanOrEqual(100)
        cursor = page.next ?? undefined
      } while (cursor)
      expect(seen.size).toBe(1030)
      expect(db.list({ project: "p-0001", query: "parser" }).total).toBe(0)
      let count = 0
      cursor = undefined
      do {
        const page = db.projects({ limit: 100, cursor })
        count += page.items.length
        cursor = page.next ?? undefined
      } while (cursor)
      expect(count).toBe(1030)
      expect(() =>
        db.list({ cursor: db.list({ project: "p-0000" }).next ?? undefined, project: "different" }),
      ).toThrow("cursor")
    } finally {
      db.close()
    }
  })
  test("concurrent local writers serialize identity revisions and context generation changes at the same count", async () => {
    const f = await fixture(),
      second = createMemoryService(f.ctx)
    cleanups.unshift(() => second.close())
    const first = await f.service.store(input()),
      version = await f.service.contextVersion("example")
    const records = await Promise.all([
      f.service.store(input(undefined, "The first independent cache update.")),
      second.store(input(undefined, "The second independent cache update.")),
    ])
    expect(new Set(records.map((r) => r.revision))).toEqual(new Set([2, 3]))
    expect(records.map((r) => r.id)).toEqual([first.id, first.id])
    expect((await f.service.overview()).total).toBe(1)
    expect(await f.service.contextVersion("example")).not.toBe(version)
    const after = await f.service.contextVersion("example")
    await f.service.store(input(undefined, (await f.service.read(first.id)).content))
    expect(await f.service.contextVersion("example")).toBe(after)
  })
  test("SQLite physically stops growth at its page cap and failed writes roll back", async () => {
    const f = await fixture(),
      file = join(f.temp, "small.sqlite"),
      cap = 256 * 1024,
      db = new MemoryCatalog(file, cap)
    try {
      let saved = 0,
        failed = false
      for (let n = 0; n < 100; n++) {
        const record: MemoryRecord = {
          schema: 1,
          id: `s-${n}`,
          project: "example",
          origin: "origin",
          revision: 1,
          kind: "pattern",
          title: `Lesson ${n}`,
          content: "cache ".repeat(1500),
          tags: [],
          files: [],
          source: "manual",
          evidence: null,
          visibility: "private",
          state: "active",
          createdAt: n,
          updatedAt: n,
        }
        try {
          db.save(record)
          saved++
        } catch (cause) {
          expect(String(cause)).toMatch(/full/i)
          failed = true
          break
        }
      }
      expect(failed).toBe(true)
      expect(saved).toBeGreaterThan(0)
      expect((await stat(file)).size).toBeLessThanOrEqual(cap)
      expect(db.countAll()).toBe(saved)
      expect(db.pendingCount()).toBe(saved)
      expect(db.read(`s-${saved}`)).toBe(null)
      expect(db.list({ query: "cache" }).total).toBe(saved)
    } finally {
      db.close()
    }
  })
  test("trusted local registry seeds 1000+ projects without Git children and validates an active repo lazily", async () => {
    const f = await fixture()
    let probes = 0
    f.ctx.git = {
      ...f.ctx.git,
      run: async () => {
        probes++
        return { code: 1, stdout: "", stderr: "not a repository" }
      },
      topLevel: async () => {
        probes++
        return null
      },
      commonDir: async () => {
        probes++
        return null
      },
    }
    for (let n = 0; n < 1030; n++) {
      const root = join(f.temp, `known-${n}`),
        commonDir = join(root, ".git")
      await mkdir(commonDir, { recursive: true })
      const item = { id: repoIdFrom(commonDir), name: `Known ${n}`, root, commonDir }
      await f.service.registerProject(item)
      await f.service.registerProject(item)
    }
    expect(probes).toBe(0)
    expect((await f.service.projects()).total).toBe(1031)
    const page = await f.service.projects({ query: "Known 1000" })
    expect(page.items.length).toBe(1)
    await expect(f.service.sharing(page.items[0]?.id as string, true)).rejects.toThrow(
      "registered memory repository changed",
    )
    expect(probes).toBe(2)
  })
})
