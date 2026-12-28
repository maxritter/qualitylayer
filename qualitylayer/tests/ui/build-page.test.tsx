// The page of a build as the person meets it: the step and the task in work stand open, what they open
// or close stays so while progress arrives, and every kind of build has something to show.

import { afterAll, afterEach, expect, test } from "bun:test"
import type { DocSections, TaskDetail } from "../../src/ui/api.ts"
import type { StepDocument } from "../../src/ui/step-page/document.ts"
import type { StagePlace } from "../../src/ui/steps/progress/place.ts"
import {
  activity,
  BUILD,
  buildTask,
  card,
  done,
  FOUR,
  gone,
  NOW,
  step,
} from "../helpers/buildTask.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { StageProgress } = await import("../../src/ui/steps/progress/StageProgress.tsx")

afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))

type Files = { document?: StepDocument | null; sections?: DocSections | null; place?: StagePlace }

const page = (
  task: TaskDetail,
  { document = null, sections = null, place = BUILD }: Files = {},
) => (
  <StageProgress
    task={task}
    view={place}
    document={document}
    sections={sections}
    frame={{ name: "Implement" }}
  />
)
const show = (task: TaskDetail, files?: Files) => rtl.render(page(task, files))
type View = ReturnType<typeof show>

const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim()
const click = (el: HTMLElement) => rtl.act(() => el.click())
const stepOf = (view: View, n: number) =>
  view.container.querySelector(`[data-slice="${n}"]`) as HTMLElement
const openSteps = (view: View) =>
  view
    .getAllByTestId("slice")
    .filter((row) => row.getAttribute("data-open") === "true")
    .map((row) => row.getAttribute("data-slice"))
const taskRow = (view: View, id: string) =>
  view.getByRole("button", { name: new RegExp(`^${id}: `) })
const expanded = (el: HTMLElement) => el.getAttribute("aria-expanded")

const atT4 = [activity(2, "T4", 18, "the test first")]

test("every step is open down to its tasks, the task in work with what the agent says", () => {
  const view = show(buildTask(FOUR, { activity: atT4 }))
  expect(openSteps(view)).toEqual(["1", "2", "3", "4"])
  expect(expanded(taskRow(view, "T4"))).toBe("true")
  expect(expanded(taskRow(view, "T5"))).toBe("false")
  expect(text(view.getByTestId("task-line"))).toBe("In workthe test first")
  expect(text(view.getByTestId("build-pills"))).toBe("3 of 7tasks1 runningT4Task T4 headline")
  expect(text(stepOf(view, 2))).toContain("18 min")
  expect(text(stepOf(view, 4))).toContain("after steps 2, 3")
})

test("what the person opened or closed stays while progress arrives, and across the graph", () => {
  const view = show(buildTask(FOUR, { activity: atT4 }))
  click(taskRow(view, "T5"))
  click(view.getByRole("button", { name: /Step 1 takeaway/ }))
  click(view.getByRole("button", { name: /Step 2 takeaway/ }))
  expect(openSteps(view)).toEqual(["3", "4"])

  // T4 is ticked, and step 3 starts beside step 2.
  const [first, second, ...rest] = FOUR
  const ticked = step(2, [card("T3", done), card("T4", done), card("T5")], { dependsOn: [1] })
  const later = [first, ticked, ...rest].filter((each) => each !== undefined)
  expect(second?.n).toBe(2)
  view.rerender(page(buildTask(later, { activity: [activity(2, "T5", 20), activity(3, "T6", 1)] })))
  expect(openSteps(view)).toEqual(["3", "4"])
  expect(text(view.getByTestId("build-pills"))).toContain("4 of 7")

  click(view.getByRole("radio", { name: "Graph" }))
  click(view.getByRole("radio", { name: "List" }))
  expect(openSteps(view)).toEqual(["3", "4"])
  click(view.getByRole("button", { name: /Step 2 takeaway/ }))
  expect(expanded(taskRow(view, "T5"))).toBe("true")
})

test("the pill leads to its task, from the graph too", () => {
  const view = show(buildTask(FOUR, { activity: atT4 }))
  click(view.getByRole("button", { name: /Step 2 takeaway/ }))
  click(view.getByRole("radio", { name: "Graph" }))
  click(rtl.within(view.getByTestId("build-now")).getByRole("button"))
  expect(openSteps(view)).toEqual(["1", "2", "3", "4"])
  expect(document.activeElement).toBe(taskRow(view, "T4"))
})

test("the agents' card opens part by part", () => {
  const cards = [
    card("T1", {
      testFirst: { kind: "test", text: "It fails today." },
      dod: ["It counts"],
      proof: "bun test",
    }),
  ]
  const view = show(buildTask([step(1, cards)], { activity: [activity(1, "T1", 1)] }))
  expect(view.queryByTestId("task-files")).toBeNull()
  click(view.getByRole("button", { name: /^Files/ }))
  click(view.getByRole("button", { name: /^Test first/ }))
  click(view.getByRole("button", { name: /^Done when/ }))
  expect(text(view.getByTestId("task-files"))).toBe("src/T1.ts")
  expect(text(view.getByTestId("task-test-first"))).toBe("It fails today.")
  expect(text(view.getByTestId("task-done-when"))).toBe("It countsverify: bun test")
  click(view.getByRole("button", { name: /^Files/ }))
  expect(view.queryByTestId("task-files")).toBeNull()
  // One step has no order to draw.
  expect(view.queryByRole("radio")).toBeNull()
})

test("a bug's cards say what their role means", () => {
  const cards = [card("T1", { ...done, role: "reproduce" }), card("T2", { role: "fix" })]
  const view = show(buildTask([step(1, cards)]))
  expect(view.getAllByTestId("task-role").map(text)).toEqual(["red as expected", "Fix"])
  view.rerender(
    page(buildTask([step(1, [cards[0], card("T2", { ...done, role: "fix" })] as never)])),
  )
  expect(view.getAllByTestId("task-role").map(text)).toEqual(["Reproduce", "fixed"])
})

test("the graph draws the recorded waves, and a step opens under it", () => {
  const task = buildTask(FOUR, { activity: atT4 })
  const at = (n: number) => ({ n, after: null })
  const timeline = { ...task.timeline, columns: [[at(1)], [at(2), at(3)], [at(4)]] }
  const view = show({ ...task, timeline } as TaskDetail)
  click(view.getByRole("button", { name: /Step 4 takeaway/ }))
  click(view.getByRole("radio", { name: "Graph" }))
  expect(
    view
      .getAllByTestId("implement-stack-wave")
      .map((wave) => wave.querySelectorAll("button").length),
  ).toEqual([1, 2, 1])
  const detail = () => text(view.getByTestId("implement-graph-detail"))
  expect(detail()).toStartWith("Step 2 · Step 2 takeaway")
  click(view.getByRole("button", { name: "Unlocks step 4" }))
  expect(detail()).toStartWith("Step 4 · Step 4 takeaway")
  click(view.getByRole("button", { name: "Show in list" }))
  expect(openSteps(view)).toEqual(["1", "2", "3", "4"])
})

test("a long step name that the graph cuts is there in full on hover", () => {
  const title = "Read the usage of every account from the warehouse, `daily` first"
  const view = show(buildTask([step(1, [card("T1")], { title }), step(2, [card("T2")])]))
  click(view.getByRole("radio", { name: "Graph" }))
  const name = view.getByTestId("implement-graph-step-1").querySelector("b")
  expect(name?.getAttribute("title")).toBe(title.replaceAll("`", ""))
})

test("half-written steps never replace the whole ones", () => {
  const view = show(buildTask(FOUR, { activity: atT4 }))
  view.rerender(page(buildTask([], { activity: atT4 })))
  expect(view.getAllByTestId("slice")).toHaveLength(4)
  expect(view.getByTestId("task-line")).toBeTruthy()
  // Once nobody works, nobody is said to work on the kept ones.
  view.rerender(page(buildTask([], { signals: gone() })))
  expect(view.getAllByTestId("slice")).toHaveLength(4)
  expect(view.container.querySelector('[data-status="run"], [data-state="building"]')).toBeNull()
})

test("a stopped build says where, and offers no second Continue", () => {
  const view = show(buildTask(FOUR, { activity: atT4, signals: gone() }))
  expect(text(view.getByTestId("build-stopped"))).toBe(
    "Claude Code stopped in step 21 of 3 tasks done · work kept",
  )
  expect(view.queryByRole("button", { name: "Continue" })).toBeNull()
  expect(view.queryByTestId("build-now")).toBeNull()
  expect(text(taskRow(view, "T4"))).toEndWith("Stopped")
})

const IMPLEMENT: StepDocument = {
  step: "implement",
  file: "02-implement.md",
  markdown: "# Implement",
  markers: [
    { name: "limits", args: "", fallback: "- T1 · Two days have no logs." },
  ] as unknown as StepDocument["markers"],
  blocks: [],
}
const SECTIONS: DocSections = {
  name: "02-implement.md",
  role: "implement",
  preamble: "",
  sections: [
    {
      title: "Program design",
      markdown: "## Program design\n\n### One middleware\n\nIt counts.",
      show: "detail",
      writer: "agent",
    } as DocSections["sections"][number],
  ],
}

test("what was decided, the limits, the design and the record stand under the steps", () => {
  const notes = [
    { kind: "agreed" as const, line: 1, task: null, text: "Reuse the table. It is whole." },
  ]
  const view = show(buildTask(FOUR, { notes }), { document: IMPLEMENT, sections: SECTIONS })
  const folds = view.getAllByTestId("step-fold").map((fold) => fold.getAttribute("data-fold"))
  expect(folds).toEqual(["Known limits", "Decided while building"])
  expect(text(view.getByTestId("decisions"))).toContain("Reuse the tablePlan agreedyou agreed")
  expect(text(view.container)).toContain("T1. Two days have no logs.")
  expect(text(view.container)).toContain("One middleware")
  click(view.getByRole("button", { name: "Details" }))
  expect(view.getByRole("button", { name: "Hide details" })).toBeTruthy()
  click(view.getByRole("button", { name: /^Build log/ }))
  expect(window.location.hash).toContain("02-implement.md")
})

test("a build without steps shows the agent's list, or what will stand here", () => {
  const todo = { at: NOW, items: [{ text: "Write the migration", state: "now" }] }
  const task = buildTask([])
  const signs = { ...task.live?.signals, todo }
  const view = show({ ...task, live: { ...task.live, signals: signs } } as unknown as TaskDetail)
  expect(text(view.getByTestId("stage-list"))).toContain("Write the migration")
  expect(text(view.getByTestId("build-page"))).toStartWith("Building · started")
  rtl.cleanup()

  const quiet = show({
    ...task,
    session: null,
    live: null,
    timeline: null,
  } as unknown as TaskDetail)
  expect(text(quiet.getByTestId("stage-list-empty"))).toBe(
    "The steps appear here as soon as the agent lists them.",
  )
})

test("a factory's own build stage over a task without a timeline is a smaller page, not an empty one", () => {
  const stage = { id: "make", displayName: "Make", surface: "build" }
  const attempt = {
    attemptId: "a1",
    stageId: "make",
    visit: 2,
    startedAt: NOW - 9e6,
    endedAt: NOW - 36e5,
  }
  const run = {
    factoryId: "acme/delivery",
    executingStageId: "ship",
    executingAttemptId: "a2",
    attempts: [attempt],
    pinnedSpec: { blueprint: { stages: { make: stage, ship: { displayName: "Ship it" } } } },
  }
  const place = { ...BUILD, stage, run, attempt } as unknown as StagePlace
  const view = show({ ...buildTask([]), timeline: null } as TaskDetail, { place })
  const said = text(view.getByTestId("build-page"))
  expect(said).toContain("took 1 h 30 min · now in Ship it")
  expect(said).toContain("The agent kept no list of steps.")
})
