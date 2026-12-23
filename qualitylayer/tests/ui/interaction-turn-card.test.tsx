import { afterAll, afterEach, expect, mock, spyOn, test } from "bun:test"
import { resolveTaskAttention } from "../../src/core/interaction-shell/attention.ts"
import type { BatchAnswer, TurnSnapshot } from "../../src/interaction/contracts.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { QuestionBatch } = await import("../../src/ui/turn/QuestionBatch.tsx")
const { YourTurn } = await import("../../src/ui/turn/YourTurn.tsx")
const { DocReader } = await import("../../src/ui/reader/DocReader.tsx")
const { api, interactionApi } = await import("../../src/ui/api.ts")
const { publishServerTurn, resetTurnProjection } = await import("../../src/ui/turn/projection.ts")
const { detail } = await import("../helpers/uiFixtures.ts")
const { clearQuestionDrafts } = await import("../../src/ui/turn/drafts.ts")
const { AgentTurn } = await import("../../src/ui/shell/AgentTurn.tsx")
const { StatusPanel } = await import("../../src/ui/shell/StatusPanel.tsx")
const { DEMO_TASK_ID } = await import("../../src/ui/demo/task/index.ts")
const { createDemoApi } = await import("../../src/ui/demo/api.ts")
const { shellStatus, backgroundAgents } = await import("../../src/core/interaction-shell/status.ts")
afterEach(() => {
  rtl.cleanup()
  clearQuestionDrafts()
  resetTurnProjection()
})
afterAll(() => {
  refresh.mockRestore()
  unmountDom(rtl)
})
const questions = [1, 2].map((n) => ({
  id: `q${n}`,
  question: `Decision ${n}?`,
  choices: [{ label: "Yes" }, { label: "No" }],
  recommended: 0,
  number: n,
  asked: 1,
}))
const turn: TurnSnapshot = {
  batch: { id: "b", asked: 1, agent: "codex", session: null, questions, links: [] },
  questions,
  answered: [],
  links: [
    { questionId: "q1", points: [1] },
    { questionId: "q2", points: [2] },
  ],
  items: [],
  agreements: [],
  receipts: [],
}
test("Plan shows one question, visible own words and the strip to reach the others, without claiming activity", () => {
  const view = rtl.render(<QuestionBatch turn={turn} send={() => true} theme="light" />)
  expect(view.getByText("Decision 1?")).toBeDefined()
  expect(view.queryByText("Decision 2?")).toBeNull()
  expect(view.getByLabelText("Your own answer")).toBeDefined()
  expect(view.getAllByTestId("batch-strip-item")).toHaveLength(2)
  expect(view.queryByText(/Skip for now/)).toBeNull()
  expect(view.container.textContent).not.toContain("keeps working meanwhile")
})
const refresh = spyOn(interactionApi, "task").mockResolvedValue({ turn } as never)

test("archived Plan records remain readable without an answer card", () => {
  const task = detail({ archived: true })
  publishServerTurn(task.id, turn)
  const view = rtl.render(
    <YourTurn
      {...({
        task,
        api,
        view: "01-plan.md",
        version: 1,
        reload: () => {},
        onCopy: () => {},
      } as unknown as import("../../src/ui/interaction/props.ts").TaskSurfaceProps)}
    />,
  )
  expect(view.queryByTestId("question-batch")).toBeNull()
  expect(view.queryByTestId("interaction-agent-turn")).toBeNull()
  view.rerender(
    <>
      <YourTurn
        {...({
          task,
          api,
          view: "01-plan.md",
          version: 1,
          reload: () => {},
          onCopy: () => {},
        } as unknown as import("../../src/ui/interaction/props.ts").TaskSurfaceProps)}
      />
      <DocReader
        markdown={"# Archived discussion\n\nThe saved scope remains readable."}
        theme="light"
        loadArtifact={async () => ""}
      />
    </>,
  )
  expect(view.getByText("The saved scope remains readable.")).toBeTruthy()
})

for (const [view, title] of [
  ["checkpoint", "Implementation hasn’t started"],
  ["verify", "Verification hasn’t started"],
])
  test(`future ${view} explains its prerequisite and returns to the actual Plan step`, () => {
    const task = detail({ stage: "plan", question: null, items: [], gate: null })
    const open = mock()
    const props = {
      task,
      api,
      view,
      version: 1,
      theme: "light",
      live: { busy: false },
      step: {},
      tabs: [],
      onOpen: open,
      onCopy: mock(),
      reload: mock(),
      onSidebar: mock(),
    } as unknown as import("../../src/ui/interaction/props.ts").TaskSurfaceProps
    const rendered = rtl.render(<YourTurn {...props} />)
    expect(rendered.getByRole("heading", { name: title })).toBeTruthy()
    expect(rendered.queryByTestId("interaction-agent-turn")).toBeNull()
    expect(rendered.queryByTestId("question-batch")).toBeNull()
    expect(rendered.queryByTestId("decision-card")).toBeNull()
    rtl.fireEvent.click(rendered.getByRole("button", { name: "Back to Plan" }))
    expect(open).toHaveBeenCalledWith("01-plan.md")
  })

for (const [view, title] of [
  ["checkpoint", "Implementation hasn’t started"],
  ["verify", "Verification hasn’t started"],
])
  test(`future ${view} also explains its boundary in the source demo adapter`, () => {
    const open = mock()
    const props = {
      task: detail({ stage: "plan", question: null, items: [], gate: null }),
      api: { currentTurnLayout: true },
      view,
      version: 1,
      theme: "light",
      live: { busy: false },
      step: {},
      tabs: [],
      onOpen: open,
      onCopy: mock(),
      reload: mock(),
      onSidebar: mock(),
    } as unknown as import("../../src/ui/interaction/props.ts").TaskSurfaceProps
    const rendered = rtl.render(<YourTurn {...props} />)
    expect(rendered.getByRole("heading", { name: title })).toBeTruthy()
    expect(rendered.queryByTestId("question-batch")).toBeNull()
    expect(rendered.queryByTestId("decision-card")).toBeNull()
    rtl.fireEvent.click(rendered.getByRole("button", { name: "Back to Plan" }))
    expect(open).toHaveBeenCalledWith("01-plan.md")
  })
test("future implementation names Plan as the actual prerequisite step", () => {
  const open = mock()
  const props = {
    task: detail({ stage: "plan", gate: null, question: null, items: [] }),
    api,
    view: "checkpoint",
    version: 1,
    theme: "light",
    live: { busy: false },
    step: {},
    tabs: [],
    onOpen: open,
    onCopy: mock(),
    reload: mock(),
    onSidebar: mock(),
  } as unknown as import("../../src/ui/interaction/props.ts").TaskSurfaceProps
  const rendered = rtl.render(<YourTurn {...props} />)
  expect(
    rendered.getByText(
      "The task is still in Plan. Build work appears here after you approve the Plan.",
    ),
  ).toBeTruthy()
  rtl.fireEvent.click(rendered.getByRole("button", { name: "Back to Plan" }))
  expect(open).toHaveBeenCalledWith("01-plan.md")
})

// The last decision before the page is drawn is one question with two options, the first recommended.
// Either is answered through the API's answerQuestion, which the demo's local adapter settles; the card
// becomes the receipt of the click.
for (const pick of ["recommended", "other"] as const)
  test(`the source demo's open question takes the ${pick} option through its local answer adapter`, async () => {
    const fetch = spyOn(globalThis, "fetch").mockRejectedValue(new Error("No live API in demo"))
    try {
      const demo = createDemoApi(() => {}, "plan", {}, "plan-decide").api
      const answerQuestion = mock(demo.answerQuestion)
      const api = { ...demo, answerQuestion } as typeof demo
      const task = await api.task(DEMO_TASK_ID)
      const question = task.question
      if (!question) throw new Error("The Plan fixture must contain its open decision")
      expect(question.choices).toHaveLength(2)
      const props = {
        task,
        api,
        view: "01-plan.md",
        version: 1,
        theme: "light",
        live: { busy: false },
        step: {},
        tabs: [],
        onOpen: mock(),
        onCopy: mock(),
        reload: mock(),
        onSidebar: mock(),
      } as unknown as import("../../src/ui/interaction/props.ts").TaskSurfaceProps
      const rendered = rtl.render(<YourTurn {...props} />)
      // The options are graded: the recommended one starts open with its facts and evidence, the
      // other opens on a click, and Choose this answers.
      const rows = rendered.getAllByTestId("focus-choice")
      expect(rows).toHaveLength(2)
      const [first, second] = rows as [HTMLElement, HTMLElement]
      expect(rtl.within(first).getByRole("button", { name: /^1\s*Recommended/ })).toBeTruthy()
      if (pick === "other")
        rtl.fireEvent.click(rtl.within(second).getByRole("button", { name: /^2\s*/ }))
      rtl.fireEvent.click(
        await rtl
          .within(pick === "recommended" ? first : second)
          .findByTestId("focus-choice-choose"),
      )
      await rtl.waitFor(() => expect(answerQuestion).toHaveBeenCalledTimes(1))
      expect(answerQuestion.mock.calls[0]?.[0]).toBe(DEMO_TASK_ID)
      expect(answerQuestion.mock.calls[0]?.[1]).toEqual({
        id: question.id,
        choice: pick === "recommended" ? 0 : 1,
      })
      const answered = await api.task(DEMO_TASK_ID)
      expect(answered.question).toBeNull()
      // The card is the receipt of the click, naming the option that was chosen.
      const label = question.choices[pick === "recommended" ? 0 : 1]?.label ?? ""
      expect(rendered.getByTestId("focus-answered").textContent).toContain(
        `Question ${question.number} sent`,
      )
      expect(rendered.getByTestId("focus-chosen").textContent).toBe(label)
      expect(fetch).not.toHaveBeenCalled()
    } finally {
      fetch.mockRestore()
    }
  })
test("opens any batch member, sends exact identity, own words and More independently", () => {
  const sent: BatchAnswer[] = []
  const view = rtl.render(
    <QuestionBatch
      turn={turn}
      send={(answer) => {
        sent.push(answer)
        return true
      }}
      theme="light"
    />,
  )
  rtl.fireEvent.click(view.getAllByTestId("batch-strip-item")[1] as HTMLElement)
  rtl.fireEvent.click(view.getAllByTestId("batch-choice")[1] as HTMLElement)
  expect(sent[0]).toEqual({ batch: "b", id: "q2", choice: 1 })
  rtl.fireEvent.click(view.getByText("Your own answer"))
  rtl.fireEvent.change(view.getByLabelText("Your own answer"), { target: { value: "My answer" } })
  rtl.fireEvent.submit(view.getByLabelText("Your own answer").closest("form") as HTMLElement)
  expect(sent[1]).toEqual({ batch: "b", id: "q2", text: "My answer" })
  rtl.fireEvent.click(view.getByText("Tell me more"))
  const ask = view.getByLabelText("Ask something specific about this question")
  rtl.fireEvent.change(ask, { target: { value: "Show evidence" } })
  rtl.fireEvent.keyDown(ask, { key: "Enter" })
  expect(sent[2]).toEqual({ batch: "b", id: "q2", more: { request: "Show evidence" } })
})
test("keyboard arrows select questions; numbers and Enter pick the focused recommendation", () => {
  const sent: BatchAnswer[] = []
  const view = rtl.render(
    <QuestionBatch
      turn={turn}
      send={(answer) => {
        sent.push(answer)
        return true
      }}
      theme="dark"
    />,
  )
  const card = view.getByTestId("question-batch")
  rtl.fireEvent.keyDown(card, { key: "ArrowDown" })
  rtl.fireEvent.keyDown(card, { key: "Enter" })
  expect(sent[0]).toEqual({ batch: "b", id: "q2", choice: 0 })
  rtl.fireEvent.keyDown(card, { key: "ArrowUp" })
  rtl.fireEvent.keyDown(card, { key: "2" })
  expect(sent[1]).toEqual({ batch: "b", id: "q1", choice: 1 })
})

test("custom drafts survive selecting another question, and Tab from the card opens your answer", () => {
  const view = rtl.render(<QuestionBatch turn={turn} send={() => true} theme="light" />)
  rtl.fireEvent.keyDown(view.getByTestId("question-batch"), { key: "Tab" })
  const field = view.getByLabelText("Your own answer") as HTMLTextAreaElement
  rtl.fireEvent.change(field, { target: { value: "Keep this draft" } })
  rtl.fireEvent.click(view.getAllByTestId("batch-strip-item")[1] as HTMLElement)
  rtl.fireEvent.click(view.getAllByTestId("batch-strip-item")[0] as HTMLElement)
  expect((view.getByLabelText("Your own answer") as HTMLTextAreaElement).value).toBe(
    "Keep this draft",
  )
})

test("an exact question jump expands the targeted batch member", () => {
  const view = rtl.render(<QuestionBatch turn={turn} send={() => true} theme="light" />)
  const target = view.container.querySelector('[data-item-id="question:q2"]')
  expect(target).not.toBeNull()
  rtl.fireEvent.focus(target as HTMLElement)
  expect(view.getByTestId("question-batch").dataset.itemId).toBe("question:q2")
})

test("numeric and question-arrow shortcuts work while a choice has focus", () => {
  const sent: BatchAnswer[] = []
  const view = rtl.render(
    <QuestionBatch
      turn={turn}
      send={(answer) => {
        sent.push(answer)
        return true
      }}
      theme="light"
    />,
  )
  const choice = view.getAllByTestId("batch-choice")[0] as HTMLElement
  rtl.fireEvent.keyDown(choice, { key: "2" })
  expect(sent[0]).toEqual({ batch: "b", id: "q1", choice: 1 })
  rtl.fireEvent.keyDown(choice, { key: "ArrowDown" })
  expect(view.getByTestId("question-batch").dataset.itemId).toBe("question:q2")
})

test("a failed last answer keeps its words across optimistic unmount and rollback", async () => {
  const first = questions[0]
  if (!first || !turn.batch) throw new Error("no question fixture")
  const single = { ...turn, questions: [first], batch: { ...turn.batch, questions: [first] } }
  let finish = (_saved: boolean) => {}
  const pending = new Promise<boolean>((resolve) => {
    finish = resolve
  })
  const view = rtl.render(<QuestionBatch turn={single} send={() => pending} theme="light" />)
  rtl.fireEvent.click(view.getByText("Your own answer"))
  rtl.fireEvent.change(view.getByLabelText("Your own answer"), {
    target: { value: "Do not lose my words" },
  })
  rtl.fireEvent.submit(view.getByLabelText("Your own answer").closest("form") as HTMLElement)
  view.rerender(<p>The agent’s turn</p>)
  await rtl.act(async () => {
    finish(false)
    await pending
  })
  view.rerender(<QuestionBatch turn={single} send={() => pending} theme="light" />)
  expect((view.getByLabelText("Your own answer") as HTMLTextAreaElement).value).toBe(
    "Do not lose my words",
  )
})

function turnProps(task: import("../../src/ui/api.ts").TaskDetail) {
  return {
    task,
    view: "implement",
    onCopy: mock(),
  } as unknown as import("../../src/ui/interaction/props.ts").TaskSurfaceProps
}
const busySession = {
  agent: "codex",
  phase: "implement",
  state: "busy",
  heartbeat: Date.now(),
  since: 1,
  checkout: "/repo",
} as const

// Break caught: the step page keeps listing the checks' commands (or their progress) in a card
// above the document, so Implement opens on a block of raw test commands instead of its document.
test("reused and running checks draw no turn card; the header panel shows the running check", () => {
  const now = Date.now()
  const task = detail({
    stage: "implement",
    action: null,
    session: busySession,
    checkProgress: [
      {
        check: "live",
        scope: "all",
        started: now - 11 * 60_000,
        command: "bun run test",
        i: 1,
        of: 3,
        files: { done: 238, total: 372 },
        passed: 2140,
        failed: 1,
        pid: 1,
        heartbeat: now,
        running: true,
      },
    ],
    reusedChecks: ["bun run typecheck"],
  })
  const card = rtl.render(<AgentTurn {...turnProps(task)} />)
  expect(card.queryByTestId("interaction-agent-turn")).toBeNull()
  expect(card.container.textContent).toBe("")
  card.unmount()
  const status = shellStatus(task, now)
  const panel = rtl.render(
    <StatusPanel
      task={task}
      shell={{
        status,
        signals: status.signals,
        agents: backgroundAgents(task, now),
        steps: [],
        nextForYou: null,
      }}
      now={now}
      onCopy={mock()}
    />,
  )
  const progress = panel.getByTestId("check-progress")
  expect(progress.textContent).toContain("238 of 372 test files")
  expect(progress.textContent).toContain("1 failed")
  expect(progress.textContent).toContain("11 min")
  expect(panel.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("238")
  expect(panel.container.textContent).not.toContain("reused: nothing changed")
})

test("the page does not repeat that the agent stopped: the banner says it and continues it", () => {
  const task = detail({
    stage: "implement",
    action: null,
    session: busySession,
    live: {
      signals: {
        agent: "codex",
        hook: null,
        tool: null,
        transcript: null,
        cli: null,
        question: null,
        process: "gone",
        end: null,
        agents: [],
      },
      needs: [],
      question: null,
      refusal: null,
      progress: null,
    },
  })
  expect(resolveTaskAttention(task)?.kind).toBe("session-stalled")
  const card = rtl.render(<AgentTurn {...turnProps(task)} />)
  expect(card.container.textContent).toBe("")
})
