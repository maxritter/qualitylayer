import { afterAll, afterEach, expect, test } from "bun:test"
import type { Item } from "../../src/core/items.ts"
import type { InteractionSnapshot } from "../../src/interaction/contracts.ts"
import type { TaskSurfaceProps } from "../../src/ui/interaction/props.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { detail } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { StepItem } = await import("../../src/ui/steps/StepItem.tsx")
const { api, interactionApi } = await import("../../src/ui/api.ts")
const { publishTurn, resetTurnProjection, useTurnTask } = await import(
  "../../src/ui/turn/projection.ts"
)
const route = interactionApi.taskRoute
const read = interactionApi.task
afterEach(() => {
  interactionApi.taskRoute = route
  interactionApi.task = read
  resetTurnProjection()
  rtl.cleanup()
})
afterAll(() => unmountDom(rtl))
const item: Item = {
  id: "verify:deviation:1",
  step: "verify",
  kind: "deviation",
  family: "decide",
  kindLabel: "Decided while building",
  what: "The cache stays in memory",
  blocking: false,
  state: "open",
  digest: "current",
  answers: { options: ["fine", "ask-why"] },
}
function show() {
  const task = detail({ stage: "verify", verifyMode: "yours", items: [item] })
  publishTurn(task.id, {
    batch: null,
    questions: [],
    answered: [],
    links: [],
    items: [item],
    agreements: [],
    receipts: [],
  })
  interactionApi.task = async (): Promise<InteractionSnapshot> => ({
    version: 1,
    taskId: task.id,
    capabilities: {
      batches: true,
      status: false,
      homeFacts: false,
      threads: false,
    },
    shell: { status: null, signals: null, agents: [], steps: [], nextForYou: null },
    docs: { documents: [], threads: [], artifacts: [] },
    turn: {
      batch: null,
      questions: [],
      answered: [],
      links: [],
      items: [{ ...item, state: "chosen", answer: { kind: "fine", at: 1500 } }],
      agreements: [],
      receipts: [],
    },
  })
  const props = { task, api, reload: () => {}, live: {}, theme: "light" } as TaskSurfaceProps
  function Surface() {
    const projected = useTurnTask(task)
    const current = projected.items?.find((entry) => entry.id === item.id)
    return (
      <>
        <span data-testid="shared-count">{projected.openItems}</span>
        {current?.state === "open" ? <StepItem item={current} props={props} /> : null}
      </>
    )
  }
  return rtl.render(<Surface />)
}
test("a review answer removes the item and publishes its count before the request completes", async () => {
  let finish: ((value: unknown) => void) | undefined
  const pending = new Promise<unknown>((resolve) => {
    finish = resolve
  })
  interactionApi.taskRoute = async <T,>() => (await pending) as T
  const view = show()
  rtl.fireEvent.click(view.getByRole("button", { name: "Fine" }))
  expect(view.getByTestId("shared-count").textContent).toBe("0")
  expect(view.queryByRole("button", { name: "Fine" })).toBeNull()
  await rtl.act(async () => {
    finish?.({
      item: { ...item, state: "chosen", answer: { kind: "fine", at: 1500 } },
      receipt: null,
    })
  })
  expect(view.getByTestId("shared-count").textContent).toBe("0")
})
test("a failed send restores the item and its written note after an optimistic unmount", async () => {
  let fail: ((error: Error) => void) | undefined
  interactionApi.taskRoute = (() =>
    new Promise((_resolve, reject) => {
      fail = reject
    })) as typeof route
  const view = show()
  rtl.fireEvent.click(view.getByRole("button", { name: "Ask why" }))
  rtl.fireEvent.change(view.getByRole("textbox"), {
    target: { value: "Explain why the tokens stay in memory" },
  })
  rtl.fireEvent.click(view.getByRole("button", { name: "Send" }))
  expect(view.getByTestId("shared-count").textContent).toBe("0")
  await rtl.act(async () => {
    fail?.(new Error("Connection lost"))
  })
  await rtl.waitFor(() =>
    expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe(
      "Explain why the tokens stay in memory",
    ),
  )
  expect(view.getByTestId("shared-count").textContent).toBe("1")
})
