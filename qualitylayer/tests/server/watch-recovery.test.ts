import { expect, mock, test } from "bun:test"
import { randomUUID } from "node:crypto"
import * as fsNamespace from "node:fs"
import { mkdir, rename, writeFile } from "node:fs/promises"
import { join, relative, sep } from "node:path"
import { Pace } from "../../src/server/resource-guard.ts"
import { fileClockPassed } from "../helpers/fileClock.ts"
import { world } from "../helpers/lastingWorld.ts"

const realFs = { ...fsNamespace }
const native: { root: string; call: (event: string, file: string) => void }[] = []
let metadata = 0
let openDirectories = 0
const opened: string[] = []
mock.module("node:fs", () => ({
  ...realFs,
  lstatSync: (...args: Parameters<typeof realFs.lstatSync>) => {
    metadata++
    return realFs.lstatSync(...args)
  },
  opendirSync: (...args: Parameters<typeof realFs.opendirSync>) => {
    metadata++
    opened.push(String(args[0]))
    const dir = realFs.opendirSync(...args)
    openDirectories++
    return {
      readSync: () => {
        metadata++
        return dir.readSync()
      },
      closeSync: () => {
        metadata++
        openDirectories--
        return dir.closeSync()
      },
    }
  },
  watch: (root: string, options: object, listener: (event: string, file: string) => void) => {
    native.push({ root, call: listener })
    return realFs.watch(root, options, () => {})
  },
}))
const { Hub, startWatching } = await import("../../src/server/watch.ts")
const { PublicationRecovery, PUBLICATION_WORK_LIMIT } = await import(
  "../../src/server/watch-publications.ts"
)

async function received(done: () => boolean) {
  const deadline = Date.now() + 20_000
  while (!done()) {
    if (Date.now() >= deadline)
      throw new Error("Watcher receipt missing with native callbacks withheld")
    await Bun.sleep(10)
  }
}

test("withheld native callbacks recover final publications once; late callbacks and stop stay quiet", async () => {
  const w = await world()
  let stop: (() => void) | undefined
  const realInterval = globalThis.setInterval
  let recoverBeat: (() => void) | undefined
  let manualBeats = false
  globalThis.setInterval = ((
    handler: (...args: unknown[]) => void,
    ms?: number,
    ...args: unknown[]
  ) => {
    if (ms === 750) {
      recoverBeat = () => handler(...args)
      return realInterval(() => {
        if (!manualBeats) handler(...args)
      }, ms)
    }
    return realInterval(handler, ms, ...args)
  }) as typeof setInterval
  try {
    const repo = await w.repo("withheld-native")
    const task = await repo.task("Recover committed question")
    const live = join(task.runtimeDir, "live", "cli.json")
    const gate = join(task.runtimeDir, "gate.json")
    const plan = join(task.dir, "03-plan.md")
    await mkdir(join(task.runtimeDir, "live"))
    await writeFile(plan, "Before\n")
    const hub = new Hub()
    const observed: { type: string; path?: string }[] = []
    const published: { type: string; path?: string }[] = []
    hub.observe((event) => observed.push(event))
    hub.subscribe((event) => published.push(event))
    const pace = new Pace()
    stop = await startWatching(repo.ctx, hub, pace)
    const staged = `${live}.${randomUUID()}.tmp`
    await writeFile(staged, "ready\n")
    await rename(staged, live)
    await repo.ctx.fs.atomicWrite(gate, '{"kind":"question"}\n')
    await writeFile(plan, "After in-place edit\n")
    await received(
      () =>
        published.some((event) => event.path === live) &&
        published.some((event) => event.path === gate) &&
        observed.some((event) => event.path === plan),
    )
    expect(published.filter((event) => event.path === live)).toEqual([
      { type: "live-changed", path: live },
    ])
    expect(published.filter((event) => event.path === gate)).toEqual([
      { type: "gate-opened", path: gate },
    ])
    expect(observed.filter((event) => event.path === gate)).toEqual([
      { type: "gate-opened", path: gate },
    ])
    expect(observed.filter((event) => event.path === live)).toEqual([
      { type: "live-changed", path: live },
    ])
    expect(observed.some((event) => event.path === staged)).toBe(false)
    const count = observed.length
    const callbacks = native.filter(({ root }) => live.startsWith(`${root}${sep}`))
    expect(callbacks.length).toBeGreaterThan(0)
    for (const { root, call } of callbacks) {
      call("rename", relative(root, live))
      call("rename", relative(root, gate))
      call("rename", relative(root, staged))
    }
    expect(observed.length).toBe(count)
    manualBeats = true
    pace.factor = 2
    const plans = observed.filter((event) => event.path === plan).length
    await writeFile(plan, "Changed after resource back-off\n")
    metadata = 0
    expect(recoverBeat).toBeDefined()
    recoverBeat?.()
    expect(metadata).toBe(0)
    expect(observed.filter((event) => event.path === plan)).toHaveLength(plans)
    recoverBeat?.()
    expect(observed.filter((event) => event.path === plan)).toHaveLength(plans + 1)
    const stoppedCount = observed.length
    stop()
    stop = undefined
    await repo.ctx.fs.atomicWrite(gate, '{"kind":"changed after stop"}\n')
    for (const { root, call } of callbacks) call("rename", relative(root, gate))
    recoverBeat?.()
    recoverBeat?.()
    expect(observed.length).toBe(stoppedCount)
  } finally {
    globalThis.setInterval = realInterval
    stop?.()
    await w.cleanup()
  }
})

test("each recovery beat caps metadata work, prunes private run traffic, and closes an interrupted scan", async () => {
  const w = await world()
  try {
    const root = join(w.root, "publications")
    const runs = join(root, "runs")
    await mkdir(join(runs, "one", "replay"), { recursive: true })
    await writeFile(join(runs, "one", "replay", "private.json"), "private")
    await writeFile(join(runs, "one", "run.json"), "public")
    await Promise.all(
      Array.from({ length: 400 }, (_, index) => writeFile(join(root, `note-${index}.md`), "note")),
    )
    await fileClockPassed(w.root)
    const changes: string[] = []
    const recovery = new PublicationRecovery(runs, (path) => changes.push(path))
    recovery.setRoots([root, runs])
    let complete = false
    while (!complete) {
      metadata = 0
      complete = recovery.tick(false)
      expect(metadata).toBeLessThanOrEqual(PUBLICATION_WORK_LIMIT)
    }
    expect(opened.some((path) => path.endsWith(`${sep}replay`))).toBe(false)
    if (process.env.QUALITYLAYER_CI_DIAGNOSTICS) {
      const cutoff = (recovery as unknown as { startedAt: bigint }).startedAt
      await Bun.write(
        join(process.env.QUALITYLAYER_CI_DIAGNOSTICS, "watch-seed.json"),
        JSON.stringify({
          cutoffNs: String(cutoff),
          wallNowMs: Date.now(),
          performanceNowMs: performance.timeOrigin + performance.now(),
          changes: changes.map((path) => {
            const info = realFs.lstatSync(path, { bigint: true })
            return { path, ctimeNs: String(info.ctimeNs), deltaNs: String(info.ctimeNs - cutoff) }
          }),
        }),
      )
    }
    expect(changes).toEqual([])
    expect(openDirectories).toBe(0)
    const staged = join(root, `committed.json.${randomUUID()}.tmp`)
    await writeFile(staged, "Staging stays private across a recovery sweep.")
    complete = false
    while (!complete) {
      metadata = 0
      complete = recovery.tick()
      expect(metadata).toBeLessThanOrEqual(PUBLICATION_WORK_LIMIT)
    }
    expect(changes).toEqual([])
    const committed = join(root, "committed.json")
    await rename(staged, committed)
    const inPlace = join(root, "note-0.md")
    await writeFile(inPlace, "Changed in place")
    const run = join(runs, "one", "run.json")
    await writeFile(run, "Changed public run")
    await writeFile(join(runs, "one", "replay", "private.json"), "Changed private replay")
    complete = false
    while (!complete) {
      metadata = 0
      complete = recovery.tick()
      expect(metadata).toBeLessThanOrEqual(PUBLICATION_WORK_LIMIT)
    }
    expect(changes.sort()).toEqual([committed, inPlace, run].sort())
    recovery.notice(committed)
    recovery.notice(inPlace)
    expect(changes.length).toBe(3)
    metadata = 0
    expect(recovery.tick()).toBe(false)
    expect(metadata).toBeLessThanOrEqual(PUBLICATION_WORK_LIMIT)
    recovery.stop()
    expect(openDirectories).toBe(0)
    metadata = 0
    recovery.tick()
    recovery.notice(join(root, "note-0.md"))
    expect(metadata).toBe(0)
    expect(changes.length).toBe(3)
    const removed: string[] = []
    const removedRecovery = new PublicationRecovery(runs, (path) => removed.push(path))
    removedRecovery.setRoots([root])
    removedRecovery.setRoots([])
    await writeFile(inPlace, "Removed root's late callback")
    removedRecovery.notice(inPlace)
    expect(removed).toEqual([])
    removedRecovery.stop()
  } finally {
    await w.cleanup()
  }
})
