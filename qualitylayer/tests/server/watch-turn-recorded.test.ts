// The run host records what a finished turn changed; the page hears it as one event, so it reads the
// changes then and never on a timer.
import { expect, test } from "bun:test"
import { join } from "node:path"
import { createRun, runDir } from "../../src/core/run/registry.ts"
import { recordTurnSnapshot } from "../../src/core/run/turn-snapshots.ts"
import { classify, Hub, type StreamEvent, startWatching } from "../../src/server/watch.ts"
import { world } from "../helpers/lastingWorld.ts"

test("a run's turn record is told apart from its other files", () => {
  const run = join("/home", "runs", "abc123")
  expect(classify(join(run, "turn-snapshots.json"))).toBe("turn-recorded")
  expect(classify(join(run, "run.json"))).toBe("run-changed")
  expect(classify(join(run, "turn-snapshots.json.4242.tmp"))).not.toBe("turn-recorded")
})

test("recording a turn publishes one turn-recorded event, and nothing of the store's staging file", async () => {
  const w = await world()
  let stop: (() => void) | undefined
  try {
    const repo = await w.repo("turn-record")
    const made = createRun(w.home, {
      agent: "claude-code",
      cwd: repo.dir,
      purpose: { kind: "terminal" },
      idempotencyKey: "turn-recorded",
    })
    const published: StreamEvent[] = []
    const hub = new Hub()
    hub.subscribe((event) => published.push(event))
    stop = await startWatching(repo.ctx, hub)
    const mark = (sequence: number) => ({
      at: new Date(1_800_000_000_000 + sequence * 1000).toISOString(),
      generation: 1,
      sequence,
    })
    expect(await recordTurnSnapshot(w.home, made.id, repo.dir, mark(1))).not.toBeNull()
    const deadline = Date.now() + 20_000
    while (!published.some((event) => event.type === "turn-recorded")) {
      if (Date.now() > deadline)
        throw new Error(`No turn-recorded event: ${JSON.stringify(published)}`)
      await Bun.sleep(10)
    }
    const recorded = published.filter((event) => event.type === "turn-recorded")
    expect(recorded).toEqual([
      { type: "turn-recorded", path: join(runDir(w.home, made.id), "turn-snapshots.json") },
    ])
    expect(published.some((event) => event.path?.endsWith(".tmp"))).toBe(false)
  } finally {
    stop?.()
    await w.cleanup()
  }
})
