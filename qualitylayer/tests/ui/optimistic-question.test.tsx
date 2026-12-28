import { afterAll, afterEach, beforeEach, expect, test } from "bun:test"
import { asNativeShell } from "../../src/ui/native-shell.ts"
import { itemPreview } from "../../src/ui/question-preview.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { stepPageApi } from "../helpers/stepPageApi.ts"
import { stepTask } from "../helpers/stepPageFixture.ts"

const rtl: Rtl = await mountDom()
const { App } = await import("../../src/ui/App.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))
beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, "", "/")
})

test("own words survive the optimistic App unmount and a refused answer retries the same text", async () => {
  const world = stepPageApi("plan", () => ({
    ...stepTask("asking"),
    items: stepTask("asking").items?.filter((i) => i.kind === "question"),
    openItems: 1,
  }))
  const sent: unknown[] = []
  let refuse: (error: Error) => void = () => {}
  world.api.answerQuestion = (_id, answer) => {
    sent.push(answer)
    return new Promise((_yes, no) => {
      refuse = no
    })
  }
  window.history.replaceState(null, "", `/#/task/${encodeURIComponent(world.task().id)}/01-plan.md`)
  const view = rtl.render(<App api={world.api} events={false} />)
  const field = await view.findByTestId("focus-own")
  rtl.fireEvent.change(field, { target: { value: "My revised requirement" } })
  rtl.fireEvent.keyDown(field, { key: "Enter" })
  expect(sent).toHaveLength(1)
  expect(view.queryByTestId("focus-card") === null).toBe(true)
  rtl.act(() => refuse(new Error("This question is being revised.")))
  expect(((await view.findByTestId("focus-own")) as HTMLTextAreaElement).value).toBe(
    "My revised requirement",
  )
  expect(rtl.within(view.getByTestId("focus-card")).getByRole("alert").textContent).toContain(
    "This question is being revised.",
  )
  rtl.fireEvent.click(view.getByTestId("focus-send"))
  expect(sent).toHaveLength(2)
  expect(sent[1]).toEqual(sent[0])
})
test("on click the question and needs counts fold to a receipt and rejection restores the question", async () => {
  const asking = stepTask("asking")
  const world = stepPageApi("plan", () => ({
    ...asking,
    items: asking.items?.filter((i) => i.kind === "question"),
    openItems: 1,
    session: asking.session !== null ? { ...asking.session, heartbeat: Date.now() } : null,
  }))
  world.api.tasks = async () => [world.task()]
  let reject: (reason: Error) => void = () => {}
  world.api.answerQuestion = () =>
    new Promise((_resolve, no) => {
      reject = no
    })
  window.history.replaceState(null, "", `/#/task/${encodeURIComponent(world.task().id)}/01-plan.md`)
  const view = rtl.render(<App api={asNativeShell(world.api)} events={false} />)
  const card = await view.findByTestId("focus-card")
  rtl.fireEvent.click(rtl.within(card).getAllByTestId("focus-choice")[0] as HTMLElement)
  expect(view.queryByTestId("focus-card") === null).toBe(true)
  const receipt = view.getByTestId("focus-answered")
  expect(receipt.textContent).toContain(`Question ${world.task().question?.number} sent`)
  expect(view.getByTestId("focus-chosen").textContent).not.toBe("")
  expect(receipt.querySelector("button") === null).toBe(true)
  expect(view.queryByTestId("needs-index") === null).toBe(true)
  // The task's own header moves on at once; its row keeps the question until the answer is recorded.
  expect(
    document
      // 12.9 (098a48754): the open task's row is the task rail's tile while the list is collapsed.
      .querySelector('[data-testid="rail-task"][aria-current="page"]')
      ?.getAttribute("data-state"),
  ).toBe("waits-for-you")
  expect(view.getByRole("button", { name: /^Agent status/ }).getAttribute("data-state")).toBe(
    "working",
  )
  expect(view.queryByText("Your words")).toBeNull()
  rtl.act(() => reject(new Error("rejected by server")))
  expect(await view.findByTestId("focus-card")).toBeTruthy()
  expect(view.queryByTestId("needs-index")).toBeNull()
  expect(view.getByTestId("focus-card").textContent).toContain(
    world.task().question?.question ?? "",
  )
})

test("a documentary Done means group is never counted as something for the person", async () => {
  const world = stepPageApi("plan", () => ({
    ...stepTask("asking"),
    openItems: 0,
    question: null,
    items: stepTask("asking")
      .items?.filter((i) => i.kind !== "question")
      .map((i) =>
        i.kind === "done"
          ? {
              ...i,
              uncounted: true,
              children: i.children?.map((p) => ({
                ...p,
                state: "chosen",
                answer: { kind: "agree", at: Date.now() },
              })),
            }
          : i,
      ),
  }))
  window.history.replaceState(null, "", `/#/task/${encodeURIComponent(world.task().id)}/01-plan.md`)
  const view = rtl.render(<App api={world.api} events={false} />)
  await view.findByTestId("step-page")
  // The step is its name alone, and nothing beside the task's name counts them either.
  const steps = rtl.within(view.getByRole("navigation", { name: "The task’s steps" }))
  expect(steps.getByRole("button", { name: /^Plan/ }).textContent).toBe("Plan")
  expect(view.queryByText(/things? for you/)).toBeNull()
})

test("a stored draft cannot silently confirm an updated promise", () => {
  const t = stepPageApi("plan", (task) => ({
    ...task,
    items: [
      {
        id: "d1",
        step: "plan",
        family: "decide",
        kind: "decision",
        kindLabel: "Engineering decision",
        what: "The changed promise",
        answers: { options: ["agree", "change"] },
        blocking: false,
        state: "chosen",
        answer: { kind: "agree", at: 1 },
        updated: true,
      },
    ],
  })).task()
  expect(itemPreview(t, { d1: { kind: "agree", at: 1 } }).openItems).toBe(1)
  expect(itemPreview(t, { d1: { kind: "agree", at: 2 } }).openItems).toBe(0)
})

test("an uploading answer stays visible and retry keeps the same file after refusal", async () => {
  const { clearQuestionDrafts } = await import("../../src/ui/turn/drafts.ts")
  clearQuestionDrafts()
  const world = stepPageApi("plan", () => ({
    ...stepTask("asking"),
    items: stepTask("asking").items?.filter((i) => i.kind === "question"),
    openItems: 1,
  }))
  let refuse: (error: Error) => void = () => {}
  const received: (readonly File[] | undefined)[] = []
  world.api.answerQuestion = (_id, _answer, files) => {
    received.push(files)
    return new Promise((_yes, no) => {
      refuse = no
    })
  }
  window.history.replaceState(null, "", `/#/task/${encodeURIComponent(world.task().id)}/01-plan.md`)
  const view = rtl.render(<App api={world.api} events={false} />)
  const field = await view.findByTestId("focus-own")
  const file = new File(["request failed"], "trace.log", { type: "text/plain" })
  rtl.fireEvent.change(field, { target: { value: "" } })
  rtl.fireEvent.change(view.getByLabelText("Attach files to your answer"), {
    target: { files: [file] },
  })
  rtl.fireEvent.click(view.getByRole("button", { name: /^Send$/ }))
  expect(view.getByTestId("focus-card")).toBeTruthy()
  expect(view.getByText("trace.log")).toBeTruthy()
  expect(view.getByText("Sending…")).toBeTruthy()
  expect(received).toEqual([[file]])
  rtl.act(() => refuse(new Error("Disk unavailable")))
  await rtl.waitFor(() =>
    expect(rtl.within(view.getByTestId("focus-card")).getByRole("alert").textContent).toContain(
      "Disk unavailable",
    ),
  )
  expect(view.getByText("trace.log")).toBeTruthy()
  rtl.fireEvent.click(view.getByTestId("focus-send"))
  expect(received).toEqual([[file], [file]])
  rtl.act(() => refuse(new Error("Still unavailable")))
  await rtl.waitFor(() =>
    expect(rtl.within(view.getByTestId("focus-card")).getByRole("alert").textContent).toContain(
      "Still unavailable",
    ),
  )
  clearQuestionDrafts()
})
