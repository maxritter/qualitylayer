import { expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { mkdir, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { docCache } from "../../src/server/doc-cache.ts"
import { Hub, type StreamEvent, startWatching } from "../../src/server/watch.ts"
import { world } from "../helpers/lastingWorld.ts"

async function received(events: StreamEvent[], accept: (event: StreamEvent) => boolean) {
  const deadline = Date.now() + 20_000
  while (!events.some(accept)) {
    if (Date.now() >= deadline)
      throw new Error(`Watcher receipt missing: ${JSON.stringify(events)}`)
    await Bun.sleep(10)
  }
}

test("atomic staging stays private while committed live, documents, artifacts and ordinary tmp files publish", async () => {
  const w = await world()
  let stop: (() => void) | undefined
  docCache.clear()
  try {
    const repo = await w.repo("atomic-watch")
    const task = await repo.task("Atomic watcher publication")
    const live = join(task.runtimeDir, "live", "cli.json")
    const plan = join(task.dir, "03-plan.md")
    const artifact = join(task.dir, "artifacts", "model", "index.html")
    const gate = join(task.runtimeDir, "gate.json")
    const heartbeat = join(task.runtimeDir, "question-heartbeat")
    await mkdir(join(task.runtimeDir, "live"))
    await mkdir(join(task.dir, "artifacts", "model"), { recursive: true })
    await writeFile(plan, "old plan\n")
    await docCache.read(repo.ctx, plan, "atomic-fixture", (text) => text)
    expect(docCache.size).toBe(1)
    const observed: StreamEvent[] = [],
      published: StreamEvent[] = []
    const hub = new Hub()
    hub.observe((event) => observed.push(event))
    hub.subscribe((event) => published.push(event))
    stop = await startWatching(repo.ctx, hub)
    const staged = `${live}.${randomUUID()}.tmp`
    const sentinel = join(task.runtimeDir, "observer-boundary.txt")
    await writeFile(staged, '{"command":"next"}\n')
    await writeFile(sentinel, "The staging file exists before commit.\n")
    await received(observed, (event) => event.path === sentinel)
    await rename(staged, live)
    await repo.ctx.fs.atomicWrite(plan, "new plan\n")
    await repo.ctx.fs.atomicWrite(artifact, "<h1>Committed artifact</h1>\n")
    await repo.ctx.fs.atomicWrite(gate, "{}\n")
    await repo.ctx.fs.atomicWrite(heartbeat, "ready\n")
    const ordinary = [
      join(task.dir, "editor.tmp"),
      join(task.dir, "notes.11111111-1111-1111-8111-111111111111.tmp"),
      join(task.dir, `notes.${randomUUID()}.tmp.keep`),
    ]
    for (const file of ordinary) await writeFile(file, "Ordinary source file.\n")
    for (const [path, type] of [
      [live, "live-changed"],
      [plan, "task-changed"],
      [artifact, "artifact-changed"],
      [gate, "gate-opened"],
      [heartbeat, "live-changed"],
    ]) {
      await received(observed, (event) => event.path === path && event.type === type)
    }
    for (const file of ordinary) await received(observed, (event) => event.path === file)
    expect(docCache.size).toBe(0)
    expect(await docCache.read(repo.ctx, plan, "atomic-fixture", (text) => text)).toBe("new plan\n")
    await received(published, (event) => event.type === "live-changed")
    expect(observed.filter((event) => event.path === staged)).toEqual([])
    expect(published.filter((event) => event.type === "live-changed")).toEqual([
      { type: "live-changed", path: live },
    ])
    const internal = /\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/
    expect(observed.filter((event) => internal.test(event.path ?? ""))).toEqual([])
    expect(published.filter((event) => internal.test(event.path ?? ""))).toEqual([])
    expect(
      published.some((event) => event.type === "artifact-changed" && event.path === artifact),
    ).toBe(true)
    expect(published.some((event) => event.type === "gate-opened" && event.path === gate)).toBe(
      true,
    )
  } finally {
    stop?.()
    docCache.clear()
    await w.cleanup()
  }
})
