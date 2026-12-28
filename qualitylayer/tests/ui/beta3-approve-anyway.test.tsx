import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import type { TaskDetail } from "../../src/ui/api.ts"
import type { TaskSurfaceProps } from "../../src/ui/interaction/props.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { ApproveCard } = await import("../../src/ui/turn/ApproveCard.tsx")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

function makeSurface(reviewState: "running" | "done") {
  const gate = mock(async () => ({ ok: true }))
  const wakeReview = mock(async () => ({ wake: { status: "queued-for-external" } }))
  const reload = mock(() => {})
  const task = {
    id: "repo~dijkstra",
    slug: "dijkstra",
    title: "Dijkstra shortest path",
    stage: "plan",
    type: "feature",
    gate: {
      id: "gate-1",
      target: "01-plan.md",
      decision: "pending",
      locked:
        reviewState === "running"
          ? "Approve unlocks when the Codex review is in (running 1:20)"
          : "Approve unlocks when the agent has read the Codex review and opened the gate again",
    },
    helpers: [
      {
        id: "review-plan",
        label: "Codex",
        state: reviewState,
      },
    ],
  } as unknown as TaskDetail
  const surface = {
    task,
    api: { gate, wakeReview } as unknown as TaskSurfaceProps["api"],
    reload,
    live: { busy: false, decide: mock(async () => {}) },
  } as unknown as TaskSurfaceProps
  return { surface, gate, wakeReview, reload }
}

describe("Plan approval with pending second opinion and autonomous cadence", () => {
  test("Approve Plan shows the waiting state while the planner is idle, opens confirmation dialog without manual Send button, and approves anyway", async () => {
    const { surface, gate } = makeSurface("done")
    const view = rtl.render(<ApproveCard items={[]} busy={false} surface={surface} />)

    expect(view.getByTestId("approve-review-badge").textContent).toContain(
      "Waiting for the planner",
    )
    const approveBtn = view.getByRole("button", { name: /Approve Plan/ })
    expect(approveBtn.hasAttribute("disabled")).toBe(false)

    rtl.fireEvent.click(approveBtn)
    const dialog = await rtl.waitFor(() => view.getByTestId("approve-anyway-dialog"))
    expect(dialog.textContent).toContain("Waiting for the planner")
    expect(view.queryByTestId("send-findings-to-agent")).toBeNull()
    expect(view.getByRole("button", { name: "Wait for agent" })).toBeTruthy()

    rtl.fireEvent.click(view.getByTestId("approve-anyway-confirm"))
    await rtl.waitFor(() =>
      expect(gate).toHaveBeenCalledWith(
        "repo~dijkstra",
        "approved",
        undefined,
        "gate-1",
        undefined,
        { force: true },
      ),
    )
  })

  test("Approve Plan shows Reviewing badge while review is running and confirms Approve anyway", async () => {
    const { surface, gate } = makeSurface("running")
    const view = rtl.render(<ApproveCard items={[]} busy={false} surface={surface} />)

    expect(view.getByTestId("approve-review-badge").textContent).toContain("Reviewing")
    const approveBtn = view.getByRole("button", { name: /Approve Plan/ })
    expect(approveBtn.hasAttribute("disabled")).toBe(false)

    rtl.fireEvent.click(approveBtn)
    const dialog = await rtl.waitFor(() => view.getByTestId("approve-anyway-dialog"))
    expect(dialog.textContent).toContain("Second opinion is still running")
    expect(view.queryByTestId("send-findings-to-agent")).toBeNull()

    rtl.fireEvent.click(view.getByTestId("approve-anyway-confirm"))
    await rtl.waitFor(() =>
      expect(gate).toHaveBeenCalledWith(
        "repo~dijkstra",
        "approved",
        undefined,
        "gate-1",
        undefined,
        { force: true },
      ),
    )
  })

  const editedAt = Date.now() - 20_000
  const edited = (gate: Record<string, unknown>, live?: object) => {
    const made = makeSurface("done")
    const { task } = made.surface
    task.helpers = []
    task.gate = {
      ...task.gate,
      locked: null,
      edited: { at: editedAt, ...gate },
    } as TaskDetail["gate"]
    if (live) {
      const quiet = {
        tool: null,
        cli: null,
        question: null,
        process: "alive",
        end: null,
        agents: [],
      }
      const hook = { at: Date.now(), event: "PostToolUse", words: "Edit" }
      const signals = { agent: "codex", hook, transcript: Date.now(), ...quiet, ...live }
      task.live = { signals } as unknown as TaskDetail["live"]
    }
    const decide = mock(async () => {})
    made.surface.live = { busy: false, decide } as unknown as TaskSurfaceProps["live"]
    return { ...made, decide }
  }

  test("a turn that ended before the planner heard of the edit does not open Approve", () => {
    const ended = { end: { kind: "turn-end", at: Date.now() } }
    const { surface } = edited({}, ended)
    surface.task.pendingWake = { count: 1, since: editedAt, trigger: "comments" }
    const view = rtl.render(<ApproveCard items={[]} busy={false} surface={surface} />)
    expect(view.queryByTestId("approve-review-badge")).not.toBeNull()
    view.unmount()
    // Neither does another change of the Plan's text.
    const other = edited({ written: true }, ended)
    other.surface.task.pendingWake = { count: 1, since: editedAt, trigger: "comments" }
    const still = rtl.render(<ApproveCard items={[]} busy={false} surface={other.surface} />)
    expect(still.queryByTestId("approve-review-badge")).not.toBeNull()
    still.unmount()
    const heard = edited({}, ended)
    const open = rtl.render(<ApproveCard items={[]} busy={false} surface={heard.surface} />)
    expect(open.queryByTestId("approve-review-badge")).toBeNull()
  })

  test("after an edit on the page Approve waits for the planner, with a way out", async () => {
    const { surface, decide } = edited({})
    const view = rtl.render(<ApproveCard items={[]} busy={false} surface={surface} />)
    const badge = view.getByTestId("approve-review-badge")
    expect(badge.textContent).toBe("Taking in your edit")
    expect(badge.querySelector("[data-running='true']")).toBeTruthy()

    rtl.fireEvent.click(view.getByRole("button", { name: /Approve Plan/ }))
    const dialog = await rtl.waitFor(() => view.getByTestId("approve-anyway-dialog"))
    expect(dialog.textContent).toContain("Taking in your edit")
    expect(dialog.textContent).toContain(
      "Wait until the Plan’s text says the same as the page, or approve now?",
    )
    rtl.fireEvent.click(view.getByRole("button", { name: "Wait for agent" }))
    expect(decide).not.toHaveBeenCalled()

    rtl.fireEvent.click(view.getByRole("button", { name: /Approve Plan/ }))
    rtl.fireEvent.click(await rtl.waitFor(() => view.getByTestId("approve-anyway-confirm")))
    await rtl.waitFor(() => expect(decide).toHaveBeenCalledWith("approved"))
  })

  test("while no planner has the edit, Approve says to wake it first", async () => {
    const { surface } = edited({})
    surface.task.pendingWake = { count: 1, since: editedAt, trigger: "feedback-batch" }
    const view = rtl.render(<ApproveCard items={[]} busy={false} surface={surface} />)
    const badge = view.getByTestId("approve-review-badge")
    expect(badge.textContent).toBe("Waiting for the planner")
    expect(badge.querySelector("[data-running='true']")).toBeNull()
    rtl.fireEvent.click(view.getByRole("button", { name: /Approve Plan/ }))
    const dialog = await rtl.waitFor(() => view.getByTestId("approve-anyway-dialog"))
    expect(dialog.textContent).toContain("Press Wake agent at the top and wait, or approve now?")
  })

  test("the wait ends when the planner is done: its text is written and it rests, or its turn is over", () => {
    const waits = (gate: Record<string, unknown>, live?: object) => {
      const { surface } = edited(gate, live)
      const view = rtl.render(<ApproveCard items={[]} busy={false} surface={surface} />)
      const badge = view.queryByTestId("approve-review-badge") !== null
      view.unmount()
      return badge
    }
    expect(waits({ written: true }, {})).toBe(true)
    expect(waits({ written: true })).toBe(false)
    expect(waits({}, {})).toBe(true)
    const over = (at: number) => ({ end: { at, kind: "turn-end" } })
    expect(waits({}, over(editedAt + 1000))).toBe(false)
    expect(waits({}, over(editedAt - 1000))).toBe(true)
  })

  test("Autonomous cadence hides the Plan Approve button and shows quiet status instead", () => {
    const { surface } = makeSurface("done")
    surface.task.gateMode = "autonomous"
    const view = rtl.render(<ApproveCard items={[]} busy={false} surface={surface} />)
    expect(view.queryByRole("button", { name: /Approve Plan/ })).toBeNull()
    expect(view.getByTestId("plan-autonomous-status").textContent).toContain(
      "Waiting for the planner",
    )
  })

  test("Autonomous status says Incorporating only while the planner is live, then Waiting for the planner with the two-gates hint", async () => {
    const { surface } = makeSurface("done")
    surface.task.gateMode = "autonomous"
    const signals = (at: number, end: { at: number; kind: "turn-end" } | null = null) =>
      ({
        agent: "claude-code",
        hook: { at, event: "PostToolUse", words: "Edit" },
        tool: null,
        transcript: at,
        cli: null,
        question: null,
        process: "alive",
        end,
        agents: [],
      }) as unknown as NonNullable<TaskDetail["live"]>["signals"]
    const status = (view: ReturnType<typeof rtl.render>) =>
      view.getByTestId("plan-autonomous-status")
    const mark = (view: ReturnType<typeof rtl.render>) =>
      status(view).querySelector("[data-who='agent']")?.getAttribute("data-running")

    surface.task.live = { signals: signals(Date.now()) } as TaskDetail["live"]
    const live = rtl.render(<ApproveCard items={[]} busy={false} surface={surface} />)
    expect(status(live).textContent).toContain("Incorporating")
    expect(mark(live)).toBe("true")
    live.unmount()

    // Quiet for five minutes: nothing runs, so the Plan waits for the planner.
    surface.task.live = { signals: signals(Date.now() - 5 * 60_000) } as TaskDetail["live"]
    const quiet = rtl.render(<ApproveCard items={[]} busy={false} surface={surface} />)
    expect(status(quiet).textContent).toContain("Waiting for the planner")
    expect(status(quiet).textContent).not.toContain("Incorporating")
    expect(mark(quiet)).toBe("false")
    rtl.fireEvent.focus(quiet.getByRole("button"))
    await rtl.waitFor(() =>
      expect(document.body.textContent).toContain("qualitylayer task set gates=two-gates"),
    )
    quiet.unmount()

    // A turn that ended a moment ago is no run either.
    const at = Date.now() - 1000
    surface.task.live = { signals: signals(at, { at, kind: "turn-end" }) } as TaskDetail["live"]
    const ended = rtl.render(<ApproveCard items={[]} busy={false} surface={surface} />)
    expect(status(ended).textContent).toContain("Waiting for the planner")
    expect(rtl.screen.queryByRole("button", { name: /Approve Plan/ })).toBeNull()
  })

  test("A pending Plan gate with no review running keeps Approve under a Plan-skipping cadence", () => {
    const { surface } = makeSurface("done")
    surface.task.gateMode = "verify-only"
    surface.task.helpers = []
    if (surface.task.gate) surface.task.gate.locked = undefined
    const view = rtl.render(<ApproveCard items={[]} busy={false} surface={surface} />)
    expect(view.queryByTestId("plan-autonomous-status")).toBeNull()
    expect(view.getByRole("button", { name: /Approve Plan/ })).toBeTruthy()
  })

  test("Approve anyway preserves fresh handover when App buildHere defaults to fresh", async () => {
    const { surface, gate } = makeSurface("done")
    surface.buildHere = {
      label: "Approve and start fresh",
      agent: "pi",
      route: "app",
      defaultMode: "fresh",
      start: mock(async () => true),
    } as unknown as TaskSurfaceProps["buildHere"]
    const view = rtl.render(<ApproveCard items={[]} busy={false} surface={surface} />)

    rtl.fireEvent.click(view.getByRole("button", { name: /Approve/ }))
    await rtl.waitFor(() => view.getByTestId("approve-anyway-dialog"))
    rtl.fireEvent.click(view.getByTestId("approve-anyway-confirm"))
    await rtl.waitFor(() =>
      expect(gate).toHaveBeenCalledWith(
        "repo~dijkstra",
        "approved",
        undefined,
        "gate-1",
        undefined,
        { force: true, handover: "fresh" },
      ),
    )
  })
})
