import { expect, test } from "bun:test"
import { closeSync, constants, lstatSync, openSync, readSync } from "node:fs"
import { mkdir, mkdtemp, realpath, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createMemoryService } from "../../src/core/memory/index.ts"
import { realCtx } from "../../src/ctx.ts"
import { classify, Hub, type StreamEvent, startWatching } from "../../src/server/watch.ts"

function catalogWitness(home: string) {
  const file = join(home, "memory", "catalog.sqlite")
  return Object.fromEntries(
    ["", "-journal", "-wal", "-shm"].map((suffix) => {
      let descriptor: number | undefined
      try {
        const stat = lstatSync(file + suffix)
        if (!stat.isFile()) return [suffix || "catalog", { regular: false }]
        let header: object | undefined
        if (suffix === "") {
          descriptor = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
          const bytes = Buffer.alloc(100)
          const read = readSync(descriptor, bytes, 0, bytes.length, 0)
          header =
            read === 100 && bytes.subarray(0, 16).toString() === "SQLite format 3\0"
              ? {
                  changeCounter: bytes.readUInt32BE(24),
                  schema: bytes.readUInt32BE(40),
                  validFor: bytes.readUInt32BE(92),
                }
              : { bytes: read, sqlite: false }
        }
        return [suffix || "catalog", { size: stat.size, mtimeMs: stat.mtimeMs, header }]
      } catch (cause) {
        return [suffix || "catalog", { error: (cause as NodeJS.ErrnoException).code ?? "unknown" }]
      } finally {
        if (descriptor !== undefined) closeSync(descriptor)
      }
    }),
  )
}

test("catalog writes reach the existing stream; repeated reads and index traffic do not wake it", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ql-memory-live-")))
  const home = join(root, "state")
  const repo = join(root, "project")
  await mkdir(home)
  await mkdir(repo)
  const ctx = realCtx({
    cwd: repo,
    env: { HOME: root, QUALITYLAYER_HOME: home, PATH: process.env.PATH },
  })
  const project = { id: "live-fixture", name: "Live fixture", root: repo }
  const service = createMemoryService(ctx)
  const events: StreamEvent[] = []
  const hub = new Hub()
  let phase = "startup"
  type Receipt = { phase: string; at: number; type: string; path?: string }
  const observed: Receipt[] = [],
    published: Receipt[] = []
  const keep = (receipts: Receipt[], event: StreamEvent) => {
    receipts.push({ phase, at: Date.now(), type: event.type, path: event.path?.slice(-512) })
    if (receipts.length > 32) receipts.shift()
  }
  const unsubscribe = hub.subscribe((event) => {
    events.push(event)
    keep(published, event)
  })
  const unobserve = hub.observe((event) => keep(observed, event))
  const diagnostic = (before: object, after: object) =>
    JSON.stringify({ phase, before, after, current: catalogWitness(home), observed, published })
  let stop: (() => void) | undefined
  try {
    await service.registerProject(project)
    stop = await startWatching(ctx, hub)
    expect(classify(join(home, "memory", "catalog.sqlite"))).toBe("memory-changed")
    expect(classify("C:\\state\\memory\\catalog.sqlite")).toBe("memory-changed")
    phase = "store"
    const beforeStore = catalogWitness(home)
    await service.store({
      project: project.id,
      title: "Preserve the inclusive endpoint",
      content: "The interval includes its upper endpoint.",
      kind: "pattern",
    })
    const afterStore = catalogWitness(home)
    for (
      let attempt = 0;
      attempt < 100 && !events.some((event) => event.type === "memory-changed");
      attempt++
    )
      await Bun.sleep(20)
    const stored = events.some((event) => event.type === "memory-changed")
    expect(stored, stored ? undefined : diagnostic(beforeStore, afterStore)).toBe(true)
    await Bun.sleep(1100)
    events.length = 0
    phase = "read-and-index-quiet"
    const file = join(home, "memory", "catalog.sqlite")
    const before = await stat(file)
    for (let read = 0; read < 15; read++) {
      const reader = createMemoryService(ctx)
      try {
        await reader.registerProject(project)
        expect((await reader.overview()).total).toBe(1)
        expect((await reader.list()).total).toBe(1)
      } finally {
        await reader.close()
      }
    }
    expect((await stat(file)).mtimeMs).toBe(before.mtimeMs)
    await ctx.fs.atomicWrite(join(home, "memory", "identity.lock"), "fixture")
    await ctx.fs.mkdir(join(home, "memory", "indexes"))
    await ctx.fs.atomicWrite(join(home, "memory", "indexes", "index.sqlite"), "fixture")
    await Bun.sleep(1300)
    const quiet = events.filter((event) => event.type === "memory-changed")
    expect(
      quiet,
      quiet.length === 0 ? undefined : diagnostic(afterStore, catalogWitness(home)),
    ).toEqual([])
    phase = "settings"
    const beforeSettings = catalogWitness(home)
    await service.settings({ enabled: false })
    const afterSettings = catalogWitness(home)
    for (
      let attempt = 0;
      attempt < 100 && !events.some((event) => event.type === "memory-changed");
      attempt++
    )
      await Bun.sleep(20)
    const changed = events.some((event) => event.type === "memory-changed")
    expect(changed, changed ? undefined : diagnostic(beforeSettings, afterSettings)).toBe(true)
  } finally {
    stop?.()
    unsubscribe()
    unobserve()
    await service.close()
    await rm(root, { recursive: true, force: true })
  }
})
