import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { TaskSurfaceProps } from "../../src/ui/interaction/props.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { detail, pendingGate } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { ApproveCard } = await import("../../src/ui/turn/ApproveCard.tsx")
const { TaskTopBar } = await import("../../src/ui/shell/TaskTopBar.tsx")
const { resetTurnProjection } = await import("../../src/ui/turn/projection.ts")
const { Handover, pageOf } = await import("../../src/ui/Handover.tsx")

afterEach(() => {
  rtl.cleanup()
  resetTurnProjection()
})
afterAll(() => unmountDom(rtl))

test("a pending Plan review shows the Reviewing pill on Approve and requires confirmation before submitting", async () => {
  const decide = mock(async () => true)
  const task = detail({
    stage: "plan",
    gate: { ...pendingGate("01-plan.md"), locked: "Wait for the Codex Plan review." },
    helpers: [
      {
        id: "review-plan",
        kind: "review",
        label: "Codex review",
        state: "running",
        started: 1,
        at: 1,
        line: "Reading",
        findings: null,
      },
    ],
  })
  const surface = {
    task,
    live: { busy: false, decide },
    api: {},
    reload: mock(),
  } as unknown as TaskSurfaceProps
  const view = rtl.render(<ApproveCard items={[]} busy={false} surface={surface} />)
  const approve = view.getByRole("button", { name: /Approve Plan/ })
  expect(approve).toBeTruthy()
  expect(view.getByTestId("approve-review-badge").textContent).toContain("Reviewing")
  expect(view.queryByRole("button", { name: "Give feedback" })).toBeNull()
  rtl.fireEvent.keyDown(window, { key: "Enter", ctrlKey: true })
  rtl.fireEvent.keyDown(window, { key: "Enter", metaKey: true })
  expect(decide).not.toHaveBeenCalled()
  const dialog = await view.findByTestId("approve-anyway-dialog")
  expect(dialog.textContent).toContain("Second opinion is still running")
})

test("an approval without a Plan offers asking for it first; Approve stands beside it", async () => {
  const gate = mock(async () => ({}))
  const decide = mock(async () => true)
  const task = detail({
    stage: "plan",
    gate: { ...pendingGate("01-plan.md"), id: "g1", unwritten: true },
  })
  const live = { busy: false, decide }
  const surface = { task, live, api: { gate }, reload: mock() } as unknown as TaskSurfaceProps
  const view = rtl.render(<ApproveCard items={[]} busy={false} surface={surface} />)
  const buttons = [...view.getByTestId("plan-review-actions").querySelectorAll("button")]
  expect(buttons.map((b) => b.textContent?.trim())).toEqual(["Ask for the Plan", "Approve Plan"])
  expect(buttons[1]?.disabled).toBe(false)
  rtl.fireEvent.click(view.getByTestId("ask-for-plan"))
  await rtl.waitFor(() => expect(gate).toHaveBeenCalledTimes(1))
  const [id, decision, words, gateId] = gate.mock.calls[0] as unknown as string[]
  expect([id, decision, gateId]).toEqual([task.id, "changes", "g1"])
  expect(words).toContain("The Plan is not written yet")
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve Plan" }))
  await rtl.waitFor(() => expect(decide).toHaveBeenCalledWith("approved"))
})

test("the header call link reveals its actual choice inside a closed reference", () => {
  const item = {
    id: "plan:decision:open-call",
    step: "plan",
    family: "decide",
    kind: "decision",
    kindLabel: "Your call",
    what: "Choose the visible behavior",
    blocking: true,
    state: "open",
    digest: "fixture",
    answers: { options: ["agree", "change"] },
    call: { options: ["One behavior", "Another behavior"], recommended: 0 },
  } as import("../../src/core/items.ts").Item
  const task = detail({ stage: "plan", gate: pendingGate("01-plan.md"), items: [item] })
  const surface = {
    task,
    live: { busy: false, decide: mock(async () => true) },
    api: {},
    reload: mock(),
  } as unknown as TaskSurfaceProps
  const view = rtl.render(
    <>
      <details data-testid="closed-reference">
        <summary>Engineering decisions</summary>
        <div id="sp-plan-decision-open-call" tabIndex={-1}>
          The actual open choice
        </div>
      </details>
      <ApproveCard items={[item]} busy={false} surface={surface} />
    </>,
  )
  rtl.fireEvent.click(view.getByTestId("calls-left"))
  expect((view.getByTestId("closed-reference") as HTMLDetailsElement).open).toBe(true)
  expect(document.activeElement?.id).toBe("sp-plan-decision-open-call")
})

test("one amber chip names the calls left before Request changes and a locked Approve", () => {
  const item = {
    id: "plan:decision:open-call",
    step: "plan",
    family: "decide",
    kind: "decision",
    kindLabel: "Your call",
    what: "Choose the visible behavior",
    blocking: true,
    state: "open",
    digest: "fixture",
    answers: { options: ["agree", "change"] },
    call: { options: ["One behavior", "Another behavior"], recommended: 0 },
  } as import("../../src/core/items.ts").Item
  const task = detail({ stage: "plan", gate: pendingGate("01-plan.md"), items: [item] })
  const surface = {
    task,
    live: { busy: false, decide: mock(async () => true) },
    api: {},
    reload: mock(),
  } as unknown as TaskSurfaceProps
  const view = rtl.render(<ApproveCard items={[item]} busy={false} surface={surface} />)
  const actions = view.getByTestId("plan-review-actions")
  const order = [...actions.querySelectorAll("button")].map((b) => b.textContent?.trim())
  expect(order).toEqual(["1 call left", "Request changes", "Approve Plan"])
  expect(view.queryByRole("button", { name: "Give feedback" })).toBeNull()
  // No blue link repeats the chip; the chip is the one amber ring mark.
  expect(view.queryByText("1 call left in the Plan")).toBeNull()
  expect(view.getByTestId("calls-left").querySelector('[data-who="you"]')).not.toBeNull()
  const approve = view.getByRole("button", { name: "Approve Plan" })
  expect((approve as HTMLButtonElement).disabled).toBe(true)
  expect(approve.querySelector("svg.lucide-lock")).not.toBeNull()
  // The explanation stays the button's accessible description.
  const described = approve.getAttribute("aria-describedby")
  expect(document.getElementById(described ?? "")?.textContent).toBe(
    "1 choice still needs your answer.",
  )
})

test("the header says a Plan call once: the chip replaces Your turn and the Decisions track", () => {
  const call = {
    id: "plan:decision:one",
    step: "plan",
    family: "decide",
    kind: "decision",
    kindLabel: "Your call",
    what: "Choose",
    blocking: true,
    state: "open",
    digest: "d",
    answers: { options: ["agree", "change"] },
    call: { options: ["A", "B"], recommended: 0 },
  } as import("../../src/core/items.ts").Item
  const task = detail({ stage: "plan", gate: pendingGate("01-plan.md"), items: [call] })
  const props = {
    task,
    live: { busy: false, decide: mock(async () => true) },
    api: { cost: async () => null },
    tabs: [],
    view: "01-plan.md",
    onOpen: mock(),
    onCopy: mock(),
    reload: mock(),
  } as unknown as TaskSurfaceProps
  const view = rtl.render(<TaskTopBar {...props} />)
  expect(view.getByTestId("calls-left").textContent).toBe("1 call left")
  expect(view.queryByRole("button", { name: /Your turn/ })).toBeNull()
  expect(view.queryByRole("navigation", { name: "Plan approval track" })).toBeNull()
})

test("a task link with in=browser renders the task page in place; the plain link still hands over", () => {
  const hash = "#/task/project~2026-11-04-orders"
  const onMachineWithApp = (search: string) =>
    pageOf(
      { documentElement: { dataset: { app: "1" } } } as unknown as Document,
      {
        search,
        hash,
      } as Location,
    )
  const page = <div data-testid="step-page">the Plan</div>

  const open = mock((_link: string) => {})
  const scripted = rtl.render(
    <Handover page={onMachineWithApp("?in=browser")} open={open}>
      {page}
    </Handover>,
  )
  expect(scripted.getByTestId("step-page")).toBeTruthy()
  expect(scripted.queryByText("Opening the QualityLayer App")).toBeNull()
  expect(open).not.toHaveBeenCalled()
  scripted.unmount()

  const plain = rtl.render(
    <Handover page={onMachineWithApp("")} open={open}>
      {page}
    </Handover>,
  )
  expect(plain.getByText("Opening the QualityLayer App")).toBeTruthy()
  expect(plain.queryByTestId("step-page")).toBeNull()
  expect(open).toHaveBeenCalledWith("qualitylayer://task/project~2026-11-04-orders")
})
