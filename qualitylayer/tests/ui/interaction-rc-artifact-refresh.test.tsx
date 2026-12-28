import { afterAll, afterEach, expect, test } from "bun:test"
import type { TurnSnapshot } from "../../src/interaction/contracts.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { answerPageEdit } from "../helpers/page-edit-answer.ts"
import { stepPageApi } from "../helpers/stepPageApi.ts"

const rtl = await mountDom()
const { TaskView } = await import("../../src/ui/TaskView.tsx")
const { publishTurn, resetTurnProjection } = await import("../../src/ui/turn/projection.ts")
const restoreFetch = answerPageEdit()
afterEach(() => {
  rtl.cleanup()
  resetTurnProjection()
})
afterAll(() => {
  restoreFetch()
  return unmountDom(rtl)
})

for (const transition of ["arrival", "refresh"] as const)
  test(`a quick field on an artifact survives turn snapshot ${transition} and keeps its words`, async () => {
    const world = stepPageApi("plan")
    const task = world.task()
    const turn: TurnSnapshot = {
      batch: null,
      questions: [],
      answered: [],
      links: [],
      items: task.items ?? [],
      agreements: [],
      receipts: [],
    }
    if (transition === "refresh") publishTurn(task.id, turn)
    const view = rtl.render(
      <TaskView
        task={task}
        doc="artifacts/builder-editor.html"
        version={1}
        theme="qualitylayer"
        api={world.api}
        go={() => {}}
        reload={() => {}}
        onCopy={() => {}}
        railOpen
        onRail={() => {}}
        contextTarget={{
          kind: "task",
          endpointScope: "http://127.0.0.1:4100",
          project: task.project,
          task: task.id,
        }}
      />,
    )
    const frame = await view.findByTestId("artifact-page-frame")
    await rtl.waitFor(() => expect(frame.getAttribute("srcdoc")).toBeTruthy())
    // While the page is edited, a click on a spot of the page opens the quick field there.
    rtl.fireEvent.click(await view.findByTestId("artifact-edit"))
    await view.findByTestId("edit-done")
    rtl.act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "null",
          source: (frame as HTMLIFrameElement).contentWindow,
          data: {
            type: "ql:artifact",
            kind: "mark",
            mark: "spot",
            x: 180,
            y: 120,
            section: "The button",
            quote: "The button",
            boxes: [],
          },
        }),
      )
    })
    const field = await view.findByLabelText("Your comment")
    const popover = view.getByTestId("quick-ask")
    rtl.fireEvent.change(field, { target: { value: "Name the task on the button" } })
    if (transition === "refresh") {
      rtl.act(() => resetTurnProjection())
      expect(view.queryByTestId("quick-ask") === popover).toBe(true)
      expect((field as HTMLTextAreaElement).value).toBe("Name the task on the button")
    }
    rtl.act(() => publishTurn(task.id, turn))
    expect(view.queryByTestId("quick-ask") === popover).toBe(true)
    expect(view.getByTestId("artifact-page-frame") === frame).toBe(true)
    expect((field as HTMLTextAreaElement).value).toBe("Name the task on the button")
  })
