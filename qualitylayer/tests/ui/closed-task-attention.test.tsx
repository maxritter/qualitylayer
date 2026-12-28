import { afterAll, afterEach, expect, test } from "bun:test"
import { notificationsOf } from "../../src/core/interaction-shell/notifications.ts"
import type { TaskSurfaceProps } from "../../src/ui/interaction/props.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { detail, pendingGate } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { YourTurn } = await import("../../src/ui/turn/YourTurn.tsx")
const { PlanWork } = await import("../../src/ui/docs/PlanWork.tsx")
const { TaskTopBar } = await import("../../src/ui/shell/TaskTopBar.tsx")
const { api } = await import("../../src/ui/api.ts")
const { publishTurn, resetTurnProjection } = await import("../../src/ui/turn/projection.ts")
afterEach(() => {
  rtl.cleanup()
  resetTurnProjection()
})
afterAll(() => unmountDom(rtl))

test("an open build need does not create a review queue or lock the sole final approval", () => {
  const task = detail({
    stage: "verify",
    verifyMode: "yours",
    action: null,
    openItems: 0,
    items: [],
    gate: pendingGate("final"),
    live: {
      needs: [{ for: "T1", state: "open", what: "The sandbox key" }],
      signals: null,
    } as never,
  })
  publishTurn(task.id, {
    batch: null,
    questions: [],
    answered: [],
    links: [],
    items: [],
    agreements: [],
    receipts: [],
  })
  const props = {
    task,
    view: "verify",
    api,
    version: 1,
    tabs: [],
    onCopy: () => {},
    reload: () => {},
    onSidebar: () => {},
    live: { busy: false },
  } as unknown as TaskSurfaceProps
  const view = rtl.render(<TaskTopBar {...props} />)
  expect(view.queryByTestId("task-ask")).toBeNull()
  const approve = view.getByRole("button", { name: "Approve result" }) as HTMLButtonElement
  expect(approve.disabled).toBe(false)
  expect(view.getAllByRole("button", { name: "Approve result" })).toHaveLength(1)
  expect(task.live?.needs[0]?.state).toBe("open")
  expect(view.queryByRole("button", { name: "Nothing needs you" })).toBeNull()
})

for (const stage of ["shipped", "abandoned"] as const)
  test(`${stage} task's old open items neither ask for approval nor raise its attention count`, async () => {
    const item: import("../../src/core/items.ts").Item = {
      id: "done-1",
      step: "plan",
      family: "decide",
      kind: "done",
      kindLabel: "Done means 1",
      what: "The saved outcome",
      state: "open",
      blocking: true,
      answers: { options: ["agree"] },
    }
    const task = detail({ stage, openItems: 30, items: [item] })
    expect(notificationsOf([task])).toEqual([])
    publishTurn(task.id, {
      batch: null,
      questions: [],
      answered: [],
      links: [],
      items: [item],
      agreements: [],
      receipts: [],
    })
    const props = {
      task,
      view: "01-plan.md",
      api,
      version: 1,
      tabs: [],
      live: { quote: () => {} },
      reload: () => {},
      onCopy: () => {},
      onSidebar: () => {},
      step: { title: "The task's record" },
    } as unknown as TaskSurfaceProps
    const turn = rtl.render(<YourTurn {...props} />)
    expect(turn.queryByTestId("interaction-agent-turn")).toBeNull()
    expect(turn.queryByRole("button", { name: "Agree" })).toBeNull()
    turn.unmount()
    const header = rtl.render(
      <TaskTopBar {...props}>
        <div data-testid="task-head" />
      </TaskTopBar>,
    )
    expect(header.queryByText(/^Your turn/)).toBeNull()
    header.unmount()
    rtl.render(
      <PlanWork
        {...props}
        api={
          {
            taskArtifacts: async () => ({ task: [], project: [] }),
          } as unknown as import("../../src/ui/api.ts").Api
        }
      />,
    )
    expect(rtl.screen.queryByText("waiting for your agreement")).toBeNull()
    expect(rtl.screen.queryByText("no recorded agreement")).toBeNull()
    expect(rtl.screen.queryByRole("button", { name: "Approve Plan" })).toBeNull()
    expect(rtl.screen.queryByRole("button", { name: "Agree" })).toBeNull()
    await rtl.act(async () => {
      await Promise.resolve()
    })
  })
