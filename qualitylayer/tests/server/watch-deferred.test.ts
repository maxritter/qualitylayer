// A server that announces itself waits for the runtime root's watcher and no more: on macOS every
// native watcher after a process's first goes through the system's file-event daemon, one at a time,
// and a busy machine made the memory catalog's and each project's cost the server seconds before it
// wrote its lock (the Cockpit e2e files failed to start under parallel load).

import { expect, mock, test } from "bun:test"
import { EventEmitter } from "node:events"
import * as fsNamespace from "node:fs"
import { statSync } from "node:fs"
import { join } from "node:path"
import { world } from "../helpers/lastingWorld.ts"

const realFs = { ...fsNamespace }
const roots: string[] = []
let onWatch: ((root: string) => void) | undefined
mock.module("node:fs", () => ({
  ...realFs,
  watch: (root: string) => {
    roots.push(root)
    onWatch?.(root)
    return Object.assign(new EventEmitter(), { close: () => {} })
  },
}))
const { Hub, startWatching, watchRuntime } = await import("../../src/server/watch.ts")

test("the runtime root is watched first, the memory catalog and a project's folders only when settled", async () => {
  const w = await world()
  try {
    const repo = await w.repo("deferred-watch")
    await repo.task("Plans watched after the lock")
    const plans = join(repo.dir, "docs", "plans")
    const memory = join(repo.ctx.home, "memory")
    roots.length = 0
    const watching = await watchRuntime(repo.ctx, new Hub())
    try {
      expect(roots.length).toBeGreaterThan(0)
      expect(roots).not.toContain(plans)
      expect(roots).not.toContain(memory)
      for (const root of roots) expect(root.startsWith(repo.ctx.home)).toBe(true)

      await watching.settle()
      expect(roots).toContain(plans)
      expect(roots).toContain(memory)
      // Settling again watches nothing twice.
      const watched = roots.length
      await watching.settle()
      expect(roots).toHaveLength(watched)
    } finally {
      watching.stop()
    }
  } finally {
    await w.cleanup()
  }
})

test("a change in a project's folder made before it is watched is still published once it is", async () => {
  const w = await world()
  try {
    const repo = await w.repo("late-watch")
    const task = await repo.task("Changed before it is watched")
    const hub = new Hub()
    const heard: { type: string; path?: string }[] = []
    hub.observe((event) => heard.push(event))
    const watching = await watchRuntime(repo.ctx, hub)
    try {
      const written = join(task.dir, "late-note.md")
      // Recovery calls a file news when its time is not older than the watcher's start. Linux stamps
      // a write with a coarse clock (a few milliseconds behind), so a write right after the start can
      // read as older: write again until the file's own time says it came after the start.
      const after = BigInt(Math.trunc((performance.timeOrigin + performance.now()) * 1_000_000))
      const deadline = Date.now() + 20_000
      do {
        await Bun.write(
          written,
          "written after the server started, before its folder was watched\n",
        )
        if (statSync(written, { bigint: true }).mtimeNs >= after) break
        await Bun.sleep(5)
      } while (Date.now() < deadline)
      await watching.settle()
      expect(heard.map((event) => event.path)).toContain(written)
    } finally {
      watching.stop()
    }
  } finally {
    await w.cleanup()
  }
})

test("startWatching still returns with every folder watched, and a stopped watcher settles to nothing", async () => {
  const w = await world()
  try {
    const repo = await w.repo("whole-watch")
    await repo.task("Plans watched at once")
    roots.length = 0
    const stop = await startWatching(repo.ctx, new Hub())
    expect(roots).toContain(join(repo.dir, "docs", "plans"))
    expect(roots).toContain(join(repo.ctx.home, "memory"))
    stop()

    roots.length = 0
    const early = await watchRuntime(repo.ctx, new Hub())
    early.stop()
    await early.settle()
    expect(roots).not.toContain(join(repo.dir, "docs", "plans"))
  } finally {
    await w.cleanup()
  }
})

test("a stop that lands while settle has handed the loop back adds no watcher and ends settle", async () => {
  const w = await world()
  try {
    const repo = await w.repo("stop-during-settle")
    await repo.task("Stopped while settling")
    const plans = join(repo.dir, "docs", "plans")
    const artifacts = join(repo.dir, "docs", "artifacts")
    await repo.ctx.fs.mkdir(artifacts)
    const exists = repo.ctx.fs.exists
    repo.ctx.fs.exists = (path) => (path === artifacts ? Promise.resolve(true) : exists(path))
    roots.length = 0
    const watching = await watchRuntime(repo.ctx, new Hub())
    // A cached folder probe supplies no I/O turn for a queued stop to run.
    onWatch = (root) => {
      if (root === plans) setImmediate(() => watching.stop())
    }
    try {
      await watching.settle()
      expect(roots).toContain(plans)
      expect(roots).not.toContain(artifacts)
    } finally {
      onWatch = undefined
      repo.ctx.fs.exists = exists
      watching.stop()
    }
  } finally {
    await w.cleanup()
  }
})
