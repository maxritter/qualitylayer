// The build at a glance: the slice and the task within it, read from the build session's own
// progress lines and the Plan's boxes.

import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { reportBuild } from "../../src/core/helpers.ts"
import {
  buildActivity,
  buildProgressOf,
  placeWords,
  progressWords,
  readBuildProgress,
} from "../../src/core/live/progress.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { createTask } from "../../src/core/task/store.ts"
import { writeCardsTo } from "../helpers/cardFiles.ts"
import { FIXTURE_CARDS } from "../helpers/fixtures.ts"
import { memCtx } from "../helpers/memCtx.ts"

const MIN = 60_000

/** Ten slices; slices 1 and 2 done (T1..T6), slice 3 holds T7..T13 with its first three done. */
function plan() {
  const slices = []
  let id = 1
  for (let n = 1; n <= 10; n++) {
    const count = n === 3 ? 7 : 3
    const tasks = []
    for (let i = 0; i < count; i++, id++)
      tasks.push({ id: `T${id}`, checked: n < 3 || (n === 3 && i < 3) })
    slices.push({ n, tasks })
  }
  return slices
}

describe("build progress", () => {
  test("step 3 of 10 · task 4 of 7 (T10): the task the builder named, counted within its slice", () => {
    const p = buildProgressOf({ slices: plan(), current: "T10" })
    expect(placeWords(p)).toBe("step 3 of 10 · task 4 of 7 (T10)")
    expect(progressWords(p)).toEqual({ place: "step 3 of 10 · task 4 of 7 (T10)" })
    expect(p.slice).toEqual({ n: 3, at: 3 })
    expect(p.task).toEqual({ id: "T10", at: 4, of: 7 })
    expect(p.done).toBe(9)
    expect(p.total).toBe(34)
    expect(p.underWay).toBe(0)
  })

  test("the cards under way follow the place, and say nothing when there are none", () => {
    const p = buildProgressOf({ slices: plan(), current: "T10" })
    expect(placeWords({ ...p, underWay: 3 })).toBe("step 3 of 10 · task 4 of 7 (T10) · 3 under way")
    expect(placeWords({ ...p, underWay: 0 })).toBe("step 3 of 10 · task 4 of 7 (T10)")
    const none = buildProgressOf({
      slices: [{ n: 1, tasks: [{ id: "T1", checked: true }] }],
      current: null,
    })
    expect(placeWords({ ...none, underWay: 1 })).toBe("1 of 1 tasks done · 1 under way")
  })

  test("a slice built out of its turn is named by its own number, as the App's pill names it", () => {
    // Twelve slices; only slice 2 is finished, and the builder works on the last one, added later.
    const slices = Array.from({ length: 12 }, (_, at) => ({
      n: at + 1,
      tasks: [
        { id: `T${at * 2 + 1}`, checked: at === 1 },
        { id: `T${at * 2 + 2}`, checked: at === 1 },
      ],
    }))
    const p = buildProgressOf({ slices, current: "T23" })
    expect(p.slice).toEqual({ n: 12, at: 12 })
    expect(placeWords(p)).toBe("step 12 of 12 · task 1 of 2 (T23)")
    expect(p.done).toBe(2)
  })

  test("without a named task it is the first open box", () => {
    const p = buildProgressOf({ slices: plan(), current: null })
    expect(p.task?.id).toBe("T10")
    expect(buildProgressOf({ slices: plan(), current: "T1" }).task?.id).toBe("T10")
  })

  test("a finished build has no place, only its count", () => {
    const slices = [{ n: 1, tasks: [{ id: "T1", checked: true }] }]
    const p = buildProgressOf({ slices, current: null })
    expect(p.slice).toBeNull()
    expect(p.task).toBeNull()
    expect(placeWords(p)).toBe("1 of 1 tasks done")
  })

  test("a one-slice plan reads step 1 of 1", () => {
    const slices = [
      {
        n: 1,
        tasks: [
          { id: "T1", checked: true },
          { id: "T2", checked: false },
        ],
      },
    ]
    expect(placeWords(buildProgressOf({ slices, current: null }))).toBe(
      "step 1 of 1 · task 2 of 2 (T2)",
    )
  })
})

describe("the slices the build session reported on", () => {
  async function fixture() {
    const mem = memCtx()
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error("No fixture repository")
    const made = await createTask(mem.ctx, repo.data, "build timing")
    const task = { ...made, stage: "implement" as const }
    return { mem, task }
  }
  const slices = [
    {
      n: 6,
      tasks: [
        { id: "T16", checked: true },
        { id: "T17", checked: false },
      ],
    },
  ]

  test("a slice with a recent report on an open task is active; an old report expires", async () => {
    const { mem, task } = await fixture()
    await reportBuild(mem.ctx, task, { task: "T17", line: "second card" })
    expect((await buildActivity(mem.ctx, task, slices)).rows.map((row) => row.slice)).toEqual([6])
    mem.clock.set(mem.clock.now() + 29 * MIN)
    expect((await buildActivity(mem.ctx, task, slices)).rows).toHaveLength(1)
    mem.clock.set(mem.clock.now() + 2 * MIN)
    expect((await buildActivity(mem.ctx, task, slices)).rows).toEqual([])
  })

  test("a report on a ticked task says nothing about its slice", async () => {
    const { mem, task } = await fixture()
    await reportBuild(mem.ctx, task, { task: "T16", line: "first card" })
    expect((await buildActivity(mem.ctx, task, slices)).rows).toEqual([])
  })

  test("every open task reported on is a row of its own, so the count and the rows agree", async () => {
    const { mem, task } = await fixture()
    const both = [
      {
        n: 6,
        tasks: [
          { id: "T16", checked: false },
          { id: "T17", checked: false },
        ],
      },
    ]
    const began = mem.clock.now()
    await reportBuild(mem.ctx, task, { task: "T16", line: "first card" })
    mem.clock.set(began + 2 * MIN)
    await reportBuild(mem.ctx, task, { task: "T17", line: "second card" })
    const { rows, underWay } = await buildActivity(mem.ctx, task, both)
    expect(rows.map((row) => [row.slice, row.task, row.line, row.started])).toEqual([
      [6, "T17", "second card", began],
      [6, "T16", "first card", began],
    ])
    expect(underWay).toBe(2)
  })

  test("the live progress reader reads the Plan's boxes and the builder's latest task, and changes nothing", async () => {
    const { mem, task } = await fixture()
    const cards = FIXTURE_CARDS.replace(/\bT1\b/g, "T16")
      .replace(/\bT2\b/g, "T17")
      .replace(/\bT3\b/g, "T18")
      .replace(/Slice 1/g, "Slice 6")
      .replace(/Slice 2/g, "Slice 7")
      .replace("- [ ] T16", "- [x] T16")
      .replace("- [ ] T17", "- [x] T17")
    await writeCardsTo(mem.ctx.fs, join(task.dir, "agents/02-implement.md"), cards)
    await reportBuild(mem.ctx, task, { task: "T18", line: "third card" })
    const progress = await readBuildProgress(mem.ctx, task)
    expect(progress?.done).toBe(2)
    expect(progress?.task?.id).toBe("T18")
    expect(progress?.activeSlices).toEqual([7])
    expect(progress?.activity).toMatchObject([{ slice: 7, task: "T18", line: "third card" }])
    expect(progress?.underWay).toBe(1)
    expect(await readBuildProgress(mem.ctx, { ...task, stage: "verify" })).toBeNull()
    expect(await mem.ctx.fs.readFile(join(task.dir, "agents/02-implement.md"))).toBe(cards)
  })
})
