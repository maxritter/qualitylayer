// What the App shows while a stage's checks run: each check as it starts and ends, for this round and
// this process only. The results themselves are the run's records; nothing but the App reads this.

import { expect, test } from "bun:test"
import { join } from "node:path"
import {
  clearSuiteProgress,
  readSuiteProgress,
  suiteWatch,
} from "../../src/core/factory-runtime/suite-progress.ts"
import { memCtx } from "../helpers/memCtx.ts"

const task = { runtimeDir: "/home/me/.qualitylayer/projects/p/t" }

test("each check is there from its start and gets its outcome, in order, side by side", async () => {
  const { ctx, clock } = memCtx()
  const watch = suiteWatch(ctx, task, "a1")
  const began = clock.now()
  await Promise.all([watch("types"), watch("tests")])
  const read = () => readSuiteProgress(ctx, task, "a1")
  expect((await read())?.steps).toEqual({ types: { started: began }, tests: { started: began } })
  clock.set(began + 5_000)
  await watch("types", { outcome: "passed", summary: "2 commands passed" })
  await watch("sonar", { outcome: "not-needed", summary: "Not run" })
  expect((await read())?.steps).toEqual({
    types: { started: began, ended: began + 5_000, outcome: "passed" },
    tests: { started: began },
    // Switched off: the App's row says it was not run.
    sonar: {
      started: began + 5_000,
      ended: began + 5_000,
      outcome: "not-needed",
      off: true,
    },
  })
  await clearSuiteProgress(ctx, task)
  expect(await read()).toBeNull()
})

test("another round's file, one whose process ended and a broken one say nothing", async () => {
  const { ctx } = memCtx()
  await suiteWatch(ctx, task, "a1")("types")
  expect(await readSuiteProgress(ctx, task, "a2")).toBeNull()
  expect(await readSuiteProgress(ctx, task, null)).toBeNull()
  expect(await readSuiteProgress(ctx, task, "a1", () => false)).toBeNull()
  await ctx.fs.writeFile(join(task.runtimeDir, "suite-progress.json"), "{")
  expect(await readSuiteProgress(ctx, task, "a1")).toBeNull()
})

test("a file that cannot be written costs the App a mark, never the suite", async () => {
  const { ctx } = memCtx()
  const full = {
    ...ctx,
    fs: {
      ...ctx.fs,
      atomicWrite: async () => {
        throw new Error("disk full")
      },
    },
  } as unknown as typeof ctx
  await suiteWatch(full, task, "a1")("types")
})
