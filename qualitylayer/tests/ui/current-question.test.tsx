import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import type { AnsweredQuestion, Question } from "../../src/core/task/question.ts"
import type { TaskDetail } from "../../src/ui/api.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { stepPageApi } from "../helpers/stepPageApi.ts"

const rtl: Rtl = await mountDom()
const { App } = await import("../../src/ui/App.tsx")
const { FocusQuestion } = await import("../../src/ui/FocusQuestion.tsx")
const { QuestionBatch } = await import("../../src/ui/turn/QuestionBatch.tsx")

const { ArtifactHostProvider } = await import("../../src/ui/artifact/ArtifactPreview.tsx")
const { statusOf } = await import("../../src/ui/live-status.ts")
const { attentionCount, TaskTopBar } = await import("../../src/ui/shell/TaskTopBar.tsx")
const { AgentChip } = await import("../../src/ui/shell/AgentChip.tsx")
const { publishServerTurn } = await import("../../src/ui/turn/projection.ts")

test("a real question stays actionable above the Plan without a phantom document index", async () => {
  const q = question(1, 1, "section-missing")
  const world = stepPageApi("plan", (t) => withQuestion(t, q))
  const send = mock(() => new Promise<{ answered?: unknown; more?: unknown }>(() => {}))
  world.api.answerQuestion = send
  window.history.replaceState(null, "", `/#/task/${encodeURIComponent(world.task().id)}/01-plan.md`)
  const view = rtl.render(<App api={world.api} events={false} />)
  const card = await view.findByTestId("focus-card")
  expect(card.textContent).toContain(q.question)
  expect(view.queryByTestId("needs-index")).toBeNull()
  const choice = rtl.within(card).getAllByTestId("focus-choice")[0]
  if (!choice) throw new Error("the real question must offer a choice")
  rtl.fireEvent.click(choice)
  expect(send).toHaveBeenCalledTimes(1)
})

test("attention counts human questions and the Plan and final gates while build needs stay deferred", () => {
  const world = stepPageApi("plan")
  const q = question(1, 1, "present")
  const point = {
    id: "plan:done:1",
    kind: "done",
    step: "plan",
    state: "open",
    what: "One outcome",
    uncounted: true,
    blocking: false,
    answers: { options: [] },
  } as unknown as import("../../src/core/items.ts").Item
  const base = {
    batch: {
      id: "counts",
      asked: 1,
      agent: "codex",
      session: null,
      questions: [q],
      links: [{ questionId: q.id, points: [1] }],
    },
    questions: [q],
    answered: [],
    links: [{ questionId: q.id, points: [1] }],
    items: [point],
    agreements: [],
    receipts: [],
  } as import("../../src/interaction/contracts.ts").TurnSnapshot
  let n = 0
  const show = (snapshot: typeof base, patch: Partial<TaskDetail> = {}, view = "01-plan.md") => {
    const task = {
      ...world.task(),
      id: `attention-${++n}`,
      stage: "plan",
      gate: null,
      openItems: 8,
      ...patch,
    } as TaskDetail
    publishServerTurn(task.id, snapshot)
    const props = {
      task,
      api: world.api,
      view,
      version: 0,
      theme: "light",
      tabs: [],
      onOpen: () => {},
      onCopy: () => {},
      reload: () => {},
      live: { busy: false, decide: async () => true, quote: () => {} },
    } as unknown as import("../../src/ui/interaction/props.ts").TaskSurfaceProps
    const mounted = rtl.render(<TaskTopBar {...props} actions={false} />)
    const pill = mounted.container.querySelector<HTMLButtonElement>(".ir-turn-pill")
    const result = {
      attention: attentionCount(task, view, snapshot),
      text: pill?.textContent ?? null,
      approval: mounted.queryAllByRole("button", { name: "Approve Plan" }).length,
    }
    mounted.unmount()
    return result
  }
  expect(show(base)).toEqual({ attention: 1, text: "Your turn · 1", approval: 0 })
  const answer = {
    id: q.id,
    number: 1,
    question: q.question,
    choice: "A",
    at: 5,
    via: "app",
    delivered: true,
  } as AnsweredQuestion
  const answered = { ...base, questions: [], answered: [answer] }
  expect(show(answered)).toEqual({ attention: 0, text: null, approval: 0 })
  const folded = {
    ...answered,
    receipts: [
      {
        id: `counts:${q.id}:5`,
        kind: "question",
        state: "acted",
        saved: 5,
        pickedUp: 6,
        acted: 7,
        reply: "Recorded",
      },
    ],
  } as typeof base
  expect(show(folded)).toEqual({ attention: 0, text: null, approval: 0 })
  const empty = { ...base, batch: null, questions: [], items: [] }
  expect(
    show(
      empty,
      {
        stage: "plan",
        gate: {
          id: "g",
          target: "01-plan.md",
          decision: "pending",
          settled: false,
        } as TaskDetail["gate"],
      },
      "01-plan.md",
    ),
  ).toEqual({ attention: 1, text: null, approval: 1 })
  const needed = {
    stage: "implement" as const,
    action: null,
    live: { ...world.task().live, needs: [{ for: "T1", state: "open" }] } as TaskDetail["live"],
  }
  expect(show(empty, needed, "checkpoint")).toEqual({
    attention: 0,
    text: null,
    approval: 0,
  })
  for (const [stage, verifyMode, view] of [
    ["implement", null, "checkpoint"],
    ["verify", "checking", "verify"],
  ] as const) {
    expect(show(base, { ...needed, stage, verifyMode }, view)).toEqual({
      attention: 0,
      text: null,
      approval: 0,
    })
  }
  const yours = { stage: "verify" as const, verifyMode: "yours" as const }
  expect(show(empty, { ...needed, ...yours }, "verify")).toEqual({
    attention: 0,
    text: null,
    approval: 0,
  })
  expect(show(base, yours, "verify")).toEqual({
    attention: 0,
    text: null,
    approval: 0,
  })
  expect(show(empty, { stage: "implement", action: "implement" }, "implement")).toEqual({
    attention: 1,
    text: "Your turn · 1",
    approval: 0,
  })
  expect(show(empty, needed, "verify")).toEqual({ attention: 0, text: null, approval: 0 })
  expect(show(base, { stage: "shipped" })).toEqual({ attention: 0, text: null, approval: 0 })
})
test("quiet build attention keeps stopped-agent status and recovery accessible", async () => {
  const world = stepPageApi("implement")
  const task = {
    ...world.task(),
    action: null,
    openItems: 1,
    live: {
      signals: {
        agent: "codex",
        hook: null,
        tool: null,
        transcript: Date.now(),
        cli: null,
        question: null,
        process: "gone",
        end: { at: Date.now(), kind: "session-end" },
        agents: [],
      },
      progress: null,
      needs: [],
      refusal: null,
      question: null,
    },
  } as TaskDetail
  expect(attentionCount(task, "checkpoint", null)).toBe(0)
  const view = rtl.render(<AgentChip task={task} api={world.api} onCopy={() => {}} />)
  rtl.fireEvent.click(view.getByRole("button", { name: /Agent status · Codex · stopped/ }))
  expect(await view.findByTestId("interaction-status-panel")).toBeTruthy()
  expect(view.getByTestId("status-panel-body").textContent).toContain("Stopped")
  expect(view.getByTestId("status-panel-body").textContent).toContain("your answers are kept")
})
test("a final-gate question names Verify while keeping its Verify-route target", () => {
  const task = stepPageApi("verify", (t) => ({ ...t, stage: "verify", verifyMode: "yours" })).task()
  const q = question(1, 1, "present")
  q.gate = "final"
  q.about = { doc: "verify", section: "Done means", quote: "Summary" }
  const open = mock(() => {})
  const view = rtl.render(
    <FocusQuestion
      task={task}
      focus={{ kind: "asking", question: q, answered: [] }}
      doc="checkpoint"
      theme="light"
      onOpenDoc={open}
      actions={{
        answer: () => new Promise(() => {}),
        cancel: async () => true,
        change: async () => true,
      }}
    />,
  )
  expect(view.getByTestId("focus-settles").textContent).toContain("In Verify")
  rtl.fireEvent.click(view.getByTestId("focus-settles").querySelector("button") as HTMLElement)
  expect(open).toHaveBeenCalledWith("verify", "Done means")
})
const { loadMermaidFrom } = await import("../../src/ui/reader/MermaidBlock.tsx")
/** The diagram sources Mermaid was asked to draw. */
const drawn: string[] = []
const oldSource = globalThis.WebSocket
const streams: { onmessage: ((e: MessageEvent) => void) | null }[] = []
class TestSource {
  onmessage: ((e: MessageEvent) => void) | null = null
  constructor() {
    streams.push(this)
  }
  close() {}
}
loadMermaidFrom(
  async () =>
    ({
      default: {
        initialize() {},
        render: async (_id: string, source: string) => {
          drawn.push(source)
          return { svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' }
        },
      },
    }) as never,
)

afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(async () => {
  globalThis.WebSocket = oldSource
  await unmountDom(rtl)
})
beforeEach(() => {
  localStorage.clear()
  streams.length = 0
  globalThis.WebSocket = TestSource as unknown as typeof WebSocket
  window.history.replaceState(null, "", "/")
})

function question(
  number: number,
  grade: 1 | 2 | 3,
  anchor: "present" | "section-missing" | "quote-missing",
): Question {
  return {
    id: `q${number}`,
    number,
    grade,
    agent: "codex",
    asked: Date.now(),
    recommended: 0,
    question:
      number === 1
        ? "What should the first Teams release let teammates do?"
        : "How should companies get the first Teams release?",
    why: "Validate installation before the public launch.",
    about: {
      doc: "01-plan.md",
      section: anchor === "section-missing" ? "Launch" : "Problem",
      ...(anchor === "quote-missing" ? { quote: "Each company must allow the Teams app." } : {}),
    },
    choices: [
      {
        label: "Company pilot",
        facts: ["Admins install the package"],
        diagram: "graph LR; A-->B",
        evidence: [{ label: "Pilot findings" }],
      },
      {
        label: "Store launch",
        facts: ["Microsoft reviews it"],
        diagram: "graph LR; A-->C",
        evidence: [{ label: "Store findings" }],
      },
    ],
  }
}
const receipt = (q: Question): AnsweredQuestion => ({
  id: q.id,
  number: q.number,
  question: q.question,
  choice: q.choices[0]?.label ?? "Company pilot",
  at: Date.now(),
  via: "app",
  agent: "codex",
  delivered: true,
})
function withQuestion(
  t: TaskDetail,
  q: Question | null,
  answeredQuestions: AnsweredQuestion[] = [],
): TaskDetail {
  return {
    ...t,
    title: "Microsoft Teams integration",
    // The Plan is still being prepared: no gate waits yet.
    gate: null,
    action: null,
    question: q,
    answeredQuestions,
    items: [],
    openItems: 0,
    live: undefined,
    session: {
      agent: "codex",
      state: "busy",
      phase: "plan",
      heartbeat: Date.now(),
      since: Date.now(),
      checkout: "/fixture",
    },
    questionWait: q ? { at: Date.now(), id: q.id, pid: 1, waiting: true } : null,
  }
}

test("batch number keys select once, own words use Enter, and the artifact belongs only to its question", async () => {
  const q = question(1, 3, "present")
  if (q.choices[0])
    q.choices[0].evidence = [{ label: "Session band", href: "artifacts/session-band.html" }]
  if (q.choices[1])
    q.choices[1].evidence = [{ label: "Same artifact", href: "artifacts/session-band.html" }]
  const unrelated = question(2, 1, "present")
  const batch = {
    id: "keyboard-artifact",
    asked: 1,
    agent: "codex",
    session: null,
    questions: [q, unrelated],
    links: [q, unrelated].map((q) => ({ questionId: q.id, points: [1] })),
  }
  const turn = {
    batch,
    questions: batch.questions,
    answered: [],
    links: batch.links,
    items: [],
    agreements: [],
    receipts: [],
  }
  const answers: unknown[] = []
  let finish: (ok: boolean) => void = () => {}
  const send = (answer: unknown) => {
    answers.push(answer)
    return new Promise<boolean>((resolve) => {
      finish = resolve
    })
  }
  const load = mock(async (_file: string) => "<html><body>Session band</body></html>")
  const view = rtl.render(
    <ArtifactHostProvider
      value={{
        artifacts: [],
        load,
        open: () => {},
      }}
    >
      <QuestionBatch turn={turn} send={send} theme="light" onOpenDoc={() => {}} />
    </ArtifactHostProvider>,
  )
  const preview = await view.findByTestId("artifact-preview")
  expect(view.getAllByTestId("artifact-preview").length).toBe(1)
  await rtl.waitFor(() =>
    expect(load.mock.calls.map(([file]) => file)).toEqual(["artifacts/session-band.html"]),
  )
  await rtl.waitFor(() =>
    expect(preview.querySelector("iframe")?.getAttribute("srcdoc")?.includes("Session band")).toBe(
      true,
    ),
  )
  // One row names the screen and ends in Open in card; full size is one step further, in the card.
  expect(view.getByTestId("question-screen").querySelector(".gal-solo")?.textContent).toBe(
    "Session band",
  )
  expect(view.getByRole("button", { name: "Open Session band in card" })).toBeTruthy()
  const card = view.getByTestId("question-batch")
  rtl.fireEvent.keyDown(card, { key: "2" })
  rtl.fireEvent.keyDown(card, { key: "2", repeat: true })
  expect(answers).toEqual([{ id: q.id, batch: batch.id, choice: 1 }])
  await rtl.act(async () => finish(true))
  rtl.fireEvent.focus(view.getByLabelText("Your own answer"))
  const field = view.getByRole("textbox")
  rtl.fireEvent.change(field, { target: { value: "My own choice" } })
  rtl.fireEvent.keyDown(field, { key: "Enter", shiftKey: true })
  expect(answers).toHaveLength(1)
  rtl.fireEvent.keyDown(field, { key: "Enter" })
  expect(answers.at(-1)).toEqual({ id: q.id, batch: batch.id, text: "My own choice" })
  rtl.fireEvent.click(view.getAllByTestId("batch-strip-item")[1] as HTMLElement)
  expect(view.queryByTestId("artifact-preview") === null).toBe(true)
})

test("a republished open card shows its new grade, facts and diagram under the same identity, its evidence kept off the card", async () => {
  const q = question(1, 1, "present")
  const batch = {
    id: "updated-card",
    asked: 1,
    agent: "codex",
    session: null,
    questions: [q],
    links: [{ questionId: q.id, points: [1] }],
  }
  const turn = {
    batch,
    questions: [q],
    answered: [],
    links: batch.links,
    items: [],
    agreements: [],
    receipts: [],
  }
  const view = rtl.render(<QuestionBatch turn={turn} send={() => true} theme="light" />)
  expect(view.queryByTestId("mermaid")).toBeNull()
  const changed = {
    ...q,
    grade: 3 as const,
    choices: q.choices.map((choice) => ({
      ...choice,
      facts: ["Updated decision fact"],
      diagram: "graph LR; New-->Finding",
      evidence: [{ label: "Updated decision evidence" }],
    })),
  }
  view.rerender(
    <QuestionBatch
      turn={{ ...turn, questions: [changed], batch: { ...batch, questions: [changed] } }}
      send={() => true}
      theme="light"
    />,
  )
  expect(view.getByTestId("question-batch").querySelector('[data-question-id="q1"]')).toBeTruthy()
  // The recommended row opens with its facts; the other shows its first fact until it is opened.
  expect(view.getAllByText("Updated decision fact")).toHaveLength(2)
  // Evidence is for the agents: it goes to the step's agents file, never onto the card.
  expect(view.queryByText("Updated decision evidence")).toBeNull()
  const heads = view.getAllByTestId("batch-choice-head")
  expect(heads.map((head) => head.getAttribute("aria-expanded"))).toEqual(["true", "false"])
  rtl.fireEvent.click(heads[1] as HTMLElement)
  expect(view.queryByText("Updated decision evidence")).toBeNull()
  const diagrams = await view.findAllByTestId("mermaid")
  expect(diagrams).toHaveLength(2)
  // A thumbnail has one control, Enlarge; the republished diagram is the one drawn.
  expect(
    rtl.within(diagrams[0] as HTMLElement).getAllByRole("button", { name: "Enlarge the diagram" }),
  ).toHaveLength(1)
  expect(drawn).toContain("graph LR; New-->Finding")
})

test("batch shortcuts reach ninth choices and leave typed digits alone", () => {
  const q = {
    ...question(1, 1, "present"),
    choices: Array.from({ length: 9 }, (_, n) => ({ label: `Choice ${n + 1}` })),
  }
  const batch = {
    id: "nine-keys",
    asked: 1,
    agent: "codex",
    session: null,
    questions: [q],
    links: [{ questionId: q.id, points: [1] }],
  }
  const turn = {
    batch,
    questions: [q],
    answered: [],
    links: batch.links,
    items: [],
    agreements: [],
    receipts: [],
  }
  const send = mock(() => true)
  const view = rtl.render(<QuestionBatch turn={turn} send={send} theme="light" />)
  rtl.fireEvent.keyDown(view.getByTestId("question-batch"), { key: "9" })
  expect(send).toHaveBeenCalledWith({ id: q.id, batch: batch.id, choice: 8 })
  rtl.fireEvent.focus(view.getByLabelText("Your own answer"))
  rtl.fireEvent.keyDown(view.getByRole("textbox"), { key: "2" })
  expect(send).toHaveBeenCalledTimes(1)
})

test("current-question shortcuts work from navigation without taking editable, dialog or control keys", () => {
  const q = question(1, 2, "present")
  const batch = {
    id: "navigation-keys",
    asked: 1,
    agent: "codex",
    session: null,
    questions: [q],
    links: [{ questionId: q.id, points: [1] }],
  }
  const turn = {
    batch,
    questions: [q],
    answered: [],
    links: batch.links,
    items: [],
    agreements: [],
    receipts: [],
  }
  const send = mock(() => true)
  const render = () => (
    <>
      <button type="button" role="tab">
        Comments
      </button>
      <button type="button">Unrelated action</button>
      <input aria-label="Comment draft" />
      <QuestionBatch taskId="navigation" turn={turn} send={send} theme="light" />
    </>
  )
  const view = rtl.render(render())
  // The choices' facts sit open in their columns; a control that is not a choice (here Tell me
  // more) keeps Enter for itself, as the folded summary did before.
  const control = view.getByRole("button", { name: "Tell me more" })
  control.focus()
  rtl.fireEvent.keyDown(control, { key: "Enter" })
  expect(send).not.toHaveBeenCalled()
  const editable = document.createElement("div")
  editable.setAttribute("contenteditable", "plaintext-only")
  editable.tabIndex = 0
  view.getByTestId("question-batch").append(editable)
  editable.focus()
  rtl.fireEvent.keyDown(editable, { key: "R" })
  expect(send).not.toHaveBeenCalled()
  editable.remove()
  const navigation = view.getByRole("tab")
  navigation.focus()
  rtl.fireEvent.keyDown(navigation, { key: "2" })
  expect(send).toHaveBeenLastCalledWith({ id: q.id, batch: batch.id, choice: 1 })
  view.rerender(render())
  expect(document.activeElement).toBe(navigation)
  rtl.fireEvent.keyDown(navigation, { key: "R" })
  expect(send).toHaveBeenLastCalledWith({ id: q.id, batch: batch.id, choice: 0 })
  view.getByLabelText("Comment draft").focus()
  rtl.fireEvent.keyDown(document.activeElement as Element, { key: "1" })
  view.getByRole("button", { name: "Unrelated action" }).focus()
  rtl.fireEvent.keyDown(document.activeElement as Element, { key: "1" })
  const dialog = document.createElement("div")
  dialog.setAttribute("role", "dialog")
  document.body.append(dialog)
  navigation.focus()
  rtl.fireEvent.keyDown(navigation, { key: "1" })
  expect(send).toHaveBeenCalledTimes(2)
  dialog.remove()
  rtl.fireEvent.keyDown(navigation, { key: "M" })
  expect(document.activeElement).toBe(
    view.getByRole("button", { name: "I don't get the question" }),
  )
  // The recommended choice's facts sit open; the other row folds its facts behind its head.
  expect(view.container.querySelectorAll(".cl-list .cl-facts")).toHaveLength(1)
  const questionBody = view.container.querySelector("[data-testid=batch-question]") as Element
  expect([...questionBody.children].map((node) => node.className).slice(0, 3)).toEqual([
    "",
    "qbc-why",
    "qbc-meta",
  ])
  expect(view.getByLabelText("Your own answer").closest("form")?.getAttribute("aria-label")).toBe(
    "Write your answer",
  )
  expect(
    view
      .getByLabelText("Your own answer")
      .closest("form")
      ?.querySelector('button[type="submit"]')
      ?.getAttribute("aria-label"),
  ).toBe("Send")
})

test("a waiting agent chip opens actual status instead of jumping to the turn", async () => {
  const world = stepPageApi("plan")
  const task = {
    ...world.task(),
    openItems: 1,
    session: {
      agent: "codex",
      state: "waiting",
      since: Date.now(),
      heartbeat: Date.now(),
      phase: "plan",
      checkout: "/fixture",
    },
  } as TaskDetail
  const jump = mock(() => {})
  const view = rtl.render(<AgentChip task={task} api={world.api} onCopy={() => {}} onGo={jump} />)
  rtl.fireEvent.click(view.getByRole("button", { name: "Agent status · Codex · waits for you" }))
  expect(await view.findByTestId("interaction-status-panel")).toBeTruthy()
  expect(view.getByTestId("status-panel-body").textContent).toContain("1 open for you")
  expect(jump).not.toHaveBeenCalled()
})

test("the header hides dollars and requested cost separates known prices from tokens", async () => {
  const world = stepPageApi("plan")
  const usage = {
    tokens: { input: 260000000, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 },
    all: 260000000,
    usd: 4,
    unpriced: [{ model: "no-list-price", tokens: 260000000 }],
  }
  const cost = {
    steps: [{ step: "plan", ms: 0, session: null, ...usage }],
    helpers: [],
    checks: null,
    note: "Estimate",
    missing: 0,
    total: {
      ms: 0,
      ...usage,
    },
  } satisfies import("../../src/core/cost/labels.ts").TaskCost
  const props = {
    // The Plan is still being prepared: no gate waits yet.
    task: { ...world.task(), gate: null, action: null },
    api: world.api,
    view: "01-plan.md",
    version: 0,
    theme: "light",
    tabs: [],
    onOpen: () => {},
    onCopy: () => {},
    reload: () => {},
  } as unknown as import("../../src/ui/interaction/props.ts").TaskSurfaceProps
  const view = rtl.render(<TaskTopBar {...props} cost={cost} />)
  const button = view.getByRole("button", { name: "Cost" })
  expect(view.getByTestId("task-header-actions").textContent).not.toContain("$")
  expect(view.getByTestId("task-header-actions").textContent).not.toContain("tokens")
  rtl.fireEvent.click(button)
  expect(await view.findByTestId("cost-headline")).toBeTruthy()
  expect(view.getByTestId("cost-headline").querySelector("b")?.textContent).toBe("$4.00")
  expect(view.getByTestId("cost-headline").textContent).not.toMatch(/tokens|\+/)
  expect(view.getByTestId("cost-total").children[2]?.textContent).toBe("260M")
  view.unmount()
  const missing = rtl.render(
    <TaskTopBar
      {...props}
      cost={{
        ...cost,
        steps: cost.steps.map((step) => ({ ...step, usd: null })),
        total: { ...cost.total, usd: null },
      }}
    />,
  )
  rtl.fireEvent.click(missing.getByRole("button", { name: "Cost" }))
  expect((await missing.findByTestId("cost-headline")).querySelector("b")?.textContent).toBe("—")
  expect(missing.getByTestId("task-header-actions").textContent).not.toContain("$0.00")
})

describe("the current App ask", () => {
  test("the current detail overrides a summary read before the previous answer", () => {
    const world = stepPageApi("plan", (t) => withQuestion(t, question(2, 2, "section-missing")))
    const task = world.task()
    task.live = {
      signals: null,
      progress: null,
      needs: [],
      refusal: null,
      question: {
        number: 1,
        text: "Previous question",
        ahead: 3,
        gate: null,
        front: false,
        stopped: null,
      },
    }
    expect(statusOf(task).text).toContain("question 2")
    expect(statusOf({ ...task, question: null }).target?.kind).not.toBe("question")
  })

  for (const grade of [1, 2, 3] as const)
    for (const anchor of ["present", "section-missing", "quote-missing"] as const) {
      test(`grade ${grade}, ${anchor}: q1 collapses immediately and q2 replaces it`, async () => {
        const q1 = question(1, grade, anchor)
        const q2 = question(2, grade, anchor)
        const world = stepPageApi("plan", (t) => withQuestion(t, q1))
        world.api.tasks = async () => [world.task()]
        world.api.answerQuestion = async () => {
          const answered = receipt(q1)
          world.set(withQuestion(world.task(), null, [answered]))
          return { answered }
        }
        window.history.replaceState(
          null,
          "",
          `/#/task/${encodeURIComponent(world.task().id)}/01-plan.md`,
        )
        const view = rtl.render(<App api={world.api} events />)
        const card = await view.findByTestId("focus-card")
        rtl.fireEvent.click(
          (rtl.within(card).queryByTestId("focus-choice-choose") ??
            rtl.within(card).getAllByTestId("focus-choice")[0]) as HTMLElement,
        )
        await rtl.waitFor(() => expect(view.queryByTestId("focus-card") === null).toBe(true))
        expect(view.queryByTestId("focus-choices") === null).toBe(true)
        expect(view.queryByTestId("focus-own") === null).toBe(true)
        const compact = view.queryByTestId("focus-answered")
        if (compact) {
          expect(compact.textContent).toContain(q1.choices[0]?.label ?? "Company pilot")
          expect(compact.querySelector("textarea, input") === null).toBe(true)
        }
        expect(view.queryByTestId("focus-sent") === null).toBe(true)
        // The next ask arrives while the same page remains mounted.
        world.set(withQuestion(world.task(), q2, [receipt(q1)]))
        // Deliver the synchronous socket event, then await the actual next-question read.
        rtl.act(() => {
          streams
            .at(-1)
            ?.onmessage?.({ data: JSON.stringify({ type: "task-changed" }) } as MessageEvent)
        })
        await rtl.waitFor(() =>
          expect(view.queryByTestId("focus-card")?.textContent?.includes(q2.question)).toBe(true),
        )
        const next = view.getByTestId("focus-card")
        expect(next.textContent).toContain(q2.question)
        expect(next.textContent).not.toContain(q1.question)
        expect(view.getAllByTestId("focus-card").length).toBe(1)
        expect(view.queryByTestId("needs-entry") === null).toBe(true)
      })
    }

  test("an in-flight answer folds immediately before the server refresh returns", async () => {
    const world = stepPageApi("plan", (t) => withQuestion(t, question(1, 1, "present")))
    const task = world.task()
    const view = rtl.render(
      <FocusQuestion
        task={task}
        focus={{ kind: "asking", question: task.question as Question, answered: [] }}
        doc="01-plan.md"
        theme="light"
        onOpenDoc={() => {}}
        actions={{
          answer: () => new Promise(() => {}),
          cancel: async () => true,
          change: async () => true,
        }}
      />,
    )
    rtl.fireEvent.click(view.getAllByTestId("focus-choice")[0] as HTMLElement)
    expect(view.queryByTestId("focus-sent")).toBeNull()
    // "sent" is said once; a delivery state follows only when it changes (picked up).
    expect(view.getByTestId("focus-answered").textContent).toContain("Question 1 sent")
    expect(view.getByTestId("focus-answered").textContent).not.toContain("sent to")
  })
})

test("Verify lists owner requests and opens evidence without turning a need into spend approval", async () => {
  const { OwnerRequests } = await import("../../src/ui/status/OwnerRequests.tsx")
  const opened = Date.now()
  const need = {
    check: null,
    steps: [],
    place: null,
    ignored: false,
    state: "open",
    opened,
    waiting: null,
    set: null,
    reopened: null,
    resolved: null,
    told: false,
  } as const
  const needs: import("../../src/core/need/need.ts").Need[] = [
    {
      ...need,
      steps: [],
      for: "T35",
      kind: "permission",
      what: "Raise the measurement cap to $375",
      why: "A rerun costs $25.",
    },
    {
      ...need,
      steps: [],
      for: "T32",
      kind: "login",
      what: "Jenkins build 6",
      why: "The console needs your sign-in.",
    },
  ]
  const set = mock(async (_id: string, _note: string) => true)
  const view = rtl.render(
    <OwnerRequests
      taskId="t"
      needs={needs}
      question={null}
      answered={[]}
      agent="Claude Code"
      onSet={set}
    />,
  )
  expect(view.getByText("T35 · Decision needed")).toBeTruthy()
  expect(view.getByText("T32 · Evidence needed")).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "Open request" }))
  expect(view.queryByRole("button", { name: "Approve $375 cap" })).toBeNull()
  expect(view.getByText(/A spending decision needs an explicit question/)).toBeTruthy()
  expect(set).not.toHaveBeenCalled()
  rtl.fireEvent.click(view.getByRole("button", { name: "Open evidence request" }))
  expect((view.getByRole("button", { name: "Save evidence" }) as HTMLButtonElement).disabled).toBe(
    true,
  )
  rtl.fireEvent.change(view.getByRole("textbox", { name: "Evidence or link" }), {
    target: { value: "Sonar upload did not start" },
  })
  rtl.fireEvent.click(view.getByRole("button", { name: "Save evidence" }))
  await rtl.waitFor(() => expect(set).toHaveBeenCalledWith("T32", "Sonar upload did not start"))
  const saved: AnsweredQuestion = {
    id: "budget",
    question: "Raise the cap?",
    choice: "Approve $375 cap",
    number: 1,
    at: opened + 1,
    via: "app",
    ownerRequest: { kind: "budget", need: "T35", since: opened, amountCents: 37_500 },
  }
  view.rerender(
    <OwnerRequests
      taskId="t"
      needs={needs}
      question={null}
      answered={[saved]}
      agent="Claude Code"
      onSet={set}
    />,
  )
  expect(view.getByText("1 open")).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "View decision" }))
  expect(view.getByRole("status").textContent).toContain("The affected checks remain unverified")
})
