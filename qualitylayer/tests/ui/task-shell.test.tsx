// The shell of a three-step task: the row of its three steps, the Files tab's Documents list with each file's state, the Reader's outline with its
// detail sections dimmed, and the cost tints.

import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import type { TaskCost } from "../../src/core/cost/labels.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { stageTabs } = await import("../../src/ui/model.ts")
const { StepTrack } = await import("../../src/ui/shell/StepTrack.tsx")
const { FilesTab } = await import("../../src/ui/docs/FilesTab.tsx")
const { documentStates } = await import("../../src/ui/docs/document-states.ts")
const { setDocumentFullSize, setDocumentRecord } = await import("../../src/ui/docs/mode.ts")
const { demoTask } = await import("../../src/ui/demo/task/index.ts")
const { CostTable, STEP_COLOUR } = await import("../../src/ui/CostPanel.tsx")
const { outlineOf, OutlineColumn, withSectionShow } = await import(
  "../../src/ui/reader/DocOutline.tsx"
)
const { DocReader } = await import("../../src/ui/reader/DocReader.tsx")

afterEach(() => {
  rtl.cleanup()
  setDocumentFullSize(false)
  setDocumentRecord(null)
})
afterAll(() => unmountDom(rtl))

const THREE = ["Plan", "Implement", "Verify"]

describe("the step tabs", () => {
  test("a task has three tabs in flow order", () => {
    const tabs = stageTabs(demoTask("plan-approve"))
    expect(tabs.map((tab) => tab.label)).toEqual(THREE)
    expect(tabs.map((tab) => tab.step)).toEqual(["plan", "implement", "verify"])
  })

  test("the tab of each step the task is past is done, the current one is the agent's or yours, the rest wait", () => {
    const tones = (moment: Parameters<typeof demoTask>[0]) =>
      stageTabs(demoTask(moment)).map((tab) => tab.tone)
    expect(tones("plan-work")).toEqual(["live", "todo", "todo"])
    // Ready to approve: the Plan is the person's.
    expect(tones("plan-approve")).toEqual(["you", "todo", "todo"])
    expect(tones("now")).toEqual(["done", "live", "todo"])
    expect(tones("verify")).toEqual(["done", "done", "you"])
  })

  test("the Plan tab opens its file, Implement and Verify their pages", () => {
    const tabs = stageTabs(demoTask("plan-approve"))
    expect(tabs.map((tab) => tab.key)).toEqual(["01-plan.md", "checkpoint", "verify"])
  })
})

describe("StepTrack", () => {
  test("three steps, the viewed one current, with its stage and round for a screen reader", () => {
    const task = demoTask("plan-approve")
    const open = mock()
    const view = rtl.render(<StepTrack tabs={stageTabs(task)} step="plan" onOpen={open} />)
    const nav = view.getByRole("navigation", { name: /steps/ })
    const buttons = rtl.within(nav).getAllByRole("button")
    expect(buttons.map((b) => b.textContent)).toEqual(THREE)
    expect(buttons.find((b) => b.getAttribute("aria-current") === "step")?.textContent).toBe("Plan")
    rtl.fireEvent.click(view.getByRole("button", { name: /Implement/ }))
    expect(open).toHaveBeenCalledWith("checkpoint")
  })

  test("the step the person is needed in is marked as theirs, the others are not", () => {
    const view = rtl.render(
      <StepTrack tabs={stageTabs(demoTask("plan-approve"))} step="plan" onOpen={() => {}} />,
    )
    const mine = [...view.getByRole("navigation").querySelectorAll("[data-who='you']")]
    expect(mine).toHaveLength(1)
    expect(mine[0]?.closest("button")?.textContent).toBe("Plan")
  })
})

describe("the Files tab's Documents", () => {
  const render = (moment: Parameters<typeof demoTask>[0]) => {
    const task = demoTask(moment)
    const open = mock()
    const view = rtl.render(
      <FilesTab task={task} view="01-plan.md" onOpen={open} artifacts={<p>Task artifacts</p>} />,
    )
    return { view, open, task }
  }
  const rows = (view: ReturnType<typeof rtl.render>) =>
    [...view.container.querySelectorAll("[data-testid='document-row']")].map((row) => [
      row.getAttribute("data-step"),
      row.getAttribute("data-state"),
    ])

  test("the three files are one step list, each with its state", () => {
    const { view } = render("plan-approve")
    expect(rows(view)).toEqual([
      ["plan", "your turn"],
      // The build session writes it after the approval: nothing yet while the Plan waits.
      ["implement", "not yet"],
      ["verify", "not yet"],
    ])
    expect(view.getAllByText("01-plan.md").length).toBeGreaterThan(0)
    expect(view.getByText("Task artifacts")).toBeTruthy()
  })

  test("a file is opened whole from its row; a step not reached has no button", () => {
    const { view, open } = render("plan-approve")
    rtl.fireEvent.click(view.getByRole("button", { name: /01-plan\.md/ }))
    expect(open).toHaveBeenCalledWith("01-plan.md")
    expect(view.queryByRole("button", { name: /02-implement\.md/ })).toBeNull()
    expect(
      view
        .getByText("Implement")
        .closest("[data-testid='document-row']")
        ?.getAttribute("aria-disabled"),
    ).toBe("true")
  })

  test("the count says how many of the three are written", () => {
    expect(render("plan-approve").view.getByText("1 of 3")).toBeTruthy()
    rtl.cleanup()
    // The Plan is not on disk while its first questions wait.
    expect(render("plan-q").view.getByText("0 of 3")).toBeTruthy()
  })

  test("the states come from where the task is and which files exist", () => {
    const states = (moment: Parameters<typeof demoTask>[0]) =>
      documentStates(demoTask(moment)).map((s) => s.state)
    expect(states("now")).toEqual(["done", "being written", "not yet"])
    expect(states("verify")).toEqual(["done", "done", "your turn"])
  })
})

describe("the Reader's outline", () => {
  const MD = `# Plan

## Summary

Text.

### A takeaway

More.

## Patterns to follow

Detail text.

## Risks

Detail too.
`

  test("a detail section is tagged in the outline and its subsections follow it", () => {
    const entries = withSectionShow(outlineOf(MD), [
      { title: "Summary", show: "lead" },
      { title: "Patterns to follow", show: "detail" },
      { title: "Risks", show: "detail" },
    ])
    expect(entries.map((e) => [e.text, e.show])).toEqual([
      ["Summary", "lead"],
      ["A takeaway", "lead"],
      ["Patterns to follow", "detail"],
      ["Risks", "detail"],
    ])
    const view = rtl.render(<OutlineColumn entries={entries} active={null} onJump={() => {}} />)
    const risks = view.getByRole("button", { name: /Risks/ })
    expect(risks.getAttribute("data-show")).toBe("detail")
    expect(risks.textContent).toContain("detail")
    expect(view.getByRole("button", { name: "Summary" }).getAttribute("data-show")).toBe("lead")
  })

  test("the Reader dims the detail sections and leaves the lead ones", () => {
    const view = rtl.render(
      <DocReader
        markdown={MD}
        theme="light"
        loadArtifact={async () => ""}
        dimmed={new Set(["patterns to follow", "risks"])}
      />,
    )
    const blocks = [...view.container.querySelectorAll("[data-testid='block']")]
    const state = (text: string) =>
      blocks.find((b) => b.textContent?.includes(text))?.getAttribute("data-section-show")
    expect(state("Text.")).toBeNull()
    expect(state("A takeaway")).toBeNull()
    expect(state("Patterns to follow")).toBe("detail")
    expect(state("Detail text.")).toBe("detail")
    expect(state("Detail too.")).toBe("detail")
  })
})

describe("the cost tints", () => {
  const line = (all: number) => ({
    tokens: { input: all, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 },
    all,
    usd: all / 1e6,
  })
  const step = (id: (typeof STEP_IDS)[number]) => ({
    step: id,
    ms: 60_000,
    ...line(1_000_000),
    session: null,
  })
  const STEP_IDS = ["plan", "implement", "verify"] as const
  const cost = {
    total: { ms: 180_000, ...line(3_000_000) },
    steps: STEP_IDS.map(step),
    helpers: [],
    checks: null,
    missing: 0,
  } as unknown as TaskCost

  test("every one of the three steps has its own row and its own tint", () => {
    expect(new Set(STEP_IDS.map((id) => STEP_COLOUR[id])).size).toBe(3)
    const view = rtl.render(<CostTable cost={cost} />)
    const table = rtl.within(view.getByTestId("cost-steps"))
    for (const label of THREE) expect(table.getAllByText(label).length).toBeGreaterThan(0)
  })
})
