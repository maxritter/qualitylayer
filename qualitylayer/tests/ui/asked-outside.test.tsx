// Terminal preference keeps a directly actionable App question; native status is evidence-based.

import { afterAll, afterEach, expect, mock, spyOn, test } from "bun:test"
import type { TurnSnapshot } from "../../src/interaction/contracts.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { YourTurn } = await import("../../src/ui/turn/YourTurn.tsx")
const { api, interactionApi } = await import("../../src/ui/api.ts")
const { publishServerTurn, resetTurnProjection } = await import("../../src/ui/turn/projection.ts")
const { clearQuestionDrafts } = await import("../../src/ui/turn/drafts.ts")
const { detail } = await import("../helpers/uiFixtures.ts")
const { stepPageApi } = await import("../helpers/stepPageApi.ts")
const { TaskView } = await import("../../src/ui/TaskView.tsx")
const { demoWalkthrough } = await import("../../src/ui/demo/task/walkthrough.ts")

const questions = [1, 2, 3].map((n) => ({
  id: `q${n}`,
  question: `Decision ${n}?`,
  why: n === 1 ? "The retry count decides how long a failing job holds the queue." : undefined,
  choices: [{ label: "Three tries" }, { label: "Five tries" }, { label: "Never retry" }],
  recommended: 1,
  number: n,
  asked: 1,
}))
const turnOf = (answeredFirst = false): TurnSnapshot => ({
  batch: {
    id: "b",
    asked: 1,
    agent: "codex",
    session: null,
    step: "plan",
    title: "Scope and what done means",
    questions: answeredFirst ? questions.slice(1) : questions,
    links: questions.map((q) => ({ questionId: q.id, points: [Number(q.id.slice(1))] })),
  },
  questions: answeredFirst ? questions.slice(1) : questions,
  answered: answeredFirst
    ? [
        {
          id: "q1",
          number: 1,
          question: "Decision 1?",
          choice: "Three tries",
          choices: ["Three tries", "Five tries", "Never retry"],
          at: Date.now(),
          delivered: true,
        },
      ]
    : [],
  links: questions.map((q) => ({ questionId: q.id, points: [Number(q.id.slice(1))] })),
  items: [],
  agreements: [],
  receipts: [],
})

const refresh = spyOn(interactionApi, "task").mockResolvedValue({ turn: turnOf() } as never)
/** The server's turn and the one the page already holds are the same. */
const serve = (id: string, turn: TurnSnapshot) => {
  refresh.mockResolvedValue({ turn } as never)
  publishServerTurn(id, turn)
}
afterEach(() => {
  rtl.cleanup()
  clearQuestionDrafts()
  resetTurnProjection()
})
afterAll(() => {
  refresh.mockRestore()
  unmountDom(rtl)
})

type Surface = import("../../src/ui/interaction/props.ts").TaskSurfaceProps
const surface = (answers: "app" | "terminal", extra: Partial<Surface> = {}) => {
  const task = detail({ id: `asked-${answers}`, stage: "plan", answers, question: null })
  return {
    task,
    api,
    view: "01-plan.md",
    version: 1,
    theme: "light",
    live: { busy: false },
    step: {},
    tabs: [],
    onOpen: mock(),
    onOpenDoc: mock(),
    onCopy: mock(),
    reload: mock(),
    onSidebar: mock(),
    ...extra,
  } as unknown as Surface
}

for (const answers of ["app", "terminal"] as const)
  test(`a Plan decision follows the approval side when questions are in ${answers}`, async () => {
    const approvals = answers === "app" ? "terminal" : "app"
    const props = surface(answers)
    props.task = { ...props.task, stage: "plan", approvals }
    props.view = "01-plan.md"
    const first = questions[0]
    if (!first) throw new Error("Fixture question missing")
    const question = { ...first, settles: ["plan:decision:d1"] }
    const turn = turnOf()
    turn.questions = [question]
    if (turn.batch) turn.batch = { ...turn.batch, step: "plan", questions: [question] }
    serve(props.task.id, turn)
    const view = rtl.render(<YourTurn {...props} />)
    const card = await view.findByTestId("question-batch")
    expect(rtl.within(card).getByRole("heading", { name: "Decision 1?" })).toBeTruthy()
    expect(view.queryByTestId("asked-outside")).toBeNull()
    expect(view.queryByText("Shown in Codex")).toBeNull()
  })

test("a terminal-preferred batch has live App controls before there is evidence of a native picker", async () => {
  const props = surface("terminal")
  serve(props.task.id, turnOf())
  const view = rtl.render(<YourTurn {...props} />)
  const card = await view.findByTestId("question-batch")
  expect(rtl.within(card).getByRole("heading", { name: "Decision 1?" })).toBeTruthy()
  expect(view.queryByText("Shown in Codex")).toBeNull()
  expect(view.queryByText("Waiting in your own agent")).toBeNull()
  expect(view.queryByText("Answer here instead")).toBeNull()
  expect(view.getAllByTestId("batch-choice")).toHaveLength(3)
  expect(view.getByTestId("batch-settles").textContent).toContain("How we prove it, 1")
  expect(card.textContent).toContain(
    "The retry count decides how long a failing job holds the queue.",
  )
  expect(rtl.within(card).getByLabelText("Your own answer")).toBeTruthy()
})

test("native presentation adds a label without changing the actionable App controls", async () => {
  const props = surface("terminal")
  serve(props.task.id, { ...turnOf(), nativeQuestions: { q1: "codex" } })
  const view = rtl.render(<YourTurn {...props} />)
  expect(await view.findByText("Shown in Codex")).toBeTruthy()
  expect(view.getAllByTestId("batch-choice")).toHaveLength(3)
  expect(view.queryByText("Answer here instead")).toBeNull()
  expect(view.queryByTestId("answer-here-note")).toBeNull()
})

test("answers that arrive show as answered and the card moves to the next open question", async () => {
  const props = surface("terminal")
  serve(props.task.id, turnOf(true))
  const view = rtl.render(<YourTurn {...props} />)
  const card = await view.findByTestId("question-batch")
  expect(rtl.within(card).getByRole("heading", { name: "Decision 2?" })).toBeTruthy()
  // The recorded answer precedes the next actionable question.
  const receipt = view.getByTestId("batch-receipt")
  expect(receipt.textContent).toContain("Question 1 sent")
  expect(receipt.textContent).toContain("Three tries")
  expect(receipt.textContent).toContain("picked up by Codex")
  expect(view.getByTestId("batch-settles").textContent).toContain("How we prove it, 2")
  expect(view.queryByText("Shown in Codex")).toBeNull()
})

test("a task that runs in the App keeps the card that takes the answer", async () => {
  const props = surface("app")
  serve(props.task.id, turnOf())
  const view = rtl.render(<YourTurn {...props} />)
  expect(await view.findByTestId("question-batch")).toBeTruthy()
  expect(view.queryByTestId("asked-outside")).toBeNull()
  expect(view.getAllByTestId("batch-choice")).toHaveLength(3)
  expect(view.getByText("Tell me more")).toBeTruthy()
  expect(view.container.textContent).not.toContain("Answer in Codex")
})

test("a single terminal-preferred question stays actionable without a batch", async () => {
  const question = { ...questions[0], ahead: 2 }
  const props = surface("terminal")
  props.task.question = question as never
  serve(props.task.id, {
    ...turnOf(),
    batch: null,
    questions: [question] as never,
  })
  const view = rtl.render(<YourTurn {...props} />)
  const card = await view.findByTestId("focus-card")
  expect(rtl.within(card).getByRole("heading", { name: "Decision 1?" })).toBeTruthy()
  expect(view.queryByTestId("batch-strip")).toBeNull()
  expect(view.getAllByTestId("focus-choice")).toHaveLength(3)
  expect(view.queryByText("Shown in Codex")).toBeNull()
})

function reviewTask(props: Surface) {
  // Verify turned to the person: the review half of the page.
  const world = stepPageApi("verify", (task) => ({
    ...task,
    stage: "verify",
    verifyMode: "yours",
    id: props.task.id,
    answers: props.task.answers,
    question: props.task.question,
    gate: props.task.gate,
  }))
  return rtl.render(
    <TaskView
      task={world.task()}
      doc="verify"
      version={props.version}
      theme="light"
      api={
        {
          ...world.api,
          currentTurnLayout: true,
          // The walkthrough has counted the change, as on the Verify review.
          walkthrough: async () => demoWalkthrough(),
        } as typeof world.api
      }
      go={mock()}
      reload={props.reload}
      onCopy={async (text, note) => {
        props.onCopy(await text, note)
        return true
      }}
      railOpen={false}
      onRail={mock()}
    />,
  )
}

test("at the Verify review, a genuine terminal question keeps the header's approval", async () => {
  const { pendingGate } = await import("../helpers/uiFixtures.ts")
  const props = surface("terminal")
  props.task = {
    ...props.task,
    stage: "verify",
    verifyMode: "yours",
    gate: pendingGate("final"),
  }
  props.view = "verify"
  serve(props.task.id, {
    ...turnOf(),
    batch: { ...(turnOf().batch as NonNullable<TurnSnapshot["batch"]>), step: "verify" },
  })
  const view = reviewTask(props)
  expect(await view.findByTestId("question-batch")).toBeTruthy()
  expect(view.getAllByRole("button", { name: "Approve result" })).toHaveLength(1)
  expect((view.getByRole("button", { name: "Approve result" }) as HTMLButtonElement).disabled).toBe(
    false,
  )
  expect(view.queryByText("Answer here instead")).toBeNull()
})

test("at the Verify review, a genuine App question leaves the final approval in the header", async () => {
  const { pendingGate } = await import("../helpers/uiFixtures.ts")
  const props = surface("app")
  props.task = {
    ...props.task,
    stage: "verify",
    verifyMode: "yours",
    gate: pendingGate("final"),
  }
  props.view = "verify"
  serve(props.task.id, {
    ...turnOf(),
    batch: { ...(turnOf().batch as NonNullable<TurnSnapshot["batch"]>), step: "verify" },
  })
  const view = reviewTask(props)
  expect(await view.findByTestId("question-batch")).toBeTruthy()
  expect(view.queryByTestId("asked-outside")).toBeNull()
  expect(view.getAllByRole("button", { name: "Approve result" })).toHaveLength(1)
  expect((view.getByRole("button", { name: "Approve result" }) as HTMLButtonElement).disabled).toBe(
    false,
  )
})
