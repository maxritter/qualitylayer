// One story at every moment: the demo's points, its steps and what the build settled on its own are the
// usage-billing story (demo/task/story-data.ts), and no list says something else than the page beside it.

import { describe, expect, test } from "bun:test"
import { demoTask } from "../../src/ui/demo/task/index.ts"
import { BUILD_DECISIONS, DONE_MEANS, SLICES } from "../../src/ui/demo/task/story-data.ts"
import { demoLanes, demoVerifyAgents } from "../../src/ui/demo/task/verify.ts"

type Moment = Parameters<typeof demoTask>[0]
const proof = (moment: Moment) => demoTask(moment).stops?.verify?.proof ?? []
const inState = (moment: Moment, state: string) =>
  proof(moment)
    .filter((row) => row.state === state)
    .map((row) => row.point)

describe("the points of the story", () => {
  const all = DONE_MEANS.map((point) => point.n)

  for (const moment of ["verify", "verify-outside", "pr-open", "pr-threads", "pr-merged"] as const)
    test(`${moment}: every point the person approved is proven`, () => {
      expect(proof(moment).map((row) => row.title)).toEqual(DONE_MEANS.map((point) => point.text))
      expect(inState(moment, "proven")).toEqual(all)
    })

  test("while agents check, the first points are proven and the rest are checked now", () => {
    const [proven, checking] = [
      inState("verify-checking", "proven"),
      inState("verify-checking", "checking"),
    ]
    expect(proven.length).toBeGreaterThan(0)
    expect(checking.length).toBeGreaterThan(0)
    expect([...proven, ...checking]).toEqual(all)
  })

  test("after the person's comment only the point it is about is checked again", () => {
    expect(inState("verify-rechecking", "checking")).toHaveLength(1)
    expect(inState("verify-rechecking", "proven")).toHaveLength(all.length - 1)
  })

  test("the agents' checklist and records say what the page says", () => {
    for (const moment of ["verify", "verify-checking", "verify-rechecking"] as const) {
      const rows = demoTask(moment).checklist?.groups.find((group) => group.id === "done")?.rows
      expect(rows?.map((row) => row.state === "passed")).toEqual(
        proof(moment).map((row) => row.state === "proven"),
      )
    }
    const judge = demoLanes("yours").find((lane) => lane.id === "judge")
    expect(judge?.result).toContain(`${all.length} of ${all.length}`)
    expect(demoVerifyAgents("yours")).not.toContain("yours to confirm")
  })
})

describe("decided while building", () => {
  const timeline = demoTask("verify").timeline
  const notes = timeline?.notes.filter((note) => note.kind !== "baseline") ?? []

  test("the build's lines are the story's, each under its step unless it changed the Plan", () => {
    expect(notes.map((note) => note.text)).toEqual(BUILD_DECISIONS.map((decision) => decision.what))
    const steps = notes.map(
      (note) =>
        timeline?.slices.find((step) => step.tasks.some((task) => task.id === note.task))?.n,
    )
    // A change to the Plan belongs to no task: that is how the page tells it from the build's own order.
    expect(steps).toEqual(
      BUILD_DECISIONS.map(({ step, plan }) => (plan === undefined ? step : undefined)),
    )
    expect(notes.filter((note) => note.task === null).map((note) => note.kind)).toEqual(
      BUILD_DECISIONS.flatMap(({ plan }) => plan ?? []),
    )
  })

  test("the build runs the story's steps", () => {
    expect(demoTask("now").timeline?.slices.map((step) => step.n)).toEqual(
      SLICES.map((step) => step.n),
    )
  })
})
