import { expect, test } from "bun:test"
import { listFactoryRuns, readFactoryPin } from "../../src/core/factory-runtime/pin-store.ts"
import { writeRunIndexEntry } from "../../src/core/factory-runtime/run-index.ts"
import type { Ctx } from "../../src/ctx.ts"
import { world } from "../helpers/lastingWorld.ts"

test("a run whose first read fails is still listed, because its folder is known twice", async () => {
  const w = await world({ offline: true })
  try {
    const repo = await w.repo("runs")
    const task = await repo.task("Plan")
    const pin = await readFactoryPin(repo.ctx, task.runtimeDir)
    if (!pin) throw new Error("The task has no run")
    await writeRunIndexEntry(repo.ctx, pin.run, task.runtimeDir)
    let failed = 0
    const busy: Ctx = {
      ...repo.ctx,
      fs: {
        ...repo.ctx.fs,
        readFile: async (path) => {
          if (path.endsWith("factory.lock.json") && failed++ === 0) throw new Error("EAGAIN")
          return repo.ctx.fs.readFile(path)
        },
      },
    }
    const runs = await listFactoryRuns(busy, pin.run)
    expect(runs.map(({ runId }) => runId)).toEqual([pin.run.runId])
    expect(failed).toBeGreaterThan(1)
  } finally {
    await w.cleanup()
  }
})
