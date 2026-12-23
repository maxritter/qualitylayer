import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { useState } from "react"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { stepPageApi } from "../helpers/stepPageApi.ts"

const rtl = await mountDom()
const { TaskView } = await import("../../src/ui/TaskView.tsx")
const { stepView } = await import("../../src/ui/model.ts")
const { publishServerTurn, resetTurnProjection } = await import("../../src/ui/turn/projection.ts")

afterEach(() => {
  rtl.cleanup()
  localStorage.clear()
  resetTurnProjection()
})
afterAll(() => unmountDom(rtl))

test("approved unstarted Implement buttons open Start the build dialog (banner, body, and top bar)", async () => {
  const world = stepPageApi("implement", (task) => ({
    ...task,
    stage: "implement",
    action: "implement",
    outside: undefined,
    start: undefined,
    timeline: null,
    slices: [],
  }))
  const go = mock()
  const view = rtl.render(
    <TaskView
      task={world.task()}
      doc="implement"
      version={1}
      theme="light"
      api={{ ...world.api, currentTurnLayout: true }}
      go={go}
      reload={() => {}}
      onCopy={() => {}}
      railOpen={false}
      onRail={() => {}}
    />,
  )
  expect(
    await view.findAllByRole("heading", { name: "Implementation hasn’t started" }),
  ).toHaveLength(1)
  expect(view.queryByRole("heading", { name: "Start the build" })).toBeNull()
  expect(
    view.queryByText(/Start the build from the approved Plan in a fresh agent session/),
  ).toBeNull()

  // 1. Clicking the body CTA opens the Start the build dialog directly.
  rtl.fireEvent.click(view.getByRole("button", { name: "Start the build" }))
  expect(await view.findByRole("dialog", { name: "Start the build" })).toBeTruthy()
  expect(view.getByTestId("implement-start")).toBeTruthy()
  expect(go).not.toHaveBeenCalled()
  rtl.fireEvent.click(view.getByRole("button", { name: "Cancel" }))
  await rtl.waitFor(() =>
    expect(view.queryByRole("dialog", { name: "Start the build" })).toBeNull(),
  )

  // 2. Clicking "Start build" in the top AttentionBanner also opens Start the build (#293).
  const banner = view.getByTestId("attention-banner")
  rtl.fireEvent.click(rtl.within(banner).getByRole("button", { name: "Start build" }))
  expect(await view.findByRole("dialog", { name: "Start the build" })).toBeTruthy()
  expect(view.getByTestId("implement-start")).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "Cancel" }))
  await rtl.waitFor(() =>
    expect(view.queryByRole("dialog", { name: "Start the build" })).toBeNull(),
  )

  // 3. Clicking the top-bar "Your turn · 1" pill on approved unstarted Implement also opens Start the build.
  rtl.fireEvent.click(view.getByRole("button", { name: "Your turn · 1" }))
  expect(await view.findByRole("dialog", { name: "Start the build" })).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "Cancel" }))
  await rtl.waitFor(() =>
    expect(view.queryByRole("dialog", { name: "Start the build" })).toBeNull(),
  )
})

test("Your turn opens an initial Plan's question from an artifact and Enter answers it beside the calm draft", async () => {
  const question = {
    id: "calm-question",
    number: 1,
    question: "Which saved behavior should the editor keep?",
    choices: [{ label: "Keep the selected behavior" }, { label: "Use the other behavior" }],
    recommended: 0,
    asked: Date.now(),
  }
  const world = stepPageApi("plan", (task) => ({
    ...task,
    id: "proj~calm-initial-plan-question",
    slug: "calm-initial-plan-question",
    openItems: 1,
    gate: null,
    question,
    batch: null,
    items: [],
    answeredQuestions: [],
    parts: { plan: { inScope: [], outOfScope: [], decided: [], assumptions: [] } },
    pages: task.pages?.map((page) =>
      page.step === "plan"
        ? {
            ...page,
            body: "# Plan\n\n## Summary\n\n<!-- fill: outcome -->\n",
            markers: [],
            blocks: [],
            problems: [],
          }
        : page,
    ),
  }))
  publishServerTurn(world.task().id, {
    batch: null,
    questions: [question],
    answered: [],
    links: [],
    items: [],
    agreements: [],
    receipts: [],
  })
  const answerQuestion = mock(async (..._args: Parameters<typeof world.api.answerQuestion>) => ({}))
  const api = { ...world.api, currentTurnLayout: true as const, answerQuestion }
  function Task() {
    const [doc, setDoc] = useState("artifacts/builder-editor.html")
    return (
      <TaskView
        task={world.task()}
        doc={doc}
        version={1}
        theme="light"
        api={api}
        go={(route) => {
          if (route.view === "task") setDoc(route.doc ?? stepView(world.task(), "plan"))
        }}
        reload={() => {}}
        onCopy={() => {}}
        railOpen={false}
        onRail={() => {}}
      />
    )
  }
  const view = rtl.render(<Task />)
  await view.findByTestId("artifact-page-frame")
  rtl.fireEvent.click(await view.findByRole("button", { name: "Your turn · 1" }))
  await view.findByText(question.question)
  expect(view.getByTestId("step-page").textContent).toContain(
    "The Plan opens here when it is ready.",
  )
  const card = view.getByTestId("focus-card")
  card.focus()
  rtl.fireEvent.keyDown(card, { key: "Enter" })
  await rtl.waitFor(() => expect(answerQuestion).toHaveBeenCalledTimes(1))
  expect(answerQuestion.mock.calls[0]).toEqual([
    world.task().id,
    { id: question.id, choice: 0 },
    undefined,
  ])
})
