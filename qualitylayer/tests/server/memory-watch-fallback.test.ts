import { afterEach, beforeEach, expect, mock, test } from "bun:test"
import * as fsNamespace from "node:fs"
import { closeSync, constants, openSync, readSync } from "node:fs"
import { copyFile, mkdir, mkdtemp, realpath, rename, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createMemoryService } from "../../src/core/memory/index.ts"
import { realCtx } from "../../src/ctx.ts"

// macOS can hand a file event over seconds late under load. Here the native memory callback never
// fires on its own; a test calls it late by hand, while a real catalog commit has already happened,
// so only the header check can publish in time.
// A copy taken before the mock, so the stand-in never calls itself.
const realFs = { ...fsNamespace }
const realWatch = realFs.watch as (...args: unknown[]) => fsNamespace.FSWatcher
type Native = (event: string, file: string) => void
let lateNative: Native | undefined
/** Every real memory watcher the server made, with the callback it handed to it. */
const memoryWatchers: { watcher: fsNamespace.FSWatcher; native: Native }[] = []
mock.module("node:fs", () => {
  const watch = (path: unknown, options: unknown, listener: (...args: unknown[]) => void) => {
    if (!String(path).endsWith("memory")) return realWatch(path, options, listener)
    lateNative = (event, file) => listener(event, file)
    const watcher = realWatch(path, options, () => {})
    memoryWatchers.push({ watcher, native: lateNative })
    return watcher
  }
  return { ...realFs, watch, default: { ...realFs, watch } }
})
const { Hub, startWatching } = await import("../../src/server/watch.ts")

type Fixture = Awaited<ReturnType<typeof fixture>>
async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ql-memory-fallback-")))
  const home = join(root, "state")
  const repo = join(root, "project")
  await mkdir(home)
  await mkdir(repo)
  const ctx = realCtx({
    cwd: repo,
    env: { HOME: root, QUALITYLAYER_HOME: home, PATH: process.env.PATH },
  })
  const project = { id: "fallback-fixture", name: "Fallback fixture", root: repo }
  const service = createMemoryService(ctx)
  await service.registerProject(project)
  const catalog = join(home, "memory", "catalog.sqlite")
  const counter = () => {
    const descriptor = openSync(catalog, constants.O_RDONLY)
    try {
      const bytes = Buffer.alloc(100)
      readSync(descriptor, bytes, 0, 100, 0)
      return bytes.readUInt32BE(24)
    } finally {
      closeSync(descriptor)
    }
  }
  const hub = new Hub()
  const published: { at: number; counter: number }[] = []
  hub.subscribe((event) => {
    if (event.type === "memory-changed") published.push({ at: Date.now(), counter: counter() })
  })
  const save = (title: string) =>
    service.store({ project: project.id, title, content: `${title} stays true.`, kind: "pattern" })
  return { root, home, ctx, project, service, catalog, hub, published, save }
}

const intervals: { handle: unknown; cleared: boolean; ms?: number; handler: () => void }[] = []
const MEMORY_CHECK = 500
const RESCAN = 15_000
const activeChecks = () =>
  intervals.filter((entry) => entry.ms === MEMORY_CHECK && !entry.cleared).length
const realSetInterval = globalThis.setInterval
const realClearInterval = globalThis.clearInterval
let fx: Fixture | undefined
let stop: (() => void) | undefined

beforeEach(() => {
  lateNative = undefined
  memoryWatchers.length = 0
  intervals.length = 0
  globalThis.setInterval = ((handler: () => void, ms?: number, ...rest: unknown[]) => {
    const handle = (realSetInterval as (...args: unknown[]) => unknown)(handler, ms, ...rest)
    intervals.push({ handle, cleared: false, ms, handler })
    return handle
  }) as typeof setInterval
  globalThis.clearInterval = ((handle: unknown) => {
    const entry = intervals.find((candidate) => candidate.handle === handle)
    if (entry) entry.cleared = true
    return (realClearInterval as (...args: unknown[]) => unknown)(handle)
  }) as typeof clearInterval
})

afterEach(async () => {
  stop?.()
  stop = undefined
  for (const { watcher } of memoryWatchers) watcher.close()
  globalThis.setInterval = realSetInterval
  globalThis.clearInterval = realClearInterval
  if (fx) {
    await fx.service.close()
    await rm(fx.root, { recursive: true, force: true })
    fx = undefined
  }
})

async function within(ms: number, done: () => boolean) {
  const end = Date.now() + ms
  while (Date.now() < end && !done()) await Bun.sleep(20)
  return done()
}

test("a committed lesson publishes within two seconds while the native event is late, and only once", async () => {
  fx = await fixture()
  const { hub, ctx, published, save } = fx
  stop = await startWatching(ctx, hub)
  const stored = Date.now()
  await save("Preserve the inclusive endpoint")
  expect(await within(2000, () => published.length > 0)).toBe(true)
  expect(published[0]?.at).toBeLessThan(stored + 2000)
  // The late native callback arrives for a revision already published and adds nothing.
  await Bun.sleep(1300)
  const revision = published.at(-1)?.counter
  const count = published.length
  lateNative?.("rename", "catalog.sqlite")
  lateNative?.("rename", "catalog.sqlite-journal")
  await Bun.sleep(1300)
  expect(lateNative).toBeDefined()
  expect(published.at(-1)?.counter).toBe(revision)
  expect(published.length).toBe(count)
})

test("reads and index traffic stay quiet, a burst is paced, a replaced catalog is detected", async () => {
  fx = await fixture()
  const { hub, ctx, published, save, project, home, catalog } = fx
  stop = await startWatching(ctx, hub)
  for (let lesson = 0; lesson < 4; lesson++) await save(`Burst lesson ${lesson}`)
  expect(await within(2000, () => published.length > 0)).toBe(true)
  await Bun.sleep(1300)
  expect(published.length).toBeLessThanOrEqual(2)
  published.length = 0
  for (let read = 0; read < 5; read++) {
    const reader = createMemoryService(ctx)
    try {
      await reader.registerProject(project)
      expect((await reader.list()).total).toBe(4)
    } finally {
      await reader.close()
    }
  }
  await ctx.fs.atomicWrite(join(home, "memory", "identity.lock"), "fixture")
  await ctx.fs.mkdir(join(home, "memory", "indexes"))
  await ctx.fs.atomicWrite(join(home, "memory", "indexes", "index.sqlite"), "fixture")
  await Bun.sleep(1500)
  expect(published).toEqual([])
  // The same bytes under a new file identity: counter equal, identity different.
  const copy = `${catalog}.copy`
  await copyFile(catalog, copy)
  await rename(copy, catalog)
  expect(await within(2000, () => published.length > 0)).toBe(true)
})

test("stopping the watcher leaves no header check running", async () => {
  fx = await fixture()
  stop = await startWatching(fx.ctx, fx.hub)
  const checks = intervals.filter((entry) => !entry.cleared)
  // Folder discovery, the memory header and bounded publication recovery each own one timer.
  expect(checks.length).toBe(3)
  stop()
  stop = undefined
  expect(intervals.every((entry) => entry.cleared)).toBe(true)
})

test("an error, a rescan and a late error from a replaced watcher keep exactly one live check; a stopped watcher stays silent", async () => {
  fx = await fixture()
  const { hub, ctx, published, save } = fx
  stop = await startWatching(ctx, hub)
  const rescan = intervals.find((entry) => entry.ms === RESCAN)?.handler as () => void
  expect(memoryWatchers.length).toBe(1)
  expect(activeChecks()).toBe(1)
  const old = memoryWatchers[0]?.watcher as fsNamespace.FSWatcher

  old.emit("error", new Error("the native watcher failed"))
  expect(activeChecks()).toBe(0)

  // The existing rescan brings one watcher and one check back; repeating it adds neither.
  for (let round = 0; round < 3; round++) {
    rescan()
    await Bun.sleep(100)
  }
  expect(memoryWatchers.length).toBe(2)
  expect(activeChecks()).toBe(1)

  // The replaced watcher's late error does not take its successor's check away.
  old.emit("error", new Error("a late error"))
  expect(activeChecks()).toBe(1)
  await save("A lesson saved after the watcher was replaced")
  expect(await within(2000, () => published.length > 0)).toBe(true)

  stop()
  stop = undefined
  const count = published.length
  const timers = intervals.length
  expect(activeChecks()).toBe(0)
  await save("A lesson saved after the watcher stopped")
  for (const { native } of memoryWatchers) {
    native("rename", "catalog.sqlite")
    native("rename", "catalog.sqlite-journal")
  }
  await Bun.sleep(1300)
  expect(published.length).toBe(count)
  expect(intervals.length).toBe(timers)
  expect(activeChecks()).toBe(0)
})
