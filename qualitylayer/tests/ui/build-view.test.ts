// The page of a build as data: what runs, what is done and what waits comes from the task's records,
// several steps can run at once, and nothing is said that no record says.

import { describe, expect, test } from "bun:test"
import type { Note } from "../../src/core/docs/build-log.ts"
import { stoppedSentence } from "../../src/core/run/contracts.ts"
import type { TaskDetail } from "../../src/ui/api.ts"
import { factWords } from "../../src/ui/shell/bar-facts.ts"
import { clipTitle } from "../../src/ui/steps/implement/BuildPills.tsx"
import { decisionRows, limitRows } from "../../src/ui/steps/implement/decisions.ts"
import { buildMeta } from "../../src/ui/steps/implement/meta.ts"
import { startOf } from "../../src/ui/steps/implement/StackGraph.tsx"
import { noteOf } from "../../src/ui/steps/implement/StepRow.tsx"
import { stopLine } from "../../src/ui/steps/implement/stop-line.ts"
import {
  type BoardStep,
  buildIsWhole,
  buildView,
  restingView,
} from "../../src/ui/steps/implement/view.ts"
import { countsOf, standsWords } from "../../src/ui/steps/implement/view-read.ts"
import { clockWords, workFacts } from "../../src/ui/steps/progress/work-facts.ts"
import {
  activity,
  BUILD,
  buildTask,
  card,
  done,
  FOUR,
  gone,
  MIN,
  NOW,
  step,
} from "../helpers/buildTask.ts"

const two = [activity(2, "T4", 18, "the test first"), activity(3, "T6", 5, "reading the logs")]
const statuses = (steps: readonly BoardStep[]) => steps.map(({ status }) => status)
const facts = (task: TaskDetail, starting = false) =>
  workFacts(task, BUILD, NOW, starting).map(factWords)
const began = (minutes: number) => ({
  events: [{ ts: NOW - minutes * MIN, from: "plan", to: "implement", event: "stage" }],
})

describe("the steps", () => {
  test("two run at once, each with its own time and its agent's words", () => {
    const { steps } = buildView(buildTask(FOUR, { activity: two }), true, NOW)
    expect(statuses(steps)).toEqual(["done", "run", "run", "wait"])
    expect(steps.map((each) => noteOf(each, steps, NOW))).toEqual([
      "",
      "18 min",
      "5 min",
      "after steps 2, 3",
    ])
    expect(steps[1]?.cards.map(({ state, line }) => [state, line])).toEqual([
      ["done", undefined],
      ["building", "the test first"],
      ["next", undefined],
    ])
    expect(countsOf({ steps, columns: [] })).toEqual({ done: 3, total: 7, running: 2, steps: 1 })
  })

  test("two tasks of one step run at once, each with its agent's words", () => {
    const same = [activity(2, "T5", 18, "the page"), activity(2, "T4", 18, "the test first")]
    const view = buildView(buildTask(FOUR, { activity: same }), true, NOW)
    expect(statuses(view.steps)).toEqual(["done", "run", "wait", "wait"])
    expect(view.steps[1]?.cards.map(({ state, line }) => [state, line])).toEqual([
      ["done", undefined],
      ["building", "the test first"],
      ["building", "the page"],
    ])
    expect(countsOf(view).running).toBe(2)
    expect(facts(buildTask(FOUR, { activity: same }))).toEqual([
      "Step 2 of 4 Step 2 takeaway",
      "18 min",
    ])
  })

  test("an older machine names only the steps: their tasks somebody reported on are in work", () => {
    const reported = (id: string, minutes: number) =>
      card(id, { state: "building", started: NOW - minutes * MIN })
    const slices = [
      step(1, [card("T1", { ...done, started: NOW - 60 * MIN })]),
      step(2, [reported("T2", 18), card("T3")]),
      step(3, [reported("T4", 5)]),
      // Its report is old: the machine no longer names the step.
      step(4, [reported("T5", 50)]),
    ]
    const older = buildTask(slices, { builder: { task: "T4", line: "reading the logs", at: NOW } })
    const progress = { ...older.live?.progress, activity: undefined, activeSlices: [2, 3] }
    const task = { ...older, live: { ...older.live, progress } } as TaskDetail
    const view = buildView(task, true, NOW)
    expect(statuses(view.steps)).toEqual(["done", "run", "run", "wait"])
    expect(view.steps.map((each) => noteOf(each, view.steps, NOW)).slice(1, 3)).toEqual([
      "18 min",
      "5 min",
    ])
    expect(view.steps[2]?.cards[0]?.line).toBe("reading the logs")
    expect(countsOf(view).running).toBe(2)
  })

  test("a waiting step names only the steps that still hold it", () => {
    const slices = [
      step(1, [card("T1", done)]),
      step(2, [card("T2")]),
      step(3, [card("T3")], { dependsOn: [1, 2] }),
    ]
    const { steps } = buildView(buildTask(slices), true, NOW)
    expect(noteOf(steps[2] as BoardStep, steps, NOW)).toBe("after step 2")
    expect(standsWords(steps[2] as BoardStep)).toBe("After steps 1, 2")
  })

  test("without fresh reports the card the builder named last is in work, until it is ticked", () => {
    const named = (task: string) => ({ builder: { task, line: "saving", at: NOW } })
    expect(statuses(buildView(buildTask(FOUR, named("T6")), true, NOW).steps)).toEqual([
      "done",
      "progress",
      "run",
      "wait",
    ])
    expect(statuses(buildView(buildTask(FOUR, named("T3")), true, NOW).steps)).toEqual([
      "done",
      "progress",
      "wait",
      "wait",
    ])
  })

  test("a finished step counts its committed files, or the changed ones its cards name", () => {
    const task = buildTask(FOUR, {}, { changedFiles: ["src/T1.ts", "src/T2.ts", "src/T4.ts"] })
    expect(buildView(task, true, NOW).steps.map(({ files }) => files)).toEqual([2, 0, 0, 0])
    const committed = buildTask([step(1, [card("T1", done)], { filesChanged: 18 })])
    expect(buildView(committed, true, NOW).steps[0]?.files).toBe(18)
  })

  test("a step or a card without its own name yet is left out, and the plan of steps is not whole", () => {
    const task = buildTask([
      step(1, [card("T1", done), card("T2", { title: "`T2`" })]),
      step(2, [card("T3")], { title: "Slice 2" }),
    ])
    const { steps } = buildView(task, true, NOW)
    expect(steps.map(({ cards }) => cards.length)).toEqual([1])
    // The card that has no name yet is still open.
    expect(statuses(steps)).toEqual(["progress"])
    expect(buildIsWhole(task)).toBe(false)
    expect(buildIsWhole(buildTask(FOUR))).toBe(true)
  })

  test("a view kept from while agents worked says that nobody works", () => {
    const kept = restingView(buildView(buildTask(FOUR, { activity: two }), true, NOW))
    expect(statuses(kept.steps)).toEqual(["done", "progress", "wait", "wait"])
    expect(countsOf(kept).running).toBe(0)
  })
})

describe("a build that stands still", () => {
  const limited = (resumeAt: number | null) =>
    buildTask(FOUR, {
      activity: two,
      signals: gone({ limit: { at: NOW - 60 * MIN, resetsAt: NOW + 90 * MIN, resumeAt } }),
    })
  const words = (task: TaskDetail) => stopLine(task, buildView(task, false, NOW), NOW)

  test("says where it stopped, what is kept and why", () => {
    const stopped = stoppedSentence("claude-code", { kind: "error", words: "Connection error" })
    const task = buildTask(
      FOUR,
      { activity: [two[0] as (typeof two)[0]], signals: gone() },
      { stopped },
    )
    expect(words(task)).toEqual({
      title: "Claude Code stopped in step 2",
      words: "1 of 3 tasks done · work kept · Connection error",
    })
    const { steps } = buildView(task, false, NOW)
    expect(steps[1]?.cards.map(({ state }) => state)).toEqual(["done", "stopped", "next"])
    expect(facts(task)).toEqual([])
  })

  test("the graph opens at the step in work, at the one stopped in, and at the start once all is done", () => {
    const at = (task: TaskDetail, active: boolean) => startOf(buildView(task, active, NOW).steps)?.n
    const third = [two[1] as (typeof two)[1]]
    expect(at(buildTask(FOUR, { activity: third }), true)).toBe(3)
    expect(at(buildTask(FOUR, { activity: third, signals: gone() }), false)).toBe(3)
    expect(at(buildTask([step(1, [card("T1", done)]), step(2, [card("T2", done)])]), true)).toBe(1)
  })

  test("leaves out a place or a reason nobody recorded", () => {
    expect(words(buildTask(FOUR, { signals: gone() }))).toEqual({
      title: "Claude Code stopped",
      words: "work kept",
    })
  })

  test("a limit pauses it when it goes on by itself, and stops it when it does not", () => {
    const goesOn = limited(NOW + 91 * MIN)
    expect(words(goesOn)?.title).toBe("Claude Code paused in step 2")
    expect(words(goesOn)?.words).toEndWith(
      `it goes on by itself at ${clockWords(NOW + 91 * MIN, NOW)}`,
    )
    expect(buildView(goesOn, false, NOW).steps[1]?.cards[1]?.halt).toBe("Paused")
    expect(facts(goesOn)).toEqual(["Claude Code waits for its limit to reset"])
    const stands = limited(null)
    expect(words(stands)?.title).toBe("Claude Code stopped in step 2")
    expect(words(stands)?.words).toEndWith(
      `its usage limit resets at ${clockWords(NOW + 90 * MIN, NOW)}`,
    )
  })
})

describe("the line of time", () => {
  test("since when it is built, and how often it was sent back", () => {
    const task = buildTask(FOUR, { activity: two }, began(40))
    expect(buildMeta(task, BUILD, NOW, false)).toMatch(
      /^Building · started \d+ \w+, \d\d:\d\d · 40 min so far$/,
    )
    const again = [
      ...began(90).events,
      { ts: NOW - 5 * MIN, from: "verify", to: "implement", event: "stage" },
    ]
    expect(buildMeta({ ...task, events: again }, BUILD, NOW, false)).toMatch(
      /^Building · round 2 started .* · 5 min so far$/,
    )
  })

  test("a stopped build says when it stopped and names the day once", () => {
    const task = buildTask(FOUR, { signals: gone() }, began(70))
    const line = buildMeta(task, BUILD, NOW, false)
    expect(line).toMatch(/^Stopped \d+ \w+, \d\d:\d\d · started /)
  })

  test("an App session on its way is an agent that starts, not nobody", () => {
    const task = {
      ...buildTask(FOUR, {}, began(1)),
      session: null,
      live: null,
    } as unknown as TaskDetail
    expect(buildMeta(task, BUILD, NOW, false)).toStartWith("Nobody works on it now")
    expect(buildMeta(task, BUILD, NOW, true)).toStartWith("The agent is starting")
    expect(facts(task, true)[0]).toBe("The agent is starting")
  })

  test("a finished one says how long it took and where the task is", () => {
    const events = [
      ...began(100).events,
      { ts: NOW - 10 * MIN, from: "implement", to: "verify", event: "stage" },
    ]
    const task = buildTask(FOUR, {}, { events, stage: "verify" })
    expect(buildMeta(task, BUILD, NOW, false)).toMatch(
      /^Built .* · took 1 h 30 min · now in Verify$/,
    )
  })
})

describe("the task's first row", () => {
  test("one step says its place and its own minutes, never the whole build's", () => {
    const task = buildTask(FOUR, { activity: [two[1] as (typeof two)[1]] }, began(200))
    expect(facts(task)).toEqual(["Step 3 of 4 Step 3 takeaway", "5 min"])
  })

  test("several steps are counted, without one time for all", () => {
    expect(facts(buildTask(FOUR, { activity: two }, began(200)))).toEqual(["2 steps in progress"])
  })

  test("a checking agent that stopped is said once, by the request beside the name", () => {
    const events = [{ ts: NOW - 20 * MIN, from: "implement", to: "verify", event: "stage" }]
    const task = buildTask(FOUR, { signals: gone() }, { events, stage: "verify" })
    const verify = { ...BUILD, surface: "verify", step: "verify" } as const
    const said = workFacts(task, verify, NOW).map(factWords)
    expect(said).toEqual([`started ${clockWords(NOW - 20 * MIN, NOW)}`])
  })

  test("a build that keeps no steps says since when it is built", () => {
    expect(facts(buildTask([], {}, began(20)))).toEqual(["Building", "20 min"])
  })
})

describe("what was decided and what stays open", () => {
  const note = (
    kind: Note["kind"],
    line: number,
    text: string,
    task: string | null = null,
  ): Note => ({ kind, line, text, task })

  test("only what changed the Plan or the cards, in order, with what it means for the approval", () => {
    const rows = decisionRows([
      note("agreed", 4, "Reuse the warehouse table. It has every day."),
      note("tactical", 2, "Cache for a minute; nothing you approved changes."),
      note("amended", 1, "Add the region to the key; nothing you approved changes."),
      note("amended", 3, "T5 reads by day; changes what you approved: one more table.", "T5"),
    ])
    expect(
      rows.map(({ kind, headline, detail, approved }) => [kind, headline, detail, approved.words]),
    ).toEqual([
      ["Plan amended", "Add the region to the key", "", "nothing you approved changes"],
      ["Build order", "T5 reads by day", "", "changes what you approved: one more table"],
      ["Plan agreed", "Reuse the warehouse table", "It has every day.", "you agreed"],
    ])
  })

  test("a later change of the same card stands for the earlier one", () => {
    const [row, ...others] = decisionRows([
      note("amended", 1, "Read by hour", "T5"),
      note("amended", 2, "Read by day", "T5"),
    ])
    expect(others).toEqual([])
    expect(row?.headline).toBe("Read by day")
    expect(row?.replaced).toEqual(["Read by hour"])
  })

  test("limits are the lines of a list; a sentence that says there are none is none", () => {
    expect(limitRows("None.")).toEqual([])
    expect(limitRows("- T10 · Two days have no logs.\n- The page is English only.")).toEqual([
      { key: "limit-0", card: "T10", text: "Two days have no logs." },
      { key: "limit-1", card: null, text: "The page is English only." },
    ])
  })
})

test("a long title in the pill ends at a word and never inside code", () => {
  expect(clipTitle("Save a limit")).toBe("Save a limit")
  const long =
    "Save the limit of every account with `applyLimitToEveryAccountOfTheWorkspace` at once"
  expect(clipTitle(long)).toBe("Save the limit of every account with…")
})
