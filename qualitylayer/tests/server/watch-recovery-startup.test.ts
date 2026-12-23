import { expect, mock, test } from "bun:test"
import { EventEmitter } from "node:events"
import * as fsNamespace from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { askBatch } from "../../src/core/task/question-batch.ts"
import { config, page, world } from "../helpers/lastingWorld.ts"

const realFs = { ...fsNamespace }
let source = ""
let sourceOpened = false
const nativeWatchers = new Set<EventEmitter>()
mock.module("node:fs", () => ({
  ...realFs,
  opendirSync: (...args: Parameters<typeof realFs.opendirSync>) => {
    if (String(args[0]) === source) sourceOpened = true
    return realFs.opendirSync(...args)
  },
  watch: () => {
    // This test exercises recovery scans and cooperative yields, without native events.
    const watcher = Object.assign(new EventEmitter(), {
      close: () => nativeWatchers.delete(watcher),
    })
    nativeWatchers.add(watcher)
    return watcher
  },
}))
const { Hub, startWatching } = await import("../../src/server/watch.ts")

async function received(done: () => boolean) {
  const deadline = Date.now() + 20_000
  while (!done()) {
    if (Date.now() >= deadline)
      throw new Error("Watcher receipt missing at cooperative seed boundary")
    await Bun.sleep(10)
  }
}

test("a real question during a large source baseline publishes, and ready runtime work stays fair", async () => {
  const w = await world()
  const realImmediate = globalThis.setImmediate
  let release: (() => void) | undefined
  let paused = false
  let starting: Promise<() => void> | undefined
  let stop: (() => void) | undefined
  try {
    const repo = await w.repo("seed-publication")
    const task = await repo.task("Ask during watcher baseline")
    await repo.write({
      ".qualitylayer/artifacts/large/artifact.json": config({ source: "prototype" }),
      "prototype/index.html": page("Large source"),
    })
    source = join(repo.dir, "prototype")
    sourceOpened = false
    await Promise.all(
      Array.from({ length: 299 }, (_, i) =>
        writeFile(join(source, `module-${i}.jsx`), "export default 1"),
      ),
    )
    for (let n = 1; n < 16; n++) {
      const folder = `prototype-${n}`
      await repo.write({
        [`.qualitylayer/artifacts/large-${n}/artifact.json`]: config({ source: folder }),
        [`${folder}/index.html`]: page("Another large source"),
      })
      await Promise.all(
        Array.from({ length: 299 }, (_, i) =>
          writeFile(join(repo.dir, folder, `module-${i}.jsx`), "export default 1"),
        ),
      )
    }
    await mkdir(join(task.runtimeDir, "live"))
    const hub = new Hub()
    const observed: string[] = []
    const published: string[] = []
    hub.observe((event) => {
      if (event.path) observed.push(event.path)
    })
    hub.subscribe((event) => {
      if (event.path) published.push(event.path)
    })
    globalThis.setImmediate = ((callback: (...args: unknown[]) => void, ...args: unknown[]) => {
      if (sourceOpened && !paused) {
        paused = true
        release = () => {
          realImmediate(callback, ...args)
        }
        return realImmediate(() => {})
      }
      return realImmediate(callback, ...args)
    }) as typeof setImmediate
    starting = startWatching(repo.ctx, hub)
    await received(() => paused)
    expect(
      (
        await askBatch(repo.ctx, task, {
          id: "during-seed",
          questions: [
            {
              id: "owner-question",
              question: "Which output?",
              choices: ["Command", "App"],
              points: [],
            },
          ],
        })
      ).ok,
    ).toBe(true)
    const question = join(task.runtimeDir, "question-batches.json")
    expect(observed.includes(question)).toBe(false)
    release?.()
    stop = await starting
    expect(observed.includes(question)).toBe(true)
    const live = join(task.runtimeDir, "live", "cli.json")
    await repo.ctx.fs.atomicWrite(live, '{"command":"next"}\n')
    await received(() => published.includes(live))
    expect(published.filter((path) => path === live)).toEqual([live])
  } finally {
    globalThis.setImmediate = realImmediate
    release?.()
    stop ??= await starting
    stop?.()
    expect(nativeWatchers.size).toBe(0)
    await w.cleanup()
  }
})
