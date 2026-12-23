import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { install } from "../../src/core/install/install.ts"
import { createMemoryService } from "../../src/core/memory/index.ts"
import { VECTOR_MODEL } from "../../src/core/memory/ranking.ts"
import { realCtx } from "../../src/ctx.ts"
import type { MemoryRecord } from "../../src/memory-contracts.ts"
import { createEmbedder } from "../../src/memory-embed/index.ts"
import { MemoryCatalog } from "../../src/memory-store/catalog.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const embedder = createEmbedder()
afterAll(() => embedder.close())
const repos: TmpRepo[] = []
afterEach(() => {
  for (const repo of repos.splice(0)) repo.cleanup()
})

const PARAPHRASE = "schema upgrade stuck forever"
const TARGET = "Bound migration locks"
const now = 1_792_000_000_000

/** A catalog as an older release left it: lessons and no vectors. The target is the oldest. */
async function oldCatalog(count: number) {
  const repo = await tmpRepo()
  repos.push(repo)
  const home = join(repo.home, ".qualitylayer")
  await mkdir(join(home, "memory"), { recursive: true, mode: 0o700 })
  const db = new MemoryCatalog(join(home, "memory", "catalog.sqlite"))
  const lesson = (n: number, title: string, content: string): MemoryRecord => ({
    schema: 1,
    id: `lesson-${n}`,
    project: "example",
    origin: "an-older-release",
    revision: 1,
    kind: "pattern",
    title,
    content,
    tags: [],
    files: [],
    source: "manual",
    evidence: null,
    visibility: "private",
    state: "active",
    createdAt: now + n,
    updatedAt: now + n,
  })
  try {
    db.save(
      lesson(
        0,
        TARGET,
        "Keep the database migration lock timeout short and retry busy migrations.",
      ),
    )
    for (let n = 1; n < count; n++)
      db.save(lesson(n, `Widget rule ${n}`, `Keep widget ${n} aligned with gadget ${n * 7}.`))
  } finally {
    db.close()
  }
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const service = createMemoryService(ctx, undefined, { embedder })
  await service.registerProject({ id: "example", name: "Example", root: repo.repo })
  const missing = () => {
    const open = new MemoryCatalog(join(home, "memory", "catalog.sqlite"))
    try {
      return open.countMissingVectors(VECTOR_MODEL, "example")
    } finally {
      open.close()
    }
  }
  return { repo, ctx, service, missing }
}

describe("older lessons get vectors", () => {
  test("vectors from the older tokenizer pipeline are excluded and eligible for replacement", async () => {
    const f = await oldCatalog(1)
    const db = new MemoryCatalog(join(f.repo.home, ".qualitylayer", "memory", "catalog.sqlite"))
    const oldPipeline = "all-MiniLM-L6-v2-q8"
    const vector = new Float32Array(384)
    vector[0] = 1
    try {
      expect(db.setVector("lesson-0", 1, oldPipeline, vector)).toBe(true)
      expect(db.countMissingVectors(VECTOR_MODEL, "example")).toBe(1)
      expect(db.activeVectors("example", VECTOR_MODEL)).toEqual([])
      expect(db.missingVectors(VECTOR_MODEL, 10, "example").map((row) => row.id)).toEqual([
        "lesson-0",
      ])
      expect(db.setVector("lesson-0", 1, VECTOR_MODEL, vector)).toBe(true)
      expect(db.countMissingVectors(VECTOR_MODEL, "example")).toBe(0)
      expect(db.activeVectors("example", VECTOR_MODEL).map((row) => row.id)).toEqual(["lesson-0"])
      expect(db.activeVectors("example", oldPipeline)).toEqual([])
    } finally {
      db.close()
      await f.service.close()
    }
  })

  test("install gives a 200-lesson catalog its vectors, and a second reindex embeds nothing", async () => {
    const f = await oldCatalog(200)
    expect(f.missing()).toBe(200)
    const placed = await install(realCtx({ env: f.repo.env, cwd: f.repo.home }), {
      source: process.execPath,
    })
    expect(placed.ok).toBe(true)
    expect(f.missing()).toBe(0)
    const found = await f.service.search("example", PARAPHRASE)
    expect(found.semantic).toBe("full")
    expect(found.lessons[0]?.title).toBe(TARGET)
    expect(await f.service.reindex()).toEqual({ embedded: 0 })
    await f.service.close()
  })

  test("a search that meets missing vectors embeds 64 of them and says partial", async () => {
    const f = await oldCatalog(70)
    const found = await f.service.search("example", PARAPHRASE)
    expect(found.semantic).toBe("partial")
    expect(f.missing()).toBe(6)
    // The newest 64 got vectors; the oldest, the target among them, is ranked by words only.
    expect(found.lessons.map((l) => l.title)).not.toContain(TARGET)
    expect(await f.service.reindex()).toEqual({ embedded: 6 })
    expect((await f.service.search("example", PARAPHRASE)).lessons[0]?.title).toBe(TARGET)
    await f.service.close()
  })
})
