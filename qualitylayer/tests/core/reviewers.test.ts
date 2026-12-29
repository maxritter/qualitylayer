// Who reads a change before the person does: nobody for a small one, a fresh reviewer for a risky or big
// one, and whoever the person's settings name.

import { afterAll, expect, test } from "bun:test"
import { writeConfig } from "../../src/core/config.ts"
import { reviewersDue } from "../../src/core/done/reviewers.ts"
import { approve, cleanWorlds, planned, world } from "../helpers/stopWorld.ts"
import { TASK_PLAN } from "../helpers/taskDocs.ts"

afterAll(cleanWorlds)

const files = (count: number, path = (n: number) => `src/part-${n}.ts`) =>
  Array.from({ length: count }, (_, n) => path(n))

type Given = { plan?: string; text?: string; mode?: "off" | "auto" | "always"; words?: string[] }

async function seats(changed: string[], given: Given = {}) {
  const { plan, text = "x()\n", mode = "auto", words = [] } = given
  const w = await world()
  await writeConfig(w.ctx, { independentReview: { enabled: mode !== "off", mode } })
  const task = await approve(w, (await planned(w, plan)).task.slug)
  for (const path of changed) await Bun.write(`${w.cwd}/${path}`, text)
  return (await reviewersDue(w.ctx, { ...task, overrides: words })).seats
}

test("a small change has no reviewer; a sensitive place, a trust boundary, many files or many lines bring one", async () => {
  expect(await seats(["src/main.ts"])).toEqual([])
  expect(await seats(files(8))).toEqual([])
  expect(await seats(files(9))).toEqual(["independent"])
  // Tests, docs and lockfiles do not make a change big.
  expect(await seats([...files(12, (n) => `tests/part-${n}.test.ts`), "bun.lock"])).toEqual([])
  expect(await seats(["src/main.ts"], { text: "x()\n".repeat(401) })).toEqual(["independent"])
  const both: Awaited<ReturnType<typeof seats>> = ["independent", "security"]
  expect(await seats(["src/auth/session.ts"])).toEqual(both)
  expect(await seats([".github/workflows/ci.yml"])).toEqual(both)
  const plan = TASK_PLAN.replace("**Trust boundary:** none", "**Trust boundary:** a webhook")
  expect(await seats(["src/main.ts"], { plan })).toEqual(both)
})

test("the person's setting and words count over the size of a change", async () => {
  const sensitive = ["src/auth/session.ts"]
  expect(await seats(sensitive, { mode: "off" })).toEqual(["security"])
  expect(await seats(sensitive, { mode: "off", words: ["-security"] })).toEqual([])
  expect(await seats(["src/main.ts"], { mode: "always" })).toEqual(["independent"])
})
