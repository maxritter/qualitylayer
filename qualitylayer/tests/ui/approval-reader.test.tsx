import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { Item } from "../../src/core/items.ts"
import type { TaskSurfaceProps } from "../../src/ui/interaction/props.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { detail, pendingGate } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { api } = await import("../../src/ui/api.ts")
const { TaskWorkspace } = await import("../../src/ui/interaction/TaskWorkspace.tsx")
const { YourTurn } = await import("../../src/ui/turn/YourTurn.tsx")
const { DocumentWorkspace } = await import("../../src/ui/docs/DocumentWorkspace.tsx")
const { DocReader } = await import("../../src/ui/reader/DocReader.tsx")
const { TaskTopBar } = await import("../../src/ui/shell/TaskTopBar.tsx")
const { publishTurn, resetTurnProjection } = await import("../../src/ui/turn/projection.ts")
const { setDocumentFullSize, setDocumentReturn } = await import("../../src/ui/docs/mode.ts")
afterEach(() => {
  rtl.cleanup()
  resetTurnProjection()
  setDocumentFullSize(false)
  setDocumentReturn(null)
})
afterAll(() => unmountDom(rtl))
const settled: Item = {
  id: "plan:decision:1",
  step: "plan",
  family: "decide",
  kind: "decision",
  kindLabel: "Engineering decision",
  what: "Use a task ledger",
  blocking: true,
  state: "settled",
  digest: "ledger",
  answers: { options: ["agree", "change"] },
  answer: { kind: "agree", at: 1 },
}
function surface(view: string, stage: "plan" | "implement" = "plan"): TaskSurfaceProps {
  const task = detail({
    stage,
    gate: stage === "plan" ? pendingGate("01-plan.md") : null,
    items: [settled],
    docs: [
      {
        name: "01-plan.md",
        label: "Plan",
        exists: true,
        status: "ready",
        approved: stage !== "plan",
      },
    ],
  })
  publishTurn(task.id, {
    batch: null,
    questions: [],
    answered: [],
    links: [],
    items: task.items ?? [],
    agreements: [],
    receipts: [],
  })
  return {
    task,
    view,
    api,
    version: 1,
    theme: "light",
    live: { busy: false, decide: mock(async () => true) } as never,
    step: {} as never,
    tabs: [],
    asks: { attention: null, onAction: () => {}, waking: false, pendingApproval: null },
    onRevealTurn: mock(() => {}),
    onOpen: mock(() => {}),
    onOpenDoc: mock(() => {}),
    onSidebar: mock(() => {}),
    onCopy: mock(() => {}),
    onFullScreen: mock(() => {}),
    reload: mock(() => {}),
  }
}

test("opening the document from the focused stage keeps reading mode after its header mounts", () => {
  const props = surface("01-plan.md")
  const openItem = { ...settled, state: "open" as const, answer: undefined }
  props.task = { ...props.task, items: [openItem] }
  publishTurn(props.task.id, {
    batch: null,
    questions: [],
    answered: [],
    links: [],
    items: [openItem],
    agreements: [],
    receipts: [],
  })
  const view = rtl.render(
    <TaskWorkspace now={<YourTurn {...props} />}>
      <DocumentWorkspace {...props}>
        <p>The whole Plan remains open</p>
      </DocumentWorkspace>
    </TaskWorkspace>,
  )
  rtl.act(() => setDocumentFullSize(true))
  expect(view.getByTestId("document-workspace").dataset.fullSize).toBe("true")
  expect(view.getByText("The whole Plan remains open")).toBeTruthy()
  expect(view.getByTestId("interaction-now").hidden).toBe(true)
})
function render(p: TaskSurfaceProps, markdown: string) {
  return rtl.render(
    <>
      <TaskTopBar {...p} />
      <TaskWorkspace now={<YourTurn {...p} />}>
        <DocumentWorkspace {...p}>
          <DocReader
            markdown={markdown}
            theme="light"
            loadArtifact={(path) => p.api.artifact(p.task.id, path)}
          />
        </DocumentWorkspace>
      </TaskWorkspace>
    </>,
  )
}
test("settled Plan items keep complete normal-size reading and one approval action", async () => {
  const p = surface("01-plan.md")
  const view = render(
    p,
    "# The full Plan\n\n## What changes\n\nKeep each agent call with its time.\n\n## How to try it\n\nRead the complete final section.",
  )
  expect(await view.findByText("Read the complete final section.")).toBeTruthy()
  expect(view.getByText("Keep each agent call with its time.")).toBeTruthy()
  expect(view.getByTestId("document-workspace").dataset.fullSize).toBe("false")
  expect(view.getAllByRole("button", { name: "Approve Plan" })).toHaveLength(1)
  expect(view.getByTestId("task-head").contains(view.getByTestId("plan-review-actions"))).toBe(true)
  expect(view.queryByTestId("approve-card")).toBeNull()
  expect(view.queryByTestId("decision-card")).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve Plan" }))
  expect(p.live.decide).toHaveBeenCalledWith("approved")
})

test("an answered feedback note does not require a hidden acknowledgement before Plan approval", async () => {
  const p = surface("01-plan.md")
  const note = {
    ...settled,
    id: "plan:note:feedback",
    kind: "note" as const,
    kindLabel: "Your feedback · answered",
    what: "Feedback received; no change requested.",
    state: "open" as const,
    answer: undefined,
    blocking: false,
    answers: { options: [] },
  }
  p.task = { ...p.task, items: [note] }
  publishTurn(p.task.id, {
    batch: null,
    questions: [],
    answered: [],
    links: [],
    items: [note],
    agreements: [],
    receipts: [],
  })
  const view = render(p, "# Plan\n\nThe full Plan remains open.")
  const button = view.getByRole("button", { name: "Approve Plan" }) as HTMLButtonElement
  expect(button.disabled).toBe(false)
  expect(view.queryByText(/choice still needs your answer/)).toBeNull()
  expect(view.queryByTestId("task-ask")).toBeNull()
  expect(view.getByText("The full Plan remains open.")).toBeTruthy()
  expect(p.live.decide).not.toHaveBeenCalled()
})
test("returning to the approved Plan keeps its complete rendered document in normal size", async () => {
  const p = surface("01-plan.md", "implement")
  const view = render(
    p,
    "# Plan\n\n## Done means\n\nThe complete agreed point.\n\n## Decided with you\n\nYour recorded answer.",
  )
  expect(await view.findByText("The complete agreed point.")).toBeTruthy()
  expect(view.getByText("Your recorded answer.")).toBeTruthy()
  expect(view.getByTestId("document-workspace").dataset.fullSize).toBe("false")
  expect(view.queryByRole("button", { name: "Approve Plan" })).toBeNull()
})
test("an active Plan question stays reachable instead of opening a past-step reader", async () => {
  const p = surface("01-plan.md")
  p.task = {
    ...p.task,
    stage: "plan",
    gate: null,
    items: [],
    question: {
      id: "q1",
      question: "Which shape should the output have?",
      choices: [{ label: "Small" }, { label: "Detailed" }],
      recommended: 0,
      number: 1,
      asked: Date.now(),
    },
  }
  const view = render(p, "# Plan\n\nThe saved Plan.")
  expect(await view.findByText("Which shape should the output have?")).toBeTruthy()
  expect(view.getByRole("button", { name: /Small/ })).toBeTruthy()
  expect(view.getByTestId("document-workspace").dataset.fullSize).toBe("false")
})
test("reading and Show in the first row preserve the selected decision", async () => {
  const p = surface("01-plan.md")
  p.task = {
    ...p.task,
    id: "proj~approval-reader-back",
    items: [1, 2].map((n) => ({
      ...settled,
      id: `plan:decision:${n}`,
      what: `Choice ${n}`,
      state: "open" as const,
      answer: undefined,
    })),
  }
  publishTurn(p.task.id, {
    batch: null,
    questions: [],
    answered: [],
    links: [],
    items: p.task.items ?? [],
    agreements: [],
    receipts: [],
  })
  const view = render(p, "# The Plan\n\nThe complete document.")
  rtl.fireEvent.click(view.getByRole("button", { name: "Next decision" }))
  expect(view.getByText("Choice 2")).toBeTruthy()
  expect(view.getByText("The complete document.")).toBeTruthy()
  // The way to the whole document stands in the card's helpers row, on the card's own measure.
  const context = view.getByRole("button", { name: "Read document context" })
  expect(context.closest(".fq-decision .qbc-help")).not.toBeNull()
  rtl.fireEvent.click(context)
  expect(await view.findByText("The complete document.")).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "Show" }))
  expect(view.getByText("Choice 2")).toBeTruthy()
  expect(view.getByTestId("document-workspace")).toBeTruthy()
})

test("the approval row names the active reviewer briefly and keeps Approve reachable", async () => {
  const p = surface("01-plan.md")
  p.task = {
    ...p.task,
    gate: {
      ...pendingGate("01-plan.md"),
      locked: "Approve unlocks when the Claude Code review is in (running 0:43)",
    },
    helpers: [
      {
        id: "review-plan",
        kind: "review",
        label: "Claude Code review",
        state: "running",
        started: Date.now(),
        at: Date.now(),
        line: "Reading the Plan",
        findings: null,
      },
    ],
  }
  const view = render(p, "# Plan\n\nReview the complete change.")
  const approve = view.getByRole("button", { name: /Approve Plan/ })
  expect((approve as HTMLButtonElement).disabled).toBe(false)
  expect(view.getByTestId("approve-review-badge").textContent).toContain("Reviewing")
  expect(view.getByTestId("plan-review-actions").textContent).not.toContain("Approve unlocks")
  expect(view.queryByRole("button", { name: "Give feedback" })).toBeNull()
})

test("legacy final Plan approval transport yields to the single header action and complete Plan", async () => {
  const p = surface("01-plan.md")
  const q = {
    id: "legacy-approval",
    question: "Approve the Plan?",
    choices: [{ label: "Approve" }, { label: "Request changes" }],
    recommended: 0,
    number: 1,
    asked: 1,
    gate: "01-plan.md",
    gateId: p.task.gate?.id,
  }
  p.task = { ...p.task, question: q }
  publishTurn(p.task.id, {
    batch: {
      id: "old-plan-approval",
      asked: 1,
      agent: null,
      session: null,
      questions: [q],
      links: [{ questionId: q.id, points: [] }],
    },
    questions: [q],
    answered: [],
    links: [],
    items: p.task.items ?? [],
    agreements: [],
    receipts: [],
  })
  const view = render(p, "# Plan\n\nRead the whole approved scope here.")
  expect(await view.findByText("Read the whole approved scope here.")).toBeTruthy()
  expect(view.queryByText("Approve the Plan?")).toBeNull()
  expect(view.queryByTestId("question-batch")).toBeNull()
  expect(view.getAllByRole("button", { name: "Approve Plan" })).toHaveLength(1)
  expect((view.getByRole("button", { name: "Approve Plan" }) as HTMLButtonElement).disabled).toBe(
    false,
  )
})
