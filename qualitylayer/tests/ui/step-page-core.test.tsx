// The task's header around a step's page: what it offers, what it leaves out, and the Plan's decision.

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { AT } from "../helpers/stepPageFixture.ts"
import { detail, pendingGate } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { TaskTopBar } = await import("../../src/ui/shell/TaskTopBar.tsx")
const { ApproveCard } = await import("../../src/ui/turn/ApproveCard.tsx")
const { publishTurn, resetTurnProjection } = await import("../../src/ui/turn/projection.ts")

afterEach(() => {
  rtl.cleanup()
  resetTurnProjection()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))

type Surface = import("../../src/ui/interaction/props.ts").TaskSurfaceProps

const surfaceOf = (task: ReturnType<typeof detail>, api: object = {}): Surface =>
  ({
    task,
    view: "01-plan.md",
    api: { cost: async () => null, ...api },
    version: 1,
    tabs: [],
    onCopy: mock(() => {}),
    reload: mock(() => {}),
    onSidebar: mock(() => {}),
    live: { busy: false, decide: mock(async () => true), quote: mock(() => {}) },
  }) as unknown as Surface

describe("the header preserves stored reading without a replacement switch", () => {
  // Show task folder is a tool of the full bar (from 1200 px); narrower it waits in More.
  const viewport = window.innerWidth
  beforeAll(() => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1400, writable: true })
  })
  afterAll(() => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: viewport,
      writable: true,
    })
  })
  for (const stage of ["plan", "implement", "verify"] as const)
    test(`${stage} has no level or reading chip in the header`, () => {
      const props = surfaceOf(detail({ stage }), {})
      const view = rtl.render(<TaskTopBar {...props} />)
      expect(view.queryByRole("combobox", { name: "Level" })).toBeNull()
      expect(view.queryByText("Engineering")).toBeNull()
      expect(view.queryByRole("menuitem", { name: "Change task role" })).toBeNull()
      expect(view.getByRole("button", { name: "More" })).toBeTruthy()
    })
})

describe("the header's cost button", () => {
  test("reveals the whole figure only after opening the cost details", async () => {
    const cost = async () => ({
      steps: [],
      helpers: [],
      total: { all: 0, usd: 12345.67, ms: 0 },
      missing: 0,
      note: "",
    })
    const view = rtl.render(<TaskTopBar {...surfaceOf(detail(), { cost })} />)
    const button = view.getByRole("button", { name: "Cost" })
    expect(button.getAttribute("title")).toBe("Open task cost details")
    expect(view.container.textContent).not.toContain("$12345.67")
    rtl.fireEvent.click(button)
    expect((await view.findByTestId("cost-headline")).textContent).toContain("$12345.67")
  })
})

describe("the Plan's header at its gate", () => {
  test("shows the Plan's single approval without the retired feedback button, and forecasts nothing", () => {
    const task = detail({ stage: "plan", gate: pendingGate("01-plan.md"), items: [] })
    publishTurn(task.id, {
      batch: null,
      questions: [],
      answered: [],
      links: [],
      items: [],
      agreements: [],
      receipts: [],
    })
    const view = rtl.render(<ApproveCard items={[]} busy={false} surface={surfaceOf(task)} />)
    expect(view.getByRole("group", { name: "Plan review actions" })).toBeTruthy()
    expect(view.getByRole("button", { name: "Approve Plan" })).toBeTruthy()
    expect(view.queryByRole("button", { name: "Give feedback" })).toBeNull()
    expect(view.queryByRole("link", { name: /^Verify about/ })).toBeNull()
    expect(view.container.textContent).not.toContain("Verify about")
  })

  test("a marked Plan change sends changes through the existing decision boundary", async () => {
    const change = {
      id: "plan:decision:marked-change",
      step: "plan",
      family: "decide",
      kind: "decision",
      kindLabel: "Your call",
      what: "Choose the visible behavior",
      blocking: true,
      state: "chosen",
      digest: "fixture",
      answers: { options: ["agree", "change"] },
      answer: { kind: "change", at: AT, remark: "Keep the narrower behavior." },
    } as import("../../src/core/items.ts").Item
    const task = detail({ stage: "plan", gate: pendingGate("01-plan.md"), items: [change] })
    const surface = surfaceOf(task)
    const view = rtl.render(<ApproveCard items={[change]} busy={false} surface={surface} />)
    const send = view.getByRole("button", { name: "Send changes" })
    expect((send as HTMLButtonElement).disabled).toBe(false)
    expect(view.queryByRole("button", { name: "Approve Plan" })).toBeNull()
    rtl.fireEvent.click(send)
    await rtl.waitFor(() => expect(surface.live.decide).toHaveBeenCalledWith("changes"))
    expect(surface.live.decide).toHaveBeenCalledTimes(1)
    expect(surface.live.decide).not.toHaveBeenCalledWith("approved")
  })
})
