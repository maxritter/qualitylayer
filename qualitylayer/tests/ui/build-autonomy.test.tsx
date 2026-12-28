import { afterAll, afterEach, expect, mock, spyOn, test } from "bun:test"
import type { Need } from "../../src/core/need/need.ts"
import type { TaskSurfaceProps } from "../../src/ui/interaction/props.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { detail } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { api, interactionApi } = await import("../../src/ui/api.ts")
const { TaskWorkspace } = await import("../../src/ui/interaction/TaskWorkspace.tsx")
const { TaskAsk } = await import("../../src/ui/shell/TaskAsk.tsx")
const { useTaskAttentionAction } = await import("../../src/ui/shell/use-task-attention.ts")
const { StepTurn } = await import("../../src/ui/steps/StepTurn.tsx")
const { YourTurn } = await import("../../src/ui/turn/YourTurn.tsx")
const { StageFrame } = await import("../../src/ui/steps/StageFrame.tsx")
const { resetTurnProjection } = await import("../../src/ui/turn/projection.ts")
const { setDocumentFullSize, setDocumentRecord, setDocumentReturn } = await import(
  "../../src/ui/docs/mode.ts"
)
afterEach(() => {
  rtl.cleanup()
  resetTurnProjection()
  setDocumentFullSize(false)
  setDocumentRecord(null)
  setDocumentReturn(null)
})
afterAll(() => unmountDom(rtl))

const need: Need = {
  for: "T25",
  what: "A provider login",
  why: "The live check cannot run without it",
  kind: "login",
  check: "provider status",
  steps: [],
  place: null,
  ignored: false,
  state: "open",
  opened: 1,
  waiting: null,
  set: null,
  reopened: null,
  resolved: null,
  told: false,
}
/** Implement, Verify while its agents check, or Verify turned to the person. */
function props(at: "implement" | "verify" | "yours"): TaskSurfaceProps {
  const stage = at === "implement" ? "implement" : "verify"
  const verifyMode = at === "implement" ? null : at === "yours" ? "yours" : "checking"
  return {
    task: detail({ stage, verifyMode, action: null, live: { needs: [need] } as never }),
    view: stage,
    api,
    version: 1,
    theme: "light",
    live: { busy: false, setNeed: mock(async () => true) } as never,
    step: { primary: null, secondary: null } as never,
    tabs: [],
    onOpen: mock(),
    onOpenDoc: mock(),
    onCopy: mock(),
    onSidebar: mock(),
    onFullScreen: mock(),
    reload: mock(),
  }
}
const Stage = () => (
  <StageFrame name="Implement">
    <article>Complete implementation document and slice progress</article>
  </StageFrame>
)
const workspace = (p: TaskSurfaceProps) => (
  <TaskWorkspace now={<StepTurn {...p} />}>
    <Stage />
  </TaskWorkspace>
)

for (const stage of ["implement", "verify"] as const) {
  test(`${stage} keeps the document across open need, earlier answer, refresh and remount`, () => {
    const p = props(stage)
    const view = rtl.render(workspace(p))
    expect(view.getByText("Complete implementation document and slice progress")).toBeTruthy()
    expect(view.queryByLabelText("Your turn")).toBeNull()
    expect(view.queryByTestId("need-note")).toBeNull()
    expect(view.queryByRole("button", { name: "Later" })).toBeNull()
    expect(p.live.setNeed).not.toHaveBeenCalled()
    const answered = {
      ...p,
      task: {
        ...p.task,
        live: {
          ...p.task.live,
          needs: [{ ...need, state: "set" as const, set: { at: 2, note: "Signed in" } }],
        },
      },
    }
    view.rerender(workspace(answered as TaskSurfaceProps))
    expect(view.getByText("Complete implementation document and slice progress")).toBeTruthy()
    view.rerender(workspace(p))
    expect(view.getByText("Complete implementation document and slice progress")).toBeTruthy()
    view.unmount()
    const refreshed = rtl.render(workspace(p))
    expect(refreshed.getByText("Complete implementation document and slice progress")).toBeTruthy()
    expect(refreshed.queryByTestId("need-note")).toBeNull()
  })
}

for (const stage of ["implement", "verify"] as const)
  test(`Review need in ${stage} opens the request itself, and nothing else has to stop`, async () => {
    const p = props(stage)
    const shown = { ...p.task, id: "p~need" }
    function Banner() {
      const { attention, onAction } = useTaskAttentionAction({
        taskId: shown.id,
        visibleTask: shown,
        compact: false,
        outsideTask: false,
        onRail: () => {},
        showConversation: () => {},
        openStep: () => {},
      })
      return (
        <TaskAsk
          asks={{ attention, onAction, waking: false, pendingApproval: null }}
          reads={{ viewed: stage, stage: null, approving: false }}
          tabs={[]}
        />
      )
    }
    const view = rtl.render(
      <>
        <Banner />
        {workspace({ ...p, task: shown })}
      </>,
    )
    expect(view.queryByTestId("need-card")).toBeNull()
    rtl.fireEvent.click(view.getByRole("button", { name: "Review need" }))
    const card = await view.findByTestId("need-card")
    expect(card.textContent).toContain(need.what)
    expect(card.textContent).toContain("provider status")
    await rtl.waitFor(() => expect(card.parentElement).toBe(document.activeElement as HTMLElement))
    expect(view.getByText("Complete implementation document and slice progress")).toBeTruthy()
  })

test("Verify's review keeps the document and unresolved need without generating a Later queue", () => {
  const p = props("yours")
  const refresh = spyOn(interactionApi, "task").mockResolvedValue({
    turn: {
      batch: null,
      questions: [],
      answered: [],
      links: [],
      items: [],
      agreements: [],
      receipts: [],
    },
  } as never)
  const current = () => (
    <TaskWorkspace now={<YourTurn {...p} />}>
      <Stage />
    </TaskWorkspace>
  )
  try {
    const view = rtl.render(current())
    expect(view.getByText("Complete implementation document and slice progress")).toBeTruthy()
    expect(view.queryByTestId("need-note")).toBeNull()
    expect(view.queryByRole("button", { name: "Later" })).toBeNull()
    expect(p.live.setNeed).not.toHaveBeenCalled()
    expect(p.task.live?.needs).toEqual([need])
    view.unmount()
    const reopened = rtl.render(current())
    expect(reopened.getByText("Complete implementation document and slice progress")).toBeTruthy()
    expect(reopened.queryByTestId("need-note")).toBeNull()
    expect(p.task.live?.needs).toEqual([need])
    expect(p.live.setNeed).not.toHaveBeenCalled()
  } finally {
    refresh.mockRestore()
  }
})

test("completed Implement stays readable with unresolved needs when Verify has turned to the person", () => {
  const p = { ...props("yours"), view: "checkpoint" }
  const view = rtl.render(workspace(p))
  expect(view.getByText("Complete implementation document and slice progress")).toBeTruthy()
  expect(view.getAllByTestId("deferred-needs")).toHaveLength(1)
  expect(view.getByTestId("deferred-needs").closest(".ir-stage-reader")).toBeTruthy()
  expect(view.queryByTestId("need-note")).toBeNull()
  expect(view.queryByLabelText("Your turn")).toBeNull()
})
