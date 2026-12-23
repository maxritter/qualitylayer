// What the person sees of a Plan with no Done means step: a line on the Plan before they approve it,
// a line on the final page, and no words that something was proven. The untraced files of the code
// review stand under their own heading.
import { afterAll, afterEach, expect, test } from "bun:test"
import type { WalkFile } from "../../src/core/review/walkthrough.ts"
import type { StepLive } from "../../src/ui/step-page/live.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { pageOf } from "../helpers/stepPageFixture.ts"
import { walkthroughView } from "../helpers/walkthroughView.ts"

const rtl: Rtl = await mountDom()
const { PlanStepPage } = await import("../../src/ui/steps/plan/Page.tsx")
const { ReviewStepPage } = await import("../../src/ui/steps/verify/ReviewPage.tsx")
const { stepDocumentOf } = await import("../../src/ui/step-page/document.ts")
const { stepState } = await import("../../src/ui/step-page/state.ts")
const { demoTask, taskSections, TASK_FILES, DEMO_TASK_ID } = await import(
  "../../src/ui/demo/task/index.ts"
)
const { createDemoApi } = await import("../../src/ui/demo/api.ts")
const { rowsOf } = await import("../../src/ui/timeline/Walkthrough.tsx")
const { factsOf, whyOf, whyOfPart } = await import("../../src/ui/review-workspace/details.ts")

afterEach(() => {
  rtl.cleanup()
  localStorage.clear()
})
afterAll(() => unmountDom(rtl))

const LIVE = {
  copy: () => {},
  theme: "light",
  busy: false,
  answer: () => {},
} as unknown as StepLive
const STEP = "| Step | Action | Expected |\n|---|---|---|\n| A1 | Run it | it exits 0 |\n"

function plan(sections: string) {
  const task = demoTask("plan-work")
  const base = stepDocumentOf(task, "plan")
  if (base === null) throw new Error("no plan document")
  const markdown = `# Plan: one flag\n\n## Summary\n\n- The CLI prints its version.\n\n${sections}`
  const doc = { ...base, markdown, ...pageOf(markdown) }
  return rtl.render(
    <PlanStepPage
      task={task}
      document={doc}
      sections={taskSections(TASK_FILES.plan, markdown) ?? null}
      state={stepState(task, doc, { mode: "live" })}
      mode="live"
      live={LIVE}
    />,
  )
}

test("the Plan says once that no step is written, whatever its criteria are called", () => {
  const elsewhere = plan("## Acceptance criteria\n\n- It prints the version.\n")
  expect(elsewhere.getAllByTestId("no-done-means-step")).toHaveLength(1)
  elsewhere.unmount()
  const pointsOnly = plan("## Done means\n\n### 1. It prints the version\n\nThe output shows it.\n")
  expect(pointsOnly.getAllByTestId("no-done-means-step")).toHaveLength(1)
  pointsOnly.unmount()
  const proven = plan(`## Done means\n\n### 1. It prints the version\n\n${STEP}`)
  expect(proven.queryByTestId("no-done-means-step")).toBeNull()
})

test("a Plan before its first section, already up for approval, is called unwritten", () => {
  const task = demoTask("plan-work")
  const base = stepDocumentOf(task, "plan")
  if (base === null) throw new Error("no plan document")
  const markdown = "# Plan\n\n## Summary\n\n<!-- fill: one line -->\n"
  const doc = { ...base, markdown, ...pageOf(markdown) }
  const state = stepState(task, doc, { mode: "live" })
  const page = (phase: "open" | "writing") =>
    rtl.render(
      <PlanStepPage
        task={task}
        document={doc}
        sections={taskSections(TASK_FILES.plan, markdown) ?? null}
        state={{
          ...state,
          working: false,
          preparing: { request: "Add a flag" },
          plan: state.plan && { ...state.plan, approve: { ...state.plan.approve, phase } },
        }}
        mode="live"
        live={LIVE}
      />,
    )
  const open = page("open")
  expect(open.getByTestId("step-quiet").textContent).toContain("The Plan is not written")
  open.unmount()
  expect(page("writing").getByTestId("step-quiet").textContent).toContain("Draft")
})

async function review(walk: ReturnType<typeof walkthroughView>) {
  const demo = createDemoApi(() => {}, "plan", {}, "verify")
  const task = await demo.api.task(DEMO_TASK_ID)
  const doc = stepDocumentOf(task, "verify")
  if (!doc) throw new Error("Missing Verify")
  return rtl.render(
    <ReviewStepPage
      task={task}
      document={doc}
      sections={taskSections(TASK_FILES.verify, doc.markdown) ?? null}
      state={stepState(task, doc, { mode: "live" })}
      mode="live"
      live={LIVE}
      api={Object.assign(demo.api, { walkthrough: async () => walk })}
    />,
  )
}

const file = (path: string, extra: Partial<WalkFile> = {}): WalkFile => ({
  path,
  status: "M",
  additions: 1,
  deletions: 0,
  tasks: [],
  stamp: path,
  ...extra,
})

test("the final page says nothing proves the change, and lists what cannot be traced", async () => {
  const base = walkthroughView()
  const view = await review({
    ...base,
    slices: base.slices.map((slice) => ({ ...slice, files: [] })),
    decided: [],
    fixes: [],
    points: [],
    acceptance: { ...base.acceptance, steps: [], points: [] },
    untraced: [file("src/a.ts", { untraced: true }), file("src/b.ts", { untraced: true })],
  })
  expect((await view.findByTestId("no-done-means-step")).textContent).toContain(
    "no Done means step",
  )
  expect(view.queryByTestId("fact-row")).toBeNull()
  const row = await view.findByTestId("review-stack-untraced")
  expect(row.textContent).toContain("Other changes")
  expect(row.textContent).toContain("2 files")
  expect((await view.findByTestId("review-code-row")).textContent).toContain("0 of 2 viewed")
})

test("a step a check proves passes, and its opened row says a check did, not a reviewer", async () => {
  const base = walkthroughView()
  const step = (id: string, checked: boolean) => ({
    id,
    n: Number(id.slice(1)),
    text: "Run it",
    action: "Run it",
    expected: "exits 0",
    evidence: [],
    ...(checked
      ? { check: { command: "app --version", at: 1_797_900_000_000, log: "records/step-A1.txt" } }
      : {}),
  })
  const withSteps = (second: boolean) => {
    const steps = [step("A1", true), step("A2", second)]
    const points = steps.map((row, index) => ({
      n: index + 1,
      text: `Point ${row.id}`,
      steps: [row],
    }))
    const acceptance = { run: null, mode: null, unjudged: "small" as const, steps, points }
    return { ...base, points: [], acceptance }
  }
  const half = await review(withSteps(false))
  expect((await half.findByTestId("acceptance-how")).textContent).toBe(
    "No fresh reviewer judged these steps: the change is small.",
  )
  expect(half.getAllByLabelText("Passed")).toHaveLength(1)
  rtl.fireEvent.click(half.getByText("Point A1"))
  const line = await half.findByTestId("step-checked")
  expect(line.textContent).toContain("Proven by a check, not a reviewer")
  expect(line.textContent).toContain("app --version")
  rtl.cleanup()
  const all = await review(withSteps(true))
  expect(await all.findAllByLabelText("Passed")).toHaveLength(2)
  expect(all.queryByTestId("acceptance-how")).toBeNull()
})

test("a change with no file says so instead of counting to zero", async () => {
  const base = walkthroughView()
  const view = await review({
    ...base,
    slices: base.slices.map((slice) => ({ ...slice, files: [] })),
    decided: [],
    fixes: [],
  })
  expect((await view.findByTestId("review-code-row")).textContent).toStartWith("No changed files")
})

test("Why it changed names the cards, never where the file stands", () => {
  const view = walkthroughView({ untraced: [file("lib/x.ts", { untraced: true })] })
  const facts = factsOf(view)
  const own = file("src/a.ts", { tasks: ["T1"] })
  const why = whyOf(own, { role: "slice", slice: 1 }, new Map([["T1", "Print it"]]))
  const working = { kind: "working", label: "Working tree" } as const
  expect(whyOfPart(why, working)).toEqual({ tasks: [{ id: "T1", title: "Print it" }], note: "" })
  expect(whyOfPart(why, { kind: "commit", label: "abc12345" }).note).toBe("commit abc12345")
  const untraced = whyOf(file("lib/x.ts", { untraced: true }), facts.get("lib/x.ts"), new Map())
  expect(untraced.note).toBe("Changed while this task was built, for example by a command.")
  expect(rowsOf(view).at(-1)?.title).toBe("Other changes")
})
