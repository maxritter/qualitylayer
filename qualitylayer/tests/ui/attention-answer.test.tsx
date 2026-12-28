// The request's button takes the person where they act: Answer opens the Plan by its file, the only
// name its page has, and the other steps by their own.
import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { TaskAttention } from "../../src/interaction/contracts.ts"
import type { TaskDetail } from "../../src/ui/api.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { useTaskAttentionAction } = await import("../../src/ui/shell/use-task-attention.ts")
const { demoTask } = await import("../../src/ui/demo/task/index.ts")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const openStep = mock((_view: string) => {})
const reveal = mock(() => false)
const showConversation = mock(() => {})

function Button({
  task,
  item,
  onResume,
}: {
  task: TaskDetail
  item: TaskAttention
  onResume?: () => Promise<void>
}) {
  const { onAction } = useTaskAttentionAction({
    taskId: task.id,
    visibleTask: task,
    compact: false,
    outsideTask: false,
    onRail: () => {},
    showConversation,
    ...(onResume ? { onResume } : {}),
    openStep,
    onRevealTurn: reveal,
  })
  return (
    <button type="button" onClick={() => onAction(item)}>
      {item.actionLabel}
    </button>
  )
}

const attention = (step: "plan" | "implement" | "verify"): TaskAttention => ({
  kind: "questions",
  summary: "Question waiting",
  actionLabel: "Answer",
  target: { surface: "step", step },
  since: 1,
})

test("Answer opens the Plan's own page and shows the question", () => {
  const task = demoTask("plan-work")
  const view = rtl.render(<Button task={task} item={attention("plan")} />)
  rtl.fireEvent.click(view.getByRole("button", { name: "Answer" }))
  expect(openStep).toHaveBeenLastCalledWith("01-plan.md")
  expect(task.files.map((file) => file.name)).toContain("01-plan.md")
  expect(reveal).toHaveBeenCalledTimes(1)
  view.rerender(<Button task={task} item={attention("implement")} />)
  rtl.fireEvent.click(view.getByRole("button", { name: "Answer" }))
  expect(openStep).toHaveBeenLastCalledWith("implement")
})

test("Continue goes on with the stopped session; without one it can continue, it shows the conversation", async () => {
  const task = demoTask("impl-quiet")
  const item: TaskAttention = {
    kind: "session-stalled",
    summary: "Codex stopped",
    actionLabel: "Continue",
    target: { surface: "conversation" },
    since: 1,
  }
  const started = Promise.withResolvers<void>()
  const resume = mock(() => started.promise)
  const view = rtl.render(<Button task={task} item={item} onResume={resume} />)
  const button = () => view.getByRole("button", { name: "Continue" })
  rtl.fireEvent.click(button())
  // A second click while it starts is no second session.
  rtl.fireEvent.click(button())
  expect(resume).toHaveBeenCalledTimes(1)
  expect(showConversation).toHaveBeenCalledTimes(1)
  await rtl.act(async () => started.resolve())
  view.rerender(<Button task={task} item={item} />)
  rtl.fireEvent.click(button())
  expect(resume).toHaveBeenCalledTimes(1)
  expect(showConversation).toHaveBeenCalledTimes(2)
})
