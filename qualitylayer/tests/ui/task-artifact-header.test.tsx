import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { useState } from "react"
import type { TaskSurfaceProps, TurnFocusRequest } from "../../src/ui/interaction/props.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { stepPageApi } from "../helpers/stepPageApi.ts"

const rtl = await mountDom()
const { TaskView } = await import("../../src/ui/TaskView.tsx")
const { stepView, stepLineFor } = await import("../../src/ui/model.ts")
const { TaskWorkspace } = await import("../../src/ui/interaction/TaskWorkspace.tsx")
const { publishTurn, resetTurnProjection } = await import("../../src/ui/turn/projection.ts")
const { setDocumentFullSize, setDocumentRecord, setDocumentReturn } = await import(
  "../../src/ui/docs/mode.ts"
)
const originalWidth = window.innerWidth
let tools: HTMLElement | null = null

afterEach(() => {
  rtl.cleanup()
  resetTurnProjection()
  setDocumentFullSize(false)
  setDocumentRecord(null)
  setDocumentReturn(null)
  tools?.remove()
  tools = null
  Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth })
  localStorage.clear()
  window.history.replaceState(null, "", "/")
})
afterAll(() => unmountDom(rtl))

for (const activation of ["turn-keyboard", "turn-pointer"] as const)
  for (const width of [1280, 800]) {
    const step = "plan"
    test(`${activation} opens the pending ${step} question from an artifact at ${width}px`, async () => {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width })
      if (width <= 820) {
        tools = document.createElement("div")
        tools.id = "top-bar-tools"
        document.body.append(tools)
      }
      const question = {
        id: "q-artifact",
        number: 1,
        question: "Which behavior should the editor use?",
        choices: [{ label: "Keep the selected behavior" }, { label: "Use the other behavior" }],
        recommended: 0,
        asked: Date.now(),
      }
      const world = stepPageApi(step, (task) => ({
        ...task,
        id: `${task.id}-question-${step}-${width}-${activation}`,
        question,
        openItems: 1,
        gate: null,
        batch: null,
      }))
      publishTurn(world.task().id, {
        batch: {
          id: "pending-plan",
          asked: question.asked,
          agent: "claude-code",
          session: null,
          questions: [question],
          links: [],
        },
        questions: [question],
        answered: [],
        links: [],
        items: [],
        agreements: [],
        receipts: [],
      })
      let finishNavigation: (() => void) | undefined
      const go = mock(() => {})
      const api = { ...world.api, currentTurnLayout: true as const }
      function Task() {
        const [doc, setDoc] = useState("artifacts/builder-editor.html")
        return (
          <TaskView
            task={world.task()}
            doc={doc}
            version={1}
            theme="qualitylayer"
            api={api}
            go={(route) => {
              go()
              if (route.view === "task") {
                const destination = route.doc ?? stepView(world.task(), step)
                finishNavigation = () => setDoc(destination)
              }
            }}
            reload={() => {}}
            onCopy={() => {}}
            railOpen={false}
            onRail={() => {}}
          />
        )
      }
      const view = rtl.render(
        <>
          <input aria-label="Previous draft" />
          <Task />
        </>,
      )
      await view.findByTestId("artifact-page-frame")
      const button = await rtl.screen.findByRole("button", { name: "Your turn · 1" })
      if (!button) throw new Error("Actual pending-question navigation control was not rendered")
      if (width <= 820) {
        expect(tools?.contains(button)).toBe(true)
        expect(button.closest('[data-testid="task-view"]')).toBeNull()
      }
      const priorFocus = activation === "turn-pointer" ? view.getByRole("textbox") : button
      priorFocus.focus()
      rtl.fireEvent.click(button)
      expect(view.queryByTestId("artifact-page-frame")).not.toBeNull()
      expect(document.activeElement).toBe(priorFocus)
      await rtl.act(async () => finishNavigation?.())
      await view.findByText(question.question)
      await rtl.waitFor(() => {
        const card = view.container.querySelector(
          '[data-testid="interaction-now"] [data-testid="focus-card"]',
        )
        expect(card !== null && card.contains(document.activeElement)).toBe(true)
      })
      expect(go).toHaveBeenCalledTimes(1)
    })
  }

for (const outcome of [
  "mount",
  "selected",
  "initial-focus",
  "navigation",
  "task",
  "question",
  "focus",
] as const)
  test(`a delayed question focus request is consumed by ${outcome}`, async () => {
    const question = {
      id: "delayed-question",
      number: 1,
      question: "Which behavior should stay?",
      choices: [{ label: "Keep it" }, { label: "Change it" }],
      recommended: 0,
      asked: 1,
    }
    const selected = { ...question, id: "selected-question", number: 2, asked: 2 }
    const world = stepPageApi("plan", (task) => ({
      ...task,
      id: `${task.id}-delayed-${outcome}`,
      question: outcome === "selected" ? selected : question,
      gate: null,
      batch:
        outcome === "selected"
          ? {
              id: "multi-question",
              members: [question, selected].map((entry) => ({
                id: entry.id,
                number: entry.number,
                text: entry.question,
                recommended: entry.recommended,
              })),
            }
          : null,
      openItems: 1,
    }))
    if (outcome === "initial-focus") {
      const initial = rtl.render(<button type="button">Existing navigation control</button>)
      initial.getByRole("button").focus()
    }
    const request: TurnFocusRequest = {
      task: world.task().id,
      view: stepView(world.task(), "plan"),
      fromView: "artifacts/builder-editor.html",
      navigation: window.location.hash,
      step: "plan",
      questions: (outcome === "selected" ? [question, selected] : [question]).map(
        ({ id, asked }) => ({ id, asked }),
      ),
      sequence: 1,
      focusAtRequest: document.activeElement,
    }
    const handled = mock((_sequence: number) => {})
    const props: TaskSurfaceProps = {
      task: world.task(),
      api: { ...world.api, currentTurnLayout: true },
      view: request.view,
      version: 1,
      theme: "qualitylayer",
      live: {
        answer: () => {},
        decide: () => {},
        question: {
          answer: async () => true,
          cancel: async () => true,
          change: async () => true,
        },
        setNeed: async () => true,
        copy: () => {},
        open: () => {},
        dir: world.task().dir,
        loadArtifact: (name) => world.api.artifact(world.task().id, name),
        loadEvidence: (name) => world.api.evidence(world.task().id, name),
        loadRecord: (name) => world.api.record(world.task().id, name),
        theme: "qualitylayer",
        busy: false,
      },
      step: stepLineFor(world.task(), request.view, 0),
      tabs: [],
      onOpen: () => {},
      onOpenDoc: () => {},
      onCopy: () => {},
      reload: () => {},
      onSidebar: () => {},
      onFullScreen: () => {},
      turnFocus: request,
      onTurnFocusHandled: handled,
    }
    function Decision({ mounted }: TaskSurfaceProps & { mounted: boolean }) {
      const shown = outcome === "selected" ? selected : question
      return mounted ? (
        <section data-testid="question-batch" data-item-id={`question:${shown.id}`} tabIndex={-1}>
          {shown.question}
        </section>
      ) : null
    }
    const render = (surface: TaskSurfaceProps, mounted: boolean) => (
      <TaskWorkspace now={<Decision {...surface} mounted={mounted} />}>
        <input aria-label="Conversation draft" />
      </TaskWorkspace>
    )
    const view = rtl.render(render(props, false))
    expect(handled).not.toHaveBeenCalled()
    if (outcome === "navigation") {
      window.history.replaceState(null, "", "#/different-task")
      view.rerender(render(props, false))
      window.history.replaceState(null, "", "/")
    } else if (outcome === "task") {
      view.rerender(
        render({ ...props, task: { ...props.task, id: `${props.task.id}-next` } }, false),
      )
    } else if (outcome === "question") {
      view.rerender(
        render({ ...props, task: { ...props.task, question: { ...question, id: "next" } } }, false),
      )
    } else if (outcome === "focus") view.getByRole("textbox").focus()
    view.rerender(render(props, true))
    const card = view.getByTestId("question-batch")
    expect(document.activeElement === card).toBe(
      outcome === "mount" || outcome === "selected" || outcome === "initial-focus",
    )
    expect(handled).toHaveBeenCalledTimes(1)
    view.rerender(render(props, true))
    expect(handled).toHaveBeenCalledTimes(1)
    if (outcome === "focus") expect(document.activeElement).toBe(view.getByRole("textbox"))
  })

for (const step of ["implement", "verify"] as const)
  test(`Back restores the current ${step} from a directly opened artifact`, async () => {
    const world = stepPageApi(step, (task) => ({ ...task, id: `${task.id}-back-${step}` }))
    const go = mock((_route: unknown) => {})
    const props = {
      task: world.task(),
      doc: "artifacts/builder-editor.html",
      version: 1,
      theme: "qualitylayer",
      api: { ...world.api, currentTurnLayout: true as const },
      go,
      reload: () => {},
      onCopy: () => {},
      railOpen: false,
      onRail: () => {},
    }
    const view = rtl.render(<TaskView {...props} />)
    await view.findByTestId("artifact-page-frame")
    const back = await view.findByRole("button", {
      name: `Back to ${step === "implement" ? "Implement" : "Verify"}`,
    })
    rtl.fireEvent.click(back)
    expect(go).toHaveBeenCalledTimes(1)
    const route = go.mock.calls[0]?.[0] as { doc: string }
    expect(route.doc).toBe(stepView(world.task(), step))
    view.rerender(<TaskView {...props} doc={route.doc} />)
    await rtl.waitFor(() => expect(view.queryByTestId("artifact-page-frame")).toBeNull())
    expect(view.container.querySelectorAll(".ir-inline-steps button")).toHaveLength(3)
  })

test("a compact task artifact uses the shared header host and keeps its iframe through sidebar changes", async () => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 })
  tools = document.createElement("div")
  tools.id = "top-bar-tools"
  document.body.append(tools)
  const world = stepPageApi("plan", (task) => ({ ...task, id: `${task.id}-compact` }))
  const cost = mock((id: string) => world.api.cost(id))
  const onRail = mock(() => {})
  const props = {
    task: world.task(),
    doc: "artifacts/builder-editor.html",
    version: 1,
    theme: "qualitylayer",
    api: { ...world.api, cost },
    go: () => {},
    reload: () => {},
    onCopy: () => {},
    railOpen: false,
    onRail,
  }
  const view = rtl.render(<TaskView {...props} />)
  const frame = await view.findByTestId("artifact-page-frame")
  expect(view.getByTestId("task-view").classList.contains("ir-task-frame")).toBe(true)
  expect(view.getByTestId("task-head").hidden).toBe(true)
  const sidebar = await rtl.within(tools).findByTestId("sidebar-button")
  expect(sidebar.closest(".ir-pinned-status")).not.toBeNull()
  expect(document.querySelectorAll('[data-testid="sidebar-button"]')).toHaveLength(1)
  // The artifact's own bar is the only bar: no seven-step track while a task's artifact is open.
  expect(view.container.querySelector(".ir-inline-steps")).toBeNull()
  expect(view.container.querySelector(".ir-workflow-row:not(:empty)")).toBeNull()
  expect(view.getByRole("button", { name: "Back to the Plan" })).toBeTruthy()
  expect(view.container.querySelectorAll(".q-head:not([hidden])")).toHaveLength(0)
  await rtl.waitFor(() => expect(cost).toHaveBeenCalledTimes(1))
  rtl.fireEvent.click(sidebar)
  expect(onRail).toHaveBeenCalled()
  view.rerender(<TaskView {...props} railOpen />)
  expect(view.getByTestId("artifact-page-frame")).toBe(frame)
})

/** A draft titled like the Library artifact it drafts on, so its name could be said twice. */
function draftWorld() {
  const world = stepPageApi("plan", (task) => ({ ...task, id: `${task.id}-draft` }))
  const task = world.task()
  const base = world.api.taskArtifacts
  const api = {
    ...world.api,
    taskArtifacts: async (id: string) => {
      const found = await base(id)
      return {
        ...found,
        task: found.task.map((each) => ({
          ...each,
          title: "App Model",
          draftOn: { artifact: "app-model", page: "plan.html" },
        })),
      }
    },
    artifactsOverview: async () => ({
      projects: [
        {
          id: task.project,
          lasting: [
            {
              name: "app-model",
              title: "App Model",
              pages: [{ page: "plan.html", title: "Plan and limits" }],
              changing: [],
            },
          ],
        },
      ],
    }),
  } as unknown as typeof world.api
  return { task, api }
}

test("the bar says the draft and what it builds on once, and Back restores the step track", async () => {
  tools = document.createElement("div")
  tools.id = "top-bar-tools"
  document.body.append(tools)
  const { task, api } = draftWorld()
  const go = mock((_route: unknown) => {})
  const props = {
    task,
    doc: "artifacts/builder-editor.html",
    version: 1,
    theme: "qualitylayer",
    api,
    go,
    reload: () => {},
    onCopy: () => {},
    railOpen: false,
    onRail: () => {},
  }
  const view = rtl.render(<TaskView {...props} />)
  await view.findByTestId("artifact-page-frame")
  await rtl.waitFor(() => expect(view.getByTestId("draft-base")).toBeTruthy())
  expect(view.container.querySelector(".ir-inline-steps")).toBeNull()
  // "App Model" is the draft's own name and the thing it builds on: said once, with its page.
  expect(
    view.getByRole("toolbar", { name: "Artifact" }).textContent?.match(/App Model/g),
  ).toHaveLength(1)
  expect(view.getByTestId("draft-base").textContent).toContain("Plan and limits")
  const back = view.getByRole("button", { name: "Back to the Plan" })
  rtl.fireEvent.click(back)
  expect(go).toHaveBeenCalledTimes(1)
  const route = go.mock.calls[0]?.[0] as { doc: string }
  expect(route.doc).not.toContain("artifacts/")
  view.rerender(<TaskView {...props} doc={route.doc} />)
  const phases = view.container.querySelector(".ir-inline-steps")
  expect(phases?.querySelectorAll("button")).toHaveLength(3)
})
