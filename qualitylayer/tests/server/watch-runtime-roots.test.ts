import { expect, mock, test } from "bun:test"
import { EventEmitter } from "node:events"
import * as fsNamespace from "node:fs"
import { mkdir, rm, writeFile } from "node:fs/promises"
import { join, relative } from "node:path"
import { registerProject } from "../../src/core/task/store.ts"
import { topicsOf } from "../../src/ui/hooks.ts"
import { config, page, world } from "../helpers/lastingWorld.ts"

const realFs = { ...fsNamespace }
const native: {
  root: string
  recursive: boolean
  callback: (event: string, name?: string) => void
  emitter: EventEmitter
  closed: number
}[] = []
const scanned: string[] = []
mock.module("node:fs", () => ({
  ...realFs,
  watch: (
    root: string,
    options: { recursive: boolean },
    callback: (event: string, name?: string) => void,
  ) => {
    const entry = {
      root,
      recursive: options.recursive,
      callback,
      emitter: new EventEmitter(),
      closed: 0,
    }
    native.push(entry)
    return Object.assign(entry.emitter, { close: () => entry.closed++ })
  },
  opendirSync: (...args: Parameters<typeof realFs.opendirSync>) => {
    scanned.push(String(args[0]))
    return realFs.opendirSync(...args)
  },
}))
const { classify, Hub, startWatching, watchRuntime } = await import("../../src/server/watch.ts")
const { docCache } = await import("../../src/server/doc-cache.ts")

test("the existing rescan invalidates Home when a quiet project folder disappears or returns", async () => {
  const w = await world()
  let watching: Awaited<ReturnType<typeof watchRuntime>> | undefined
  try {
    const repo = await w.repo("quiet-project")
    await registerProject(repo.ctx, repo.ref)
    const observed: { type: string; path?: string }[] = []
    const published: { type: string; path?: string }[] = []
    const hub = new Hub()
    hub.observe((event) => observed.push(event))
    hub.subscribe((event) => published.push(event))
    const start = native.length
    watching = await watchRuntime(repo.ctx, hub, undefined, { deferred: false })
    const own = native.slice(start)
    expect(own.some((entry) => entry.root.startsWith(repo.dir))).toBe(false)
    const runtime = own.find(
      (entry) => entry.root === repo.ctx.home || entry.root === join(repo.ctx.home, "projects"),
    )
    if (!runtime) throw new Error("Missing existing project runtime watcher")
    const ordinary = join(repo.ctx.home, "projects", repo.ref.id, "tasks", "fixture", "note.md")
    await mkdir(join(ordinary, ".."), { recursive: true })
    await writeFile(ordinary, "Ordinary task change")
    runtime.callback("rename", relative(runtime.root, ordinary))
    expect(observed.at(-1)).toEqual({ type: "task-changed", path: ordinary })
    expect(topicsOf("task-changed", ordinary)).not.toContain("home")

    const count = native.length
    const homeEvents = () =>
      observed.filter((event) => topicsOf(event.type, event.path).includes("home"))
    expect(homeEvents()).toEqual([])
    await rm(repo.dir, { recursive: true })
    await watching.settle()
    expect(homeEvents()).toEqual([
      { type: "publication-changed", path: join(repo.ctx.home, "projects") },
    ])
    expect(native).toHaveLength(count)
    await watching.settle()
    expect(homeEvents()).toHaveLength(1)
    const deadline = Date.now() + 20_000
    while (!published.some((event) => topicsOf(event.type, event.path).includes("home"))) {
      if (Date.now() >= deadline) throw new Error("Home invalidation was not published")
      await Bun.sleep(10)
    }
    await mkdir(repo.dir)
    await watching.settle()
    expect(homeEvents()).toHaveLength(2)
    await watching.settle()
    expect(homeEvents()).toHaveLength(2)
    watching.stop()
    watching = undefined
  } finally {
    watching?.stop()
    docCache.clear()
    await w.cleanup()
  }
})

test("Darwin shares only runtime native subscriptions; logical roots, paths and cleanup remain exact", async () => {
  const w = await world()
  const platform = Object.getOwnPropertyDescriptor(process, "platform")
  if (!platform) throw new Error("Missing platform descriptor")
  let stop: (() => void) | undefined
  try {
    const repo = await w.repo("shared-runtime")
    const task = await repo.task("Shared native roots")
    await repo.write({
      ".qualitylayer/artifacts/model/artifact.json": config({ source: "prototype" }),
      "prototype/index.html": page("External source"),
    })
    const hub = new Hub()
    const observed: { type: string; path?: string }[] = []
    hub.observe((event) => observed.push(event))
    Object.defineProperty(process, "platform", { ...platform, value: "darwin" })
    stop = await startWatching(repo.ctx, hub)
    const home = repo.ctx.home
    const shared = native.find((entry) => entry.root === home)
    if (!shared) throw new Error("Missing shared runtime watcher")
    expect(shared.recursive).toBe(true)
    expect(native.filter((entry) => entry.root === home)).toHaveLength(1)
    expect(
      native.filter((entry) =>
        ["projects", "runs"].some((name) => entry.root === join(home, name)),
      ),
    ).toEqual([])
    expect(native.find((entry) => entry.root === join(home, "memory"))?.recursive).toBe(false)
    expect(scanned).not.toContain(home)
    expect(scanned).not.toContain(join(home, "memory"))
    for (const root of ["projects", "runs"]) expect(scanned).toContain(join(home, root))
    const external = native.find((entry) => entry.root === join(repo.dir, "prototype"))
    if (!external) throw new Error("Missing external source watcher")
    expect(external.recursive).toBe(true)
    const gate = join(task.runtimeDir, "gate.json")
    const run = join(home, "runs", "fixture", "run.json")
    for (const path of [gate, run]) {
      await repo.ctx.fs.mkdir(join(path, ".."))
      await writeFile(path, "{}")
      shared.callback("rename", relative(home, path))
    }
    expect(observed.filter((event) => [gate, run].includes(event.path ?? ""))).toEqual([
      { type: "gate-opened", path: gate },
      { type: "run-changed", path: run },
    ])
    // The approve hook's request and its beat wake the page as a live event; the lease marker never does.
    const folder = join(home, "approvals", "claude-code-fixture")
    const request = join(folder, "pending", `${"a".repeat(32)}.json`)
    const lease = join(folder, "viewing.json")
    const beat = join(folder, "beats", `${"a".repeat(32)}.json`)
    await repo.ctx.fs.mkdir(join(folder, "pending"))
    await repo.ctx.fs.mkdir(join(folder, "beats"))
    await writeFile(request, '{"at":1}')
    await writeFile(lease, '{"at":1}')
    const heard: { type: string; path?: string }[] = []
    hub.subscribe((event) => heard.push(event))
    const mark = observed.length
    shared.callback("rename", relative(home, lease))
    shared.callback("rename", relative(home, join(folder, "pending")))
    shared.callback("rename", relative(home, join(folder, "beats")))
    expect(observed).toHaveLength(mark)
    shared.callback("rename", relative(home, request))
    await writeFile(beat, '{"at":2}')
    shared.callback("rename", relative(home, beat))
    expect(observed.slice(mark)).toEqual([
      { type: "live-changed", path: request },
      { type: "live-changed", path: beat },
    ])
    // The page hears it at the page's pace, not in the slower beat of the tool-call sign of life.
    await Bun.sleep(400)
    expect(heard.filter((event) => event.type === "live-changed")).toEqual([
      { type: "live-changed", path: beat },
    ])
    expect(heard.some((event) => event.path === lease)).toBe(false)
    const source = join(repo.dir, "prototype", "index.html")
    await writeFile(source, page("Changed external source"))
    external.callback("rename", "index.html")
    expect(observed.at(-1)).toEqual({ type: "artifact-changed", path: source })
    await docCache.read(repo.ctx, source, "runtime-filter", (text) => text)
    const before = observed.length
    for (const name of [
      "memory/catalog.sqlite",
      "private.json",
      "projects-extra/value.json",
      "../outside.json",
      "runs/fixture/replay/output.json",
    ])
      shared.callback("rename", name)
    expect(observed).toHaveLength(before)
    expect(docCache.size).toBeGreaterThan(0)
    shared.callback("rename")
    expect(docCache.size).toBe(0)
    expect(observed.slice(before)).toEqual(
      ["projects", "runs"].map((name) => ({
        type: "publication-changed",
        path: join(home, name),
      })),
    )
    // An unrelated source callback can request a refresh after the failed native stream.
    shared.emitter.emit("error", new Error("retired stream"))
    await writeFile(join(repo.dir, "prototype", "artifact.json"), "{}")
    external.callback("rename", "artifact.json")
    shared.callback("rename")
    const deadline = Date.now() + 20_000
    while (native.filter((entry) => entry.root === home).length < 2) {
      if (Date.now() >= deadline) throw new Error("Replacement runtime watcher missing")
      await Bun.sleep(1)
    }
    const replacement = native.filter((entry) => entry.root === home).at(-1)
    if (!replacement) throw new Error("Missing replacement watcher")
    shared.emitter.emit("error", new Error("late old error"))
    await writeFile(gate, '{"updated":true}')
    replacement.callback("rename", relative(home, gate))
    expect(observed.at(-1)).toEqual({ type: "gate-opened", path: gate })
    stop()
    stop = undefined
    const stopped = observed.length
    for (const entry of native) entry.callback("rename")
    expect(observed).toHaveLength(stopped)
    expect(replacement.closed).toBe(1)
    expect(native.filter((entry) => entry !== shared).every((entry) => entry.closed === 1)).toBe(
      true,
    )
  } finally {
    Object.defineProperty(process, "platform", platform)
    stop?.()
    docCache.clear()
    await w.cleanup()
  }
})

test("a watcher stopped during a rescan makes no folder afterwards", async () => {
  const w = await world()
  let watching: Awaited<ReturnType<typeof watchRuntime>> | undefined
  try {
    const repo = await w.repo("stopped-rescan")
    watching = await watchRuntime(repo.ctx, new Hub(), undefined, { deferred: false })
    // The home is on its way out (a test's end, an uninstall) while a rescan is under way: one CI run
    // found the removed home made again by exactly this.
    const gone = ["runs", "approvals", "pickers", "memory"].map((name) => join(repo.ctx.home, name))
    for (const dir of gone) await rm(dir, { recursive: true, force: true })
    const rescan = watching.settle()
    watching.stop()
    watching = undefined
    await rescan
    expect(gone.filter((dir) => realFs.existsSync(dir))).toEqual([])
  } finally {
    watching?.stop()
    docCache.clear()
    await w.cleanup()
  }
})

test("the hook's requests and answers are live events; nothing else under approvals is", () => {
  const folder = join("home", "approvals", "claude-code-abc")
  const id = `${"b".repeat(32)}.json`
  expect(classify(join(folder, "pending", id))).toBe("live-changed")
  expect(classify(join(folder, "beats", id))).toBe("live-changed")
  expect(classify(join(folder, "decisions", id))).toBe("live-changed")
  expect(classify(join(folder, "viewing.json"))).not.toBe("live-changed")
})

test("the automations file and the delivery log are stream events; the queue is not", () => {
  const home = join("home")
  const file = join(home, "automations.json")
  const log = join(home, "automations", "deliveries.ndjson")
  expect(classify(file)).toBe("automations-changed")
  expect(classify(log)).toBe("automations-changed")
  expect(classify("C:\\state\\automations.json")).toBe("automations-changed")
  expect(classify("C:\\state\\automations\\deliveries.ndjson")).toBe("automations-changed")
  // The queue changes with every task event: it is no automations event (the watcher also drops it).
  expect(classify(join(home, "automations", "queue", `${"a".repeat(8)}.json`))).toBe("task-changed")
  expect(topicsOf("automations-changed", file)).toEqual(["automations"])
})

test("Darwin hears the automations file and the delivery log on the shared home stream, never the queue", async () => {
  const w = await world()
  const platform = Object.getOwnPropertyDescriptor(process, "platform")
  if (!platform) throw new Error("Missing platform descriptor")
  let stop: (() => void) | undefined
  const start = native.length
  try {
    const repo = await w.repo("automations-darwin")
    const hub = new Hub()
    const observed: { type: string; path?: string }[] = []
    hub.observe((event) => observed.push(event))
    Object.defineProperty(process, "platform", { ...platform, value: "darwin" })
    stop = await startWatching(repo.ctx, hub)
    const own = native.slice(start)
    const home = repo.ctx.home
    // No watcher is added for them: the stream of the home already covers both paths.
    expect(own.filter((entry) => entry.root === home)).toHaveLength(1)
    expect(own.some((entry) => entry.root === join(home, "automations"))).toBe(false)
    const shared = own.find((entry) => entry.root === home)
    if (!shared) throw new Error("Missing shared runtime watcher")
    const file = join(home, "automations.json")
    const log = join(home, "automations", "deliveries.ndjson")
    shared.callback("rename", "automations.json")
    shared.callback("change", join("automations", "deliveries.ndjson"))
    expect(observed).toEqual([
      { type: "automations-changed", path: file },
      { type: "automations-changed", path: log },
    ])
    // The queue, a file's staging copy and the log's neighbours are not news.
    for (const name of [
      join("automations", "queue", "evt_1.json"),
      join("automations", "queue"),
      join("automations", "queue", "evt_1.json.0b1f9f7a-5c3c-4e8e-8c0e-5b0a6f5d4c3b.tmp"),
      "automations.json.0b1f9f7a-5c3c-4e8e-8c0e-5b0a6f5d4c3b.tmp",
      join("automations", "other.json"),
    ])
      shared.callback("rename", name)
    expect(observed).toHaveLength(2)
  } finally {
    Object.defineProperty(process, "platform", platform)
    stop?.()
    await w.cleanup()
  }
})

for (const target of ["linux", "win32"]) {
  test(`${target} hears the automations file and the delivery log on two flat watchers, never the queue`, async () => {
    const w = await world()
    const platform = Object.getOwnPropertyDescriptor(process, "platform")
    if (!platform) throw new Error("Missing platform descriptor")
    let stop: (() => void) | undefined
    const start = native.length
    try {
      const repo = await w.repo(`automations-${target}`)
      const hub = new Hub()
      const observed: { type: string; path?: string }[] = []
      hub.observe((event) => observed.push(event))
      Object.defineProperty(process, "platform", { ...platform, value: target })
      stop = await startWatching(repo.ctx, hub)
      const own = native.slice(start)
      const home = repo.ctx.home
      const flat = own.filter(
        (entry) =>
          !entry.recursive && [home, join(home, "automations")].some((root) => entry.root === root),
      )
      expect(flat.map((entry) => entry.root).sort()).toEqual([home, join(home, "automations")])
      const [onHome, onFolder] = [
        flat.find((entry) => entry.root === home),
        flat.find((entry) => entry.root === join(home, "automations")),
      ]
      if (!onHome || !onFolder) throw new Error("Missing flat watchers")
      onHome.callback("rename", "automations.json")
      onHome.callback("change", "settings.json")
      onHome.callback("rename", "automations")
      onFolder.callback("change", "deliveries.ndjson")
      onFolder.callback("rename", "queue")
      onFolder.callback("change", "other.json")
      expect(observed).toEqual([
        { type: "automations-changed", path: join(home, "automations.json") },
        { type: "automations-changed", path: join(home, "automations", "deliveries.ndjson") },
      ])
      stop()
      stop = undefined
      const stopped = observed.length
      for (const entry of flat) entry.callback("rename", "automations.json")
      expect(observed).toHaveLength(stopped)
      expect(flat.every((entry) => entry.closed === 1)).toBe(true)
    } finally {
      Object.defineProperty(process, "platform", platform)
      stop?.()
      await w.cleanup()
    }
  })
}

for (const target of ["linux", "win32"]) {
  test(`${target} keeps its three separate runtime native roots`, async () => {
    const w = await world()
    const platform = Object.getOwnPropertyDescriptor(process, "platform")
    if (!platform) throw new Error("Missing platform descriptor")
    let stop: (() => void) | undefined
    const start = native.length
    try {
      const repo = await w.repo(`roots-${target}`)
      Object.defineProperty(process, "platform", { ...platform, value: target })
      stop = await startWatching(repo.ctx, new Hub())
      const own = native.slice(start)
      // The home is never watched as a whole here; its two flat watchers are the automations' (above).
      expect(own.some((entry) => entry.root === repo.ctx.home && entry.recursive)).toBe(false)
      for (const name of ["projects", "runs", "approvals"])
        expect(own.find((entry) => entry.root === join(repo.ctx.home, name))?.recursive).toBe(true)
    } finally {
      Object.defineProperty(process, "platform", platform)
      stop?.()
      await w.cleanup()
    }
  })
}
