// Home (Home 1a, 1c, 1d, 1e, 1h): what needs you across tasks, grouped by task, each item answered
// in place when it is quick and opened at its step when it is not; the questions from teammates;
// what runs; what shipped. The sidebar and ⌘K narrow it to one list.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { Item } from "../../src/core/items.ts"
import { needsOf } from "../../src/core/needs.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { detail, pendingGate, summary } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { Home } = await import("../../src/ui/Home.tsx")

const { Sidebar } = await import("../../src/ui/Sidebar.tsx")

import type { Api } from "../../src/ui/api.ts"

afterEach(() => {
  rtl.cleanup()
  localStorage.clear()
})
afterAll(() => unmountDom(rtl))

/** A row's title is its button, and its hit area covers the row: opening a row is pressing the title. */
const openRow = (row: HTMLElement) =>
  rtl.fireEvent.click(row.querySelector("button.hf-title") as HTMLElement)

test("Home and sidebar do not revive unbound legacy question forms or fake task links", () => {
  const questions = [
    {
      project: { id: "different", name: "Other project" },
      question: {
        id: "q",
        question: "Which teammate should review the shared report?",
        choices: [{ label: "Ask Ada" }, { label: "Ask Ben" }],
        recommended: 0,
        number: 1,
        asked: 1,
      },
      questionWait: null,
      answeredQuestions: [],
    },
  ] as import("../../src/ui/api.ts").HomeQuestion[]
  const { view } = home([], { project: "current", homeQuestions: questions })
  expect(view.queryByRole("button", { name: /Home questions/ })).toBeNull()
  expect(view.queryByTestId("home-question")).toBeNull()
  const question = questions[0]?.question?.question
  if (!question) throw new Error("The question fixture is missing its text")
  expect(view.queryByText(question)).toBeNull()
  expect(view.queryByTestId("pending-request-overview")).toBeNull()
  expect(view.queryByRole("button", { name: "Open request" })).toBeNull()
  expect(view.queryByText("Where every task stands")).toBeNull()
  const go = mock()
  // The Your turn group belongs to the status grouping.
  localStorage.setItem("qualitylayer-group-by", "status")
  // The list is filtered to the current project: an empty Your turn group stays out of it, and the
  // other project's question never becomes a row or a link there.
  const side = rtl.render(
    <Sidebar
      interaction
      tasks={[summary({ id: "p~mine", stage: "implement" })]}
      projects={[]}
      homeQuestions={questions}
      filter={{ project: "current", agent: "", need: "" }}
      onFilter={() => {}}
      route={{ view: "task", id: "p~other", doc: null }}
      go={go}
      theme="light"
      onToggleTheme={() => {}}
      onOpenSearch={() => {}}
      identity={null}
      onHide={() => {}}
    />,
  )
  expect(side.getByTestId("filter-note").textContent).toContain("Clear filters")
  expect(side.queryByTestId("group-you")).toBeNull()
  expect(side.queryByText("Which teammate should review the shared report?")).toBeNull()
  expect(side.queryByTestId("pending-request")).toBeNull()
  expect(side.queryByTestId("home-question-nav")).toBeNull()
  expect(go).not.toHaveBeenCalled()
})

const H = 3_600_000
const NOW = 1_000 * H

/** An item as the server lists it for a task. */
const item = (patch: Partial<Item> & Pick<Item, "id" | "kind">): Item => ({
  step: "verify",
  family: patch.kind === "confirm" ? "confirm" : patch.kind === "mockup" ? "look" : "fix",
  kindLabel:
    patch.kind === "confirm"
      ? "Only you can confirm"
      : patch.kind === "mockup"
        ? "Mockup"
        : "Found while checking",
  what: `What ${patch.id} says`,
  answers: {
    options: patch.kind === "confirm" ? ["confirm", "record"] : ["accept", "fix"],
  },
  blocking: false,
  state: "open",
  ...patch,
})

const waiting = (id: string, title: string, items: Item[], patch = {}) =>
  summary({
    id,
    title,
    stage: "verify",
    verifyMode: "yours",
    action: "final",
    waitingSince: NOW - 40 * 60_000,
    gate: { ...pendingGate("final"), opened: NOW - 40 * 60_000 },
    openItems: items.length,
    needs: needsOf(items),
    session: {
      agent: "claude-code",
      phase: "verify",
      state: "waiting",
      heartbeat: NOW - 1_000,
      since: NOW - 3 * H,
      checkout: "/repo",
    },
    ...patch,
  })

type Props = Partial<React.ComponentProps<typeof Home>>

function home(tasks: ReturnType<typeof summary>[], props: Props = {}) {
  const go = mock((_r: unknown) => {})
  const api = {
    task: mock(async (id: string) =>
      detail({ id, items: [item({ id: "r1", kind: "found" })], comments: [] }),
    ),
    putComments: mock(async (..._a: unknown[]) => ({})),
    archive: mock(async (..._a: unknown[]) => ({})),
    cost: mock(async (_id: string) => ({ total: { usd: 49.7 } })),
  }
  const handlers = {
    onNeed: mock((_n: string) => {}),
    onCopy: mock((_t: string, _n: string) => {}),
    reload: mock(() => {}),
  }
  const view = rtl.render(
    <Home
      api={api as unknown as Api}
      tasks={tasks}
      project=""
      agent=""
      need=""
      go={go}
      now={NOW}
      {...handlers}
      {...props}
    />,
  )
  return { view, go, api, ...handlers }
}

test("T80 Home has one attention destination per task, with no form or duplicate shortcuts", () => {
  const task = waiting(
    "p~attention",
    "Read the complete Plan",
    [
      item({ id: "look", kind: "mockup", step: "plan" }),
      item({ id: "confirm", kind: "confirm", step: "plan" }),
    ],
    { stage: "plan", action: "review" },
  )
  task.files = task.files.map((file) => ({ ...file, exists: file.role === "plan" }))
  const { view, go, api } = home([task], { homeQuestions: [] })
  const attention = view.getByRole("region", { name: "Needs you" })
  expect(rtl.within(attention).getAllByTestId("home-task")).toHaveLength(1)
  expect(view.queryByTestId("home-item")).toBeNull()
  expect(view.queryByRole("button", { name: "Open workspace" })).toBeNull()
  expect(view.queryByRole("button", { name: "Read full Plan" })).toBeNull()
  expect(view.queryByRole("button", { name: /Agent status/ })).toBeNull()
  openRow(rtl.within(attention).getByTestId("home-task"))
  expect(go).toHaveBeenCalledWith({ view: "task", id: task.id, doc: "01-plan.md" })
  expect(api.putComments).not.toHaveBeenCalled()
})

test("Home is one column: Needs you, then Running; no Shipped or spending beside them", () => {
  const waitingTask = waiting("p~wait", "Plan ready", [], { stage: "plan", action: "review" })
  const active = summary({
    id: "p~run",
    title: "Build in progress",
    stage: "implement",
    session: {
      agent: "codex",
      phase: "implement",
      state: "busy",
      heartbeat: NOW,
      since: NOW - H,
      checkout: "/repo",
    },
  })
  const { view } = home([waitingTask, active])
  const main = view.getByTestId("home-main-column")
  const sections = [...main.querySelectorAll("section.hf-job")]
  expect(sections.map((s) => s.getAttribute("aria-labelledby"))).toEqual([
    "hf-needs-you",
    "hf-running",
  ])
  expect(rtl.within(main).getByRole("region", { name: "Needs you" })).toBeTruthy()
  expect(rtl.within(main).getByRole("region", { name: "Running" })).toBeTruthy()
  expect(view.queryByTestId("home-side-column")).toBeNull()
  expect(view.queryByRole("region", { name: "Your shipped tasks" })).toBeNull()
  expect(view.queryByTestId("home-spending")).toBeNull()
  expect(view.queryByTestId("question-batch")).toBeNull()
  expect(view.queryByText("Where every task stands")).toBeNull()
})

test("Home explains a chat answer is needed and opens the waiting task without answering it", () => {
  const now = Date.now()
  const task = summary({
    id: "p~chat-answer",
    title: "Confirm the retry policy",
    stage: "plan",
    openItems: 0,
    live: {
      signals: null,
      progress: null,
      needs: [],
      refusal: null,
      question: {
        number: 1,
        text: "Which retry policy should apply?",
        ahead: null,
        gate: null,
        front: false,
        stopped: null,
      },
    },
    session: {
      agent: "claude-code",
      phase: "plan",
      state: "waiting",
      heartbeat: now,
      since: now - 60_000,
      checkout: "/repo",
    },
  })
  const { view, go } = home([task], { now })
  const attention = rtl.within(view.getByRole("region", { name: "Needs you" }))
  const row = attention.getByTestId("home-task")
  expect(row.textContent).toContain("Claude Code asks you in the chat")
  openRow(row)
  expect(go.mock.calls[0]?.[0]).toMatchObject({ view: "task", id: task.id })
})

test("attention rows are oldest first and opening never sends an answer", () => {
  const older = waiting("p~old", "Older review", [item({ id: "found", kind: "found" })])
  const newer = waiting("p~new", "Newer review", [], { waitingSince: NOW - 1000 })
  const { view, go, api } = home([newer, older])
  const rows = view.getAllByTestId("home-task")
  expect(rows.map((row) => row.dataset.taskId)).toEqual(["p~old", "p~new"])
  const oldest = rows[0]
  if (!oldest) throw new Error("The oldest attention row is missing")
  openRow(oldest)
  expect(go).toHaveBeenCalledWith({ view: "task", id: "p~old", doc: "verify" })
  expect(api.putComments).not.toHaveBeenCalled()
})

test("a not-yet-written document opens its real task workspace without a fabricated reader", () => {
  const task = summary({ id: "p~start", stage: "plan" })
  task.files = task.files.map((file) => ({ ...file, exists: false }))
  const { view, go } = home([task])
  expect(view.queryByRole("button", { name: "Read full Plan" })).toBeNull()
  // Nobody works on it and it asks nothing: the quiet No agent group holds it, not Needs you.
  expect(view.queryByTestId("home-task")).toBeNull()
  rtl.fireEvent.click(rtl.within(view.getByTestId("no-agent-line")).getByRole("button"))
  expect(go).toHaveBeenCalledWith({ view: "task", id: task.id, doc: null })
  expect(view.queryByTestId("run-line")).toBeNull()
})

test("live agent ownership and project filters narrow the actual rows without header duplication", () => {
  const live = {
    signals: {
      agent: "codex",
      process: "alive",
      transcript: NOW,
      hook: null,
      tool: null,
      end: null,
      cli: null,
      question: null,
      agents: [],
    },
    progress: null,
    needs: [],
    refusal: null,
    question: null,
  } as const
  const tasks = [
    summary({ id: "a~one", project: "a", title: "One", live: live as never }),
    summary({ id: "b~two", project: "b", title: "Two", live: live as never }),
  ]
  const { view } = home(tasks, { project: "b", agent: "codex", need: "running" })
  expect(view.getAllByTestId("run-line").map((row) => row.dataset.taskId)).toEqual(["b~two"])
  expect(view.queryByRole("button", { name: /Agent status/ })).toBeNull()
  expect(view.queryByTestId("needs-you")).toBeNull()
})

test("quiet activity stays distinct from a stopped agent, and rows open the exact task", () => {
  const tasks = ["working", "quiet", "stopped"].map((state) =>
    summary({
      id: `p~${state}`,
      title: state,
      live: {
        signals: {
          agent: "codex",
          process: state === "stopped" ? "gone" : "alive",
          transcript: state === "quiet" ? NOW - 360000 : NOW,
          hook: null,
          tool: null,
          end: null,
          cli: null,
          question: null,
          agents: [],
        },
        progress: null,
        needs: [],
        refusal: null,
        question: null,
      },
    }),
  )
  const { view, go } = home(tasks)
  expect(view.getAllByTestId("run-line").map((row) => row.dataset.taskId)).toEqual([
    "p~working",
    "p~quiet",
  ])
  expect(view.getAllByTestId("home-task").map((row) => row.dataset.taskId)).toContain("p~stopped")
  const quietRow = view.getAllByTestId("run-line")[1]
  if (!quietRow) throw new Error("The quiet agent row is missing")
  expect(quietRow.textContent).toContain("No report for 6 min")
  expect(quietRow.textContent).toContain("Quiet")
  openRow(quietRow)
  expect(go).toHaveBeenCalledWith({ view: "task", id: "p~quiet", doc: null })
})

test("the demo adapter supplies illustrative scoped spending through the same facts contract", async () => {
  const { createDemoApi } = await import("../../src/ui/demo/api.ts")
  const demo = createDemoApi()
  const tasks = await demo.api.tasks()
  const facts = await demo.api.homeFacts({ project: "", agent: "", timezone: "UTC" })
  const spending = facts.periods.today.spending
  if (!spending) throw new Error("The demo spending fixture is missing")
  expect(spending.usd).toBeGreaterThan(0)
  expect(spending.unpriced[0]?.model).toBe("illustrative-unpriced-model")
  expect(spending.tasks.every((task) => tasks.some((t) => t.id === task.id))).toBe(true)
  const filtered = await demo.api.homeFacts({ project: "missing", agent: "", timezone: "UTC" })
  expect(filtered.periods.today.spending?.tasks).toEqual([])
})

test("Shipped and archived is its own view: shipped work opens its task and archives, with no dollars", () => {
  const now = Date.parse("2026-10-07T12:00:00Z")
  const task = summary({
    id: "p~ship",
    title: "Delivered work",
    stage: "shipped",
    created: now - H,
    closing: { shipped: "2026-10-07T11:00:00Z", slices: 1, firstPass: true, touched: [] },
  })
  // The default Home has no Shipped column; the sidebar's view menu opens this view.
  const plain = home([task], { now })
  expect(plain.view.queryByTestId("shipped")).toBeNull()
  rtl.cleanup()
  const { view, go, api } = home([task], { now, need: "shipped" })
  expect(view.getByRole("heading", { level: 1 }).textContent).toBe("Finished and archived")
  expect(view.getByText("1 finished · 0 archived · newest first")).toBeTruthy()
  const line = rtl.within(view.getByTestId("ship-line"))
  expect(view.getByTestId("ship-line").textContent).not.toMatch(/\$\d/)
  rtl.fireEvent.click(line.getByRole("button", { name: "Delivered work" }))
  expect(go).toHaveBeenCalledWith({ view: "task", id: "p~ship", doc: null })
  rtl.fireEvent.click(line.getByRole("button", { name: "Archive" }))
  expect(api.archive).toHaveBeenCalledWith("p~ship", true)
  expect(view.queryByTestId("needs-you")).toBeNull()
})

const askingTask = (answers: "app" | "terminal", open = 3) =>
  summary({
    id: `p~asks-${answers}`,
    title: "Confirm the retry policy",
    stage: "plan",
    answers,
    openItems: 0,
    batch: {
      id: "b1",
      step: "plan",
      members: [1, 2, 3, 4].map((number) => ({
        id: `q${number}`,
        number,
        text: `Question ${number}?`,
        recommended: 0,
        ...(number > open ? { answer: "Yes" } : {}),
      })),
    },
    live: {
      signals: null,
      progress: null,
      needs: [],
      refusal: null,
      question: {
        number: 1,
        text: "Question 1?",
        ahead: null,
        gate: null,
        front: false,
        stopped: null,
      },
    },
    session: {
      agent: "claude-code",
      phase: "plan",
      state: "waiting",
      heartbeat: NOW,
      since: NOW - 60_000,
      checkout: "/repo",
    },
  })

test("Home says a task that runs in the terminal is answered there, and the row only opens the task", () => {
  const task = askingTask("terminal")
  const { view, go } = home([task])
  const row = rtl.within(view.getByRole("region", { name: "Needs you" })).getByTestId("home-task")
  expect(row.querySelector(".hf-chip")?.textContent).toBe("Answer 3 questions in your own agent")
  expect(row.querySelector(".hf-note")?.textContent).toBe(
    "Claude Code asks there · the App follows along",
  )
  expect(row.textContent).not.toContain("asks you in the chat")
  // The only control is the row's own title: nothing in it answers.
  expect(row.querySelectorAll("button")).toHaveLength(1)
  openRow(row)
  expect(go.mock.calls[0]?.[0]).toMatchObject({ view: "task", id: task.id })
})

test("the terminal wording counts one question, the Plan and the change", () => {
  const one = home([askingTask("terminal", 1)]).view
  expect(one.getByTestId("home-task").textContent).toContain("Answer 1 question in your own agent")
  one.unmount()
  const plan = home([
    summary({
      id: "p~plan-terminal",
      title: "Plan it",
      stage: "plan",
      answers: "terminal",
      action: "review",
      gate: pendingGate("01-plan.md"),
      openItems: 0,
      waitingSince: NOW - 60_000,
      session: {
        agent: "claude-code",
        phase: "plan",
        state: "waiting",
        heartbeat: NOW,
        since: NOW - 60_000,
        checkout: "/repo",
      },
    }),
  ]).view
  expect(plan.getByTestId("home-task").textContent).toContain("Review the Plan in your own agent")
  plan.unmount()
  const change = home([waiting("p~final-terminal", "Ship it", [], { answers: "terminal" })]).view
  expect(change.getByTestId("home-task").textContent).toContain(
    "Review the change in your own agent",
  )
})

test("a task that runs in the App keeps its wording and its action", () => {
  const { view } = home([askingTask("app")])
  const row = view.getByTestId("home-task")
  expect(row.textContent).toContain("Claude Code asks you in the chat")
  expect(row.textContent).not.toContain("in your own agent")
  expect(row.querySelector(".hf-chip")?.textContent).toBe("Open the task")
})

// Chats on Home by what their agent's hooks report (S7): no step bar, only "Chat no steps".
function chatRow(id: string, patch: Record<string, unknown>) {
  return summary({
    id,
    type: "chat",
    stage: "chat",
    title: `Chat ${id}`,
    waitingSince: NOW - 4 * 60_000,
    session: {
      agent: "claude-code",
      phase: "chat",
      state: "busy",
      heartbeat: NOW,
      since: NOW - 10 * 60_000,
      checkout: "/repo",
    },
    live: {
      signals: {
        agent: "claude-code",
        session: "s1",
        process: "alive",
        transcript: NOW - 2_000,
        hook: { at: NOW - 5_000, event: "PostToolUse", words: "" },
        tool: null,
        end: null,
        cli: null,
        question: null,
        agents: [],
        ...patch,
      },
      progress: null,
      needs: [],
      refusal: null,
      question: null,
    } as never,
  })
}

test("a Chat that needs you is a Needs you row, one that works is Running, and an ended one is neither listed as theirs", () => {
  const needs = chatRow("needs", {
    end: { at: NOW - 5_000, kind: "permission" },
    tool: { at: NOW - 6_000, words: "Running bun test services/reports" },
  })
  const { view } = home(
    [
      needs,
      chatRow("works", {}),
      chatRow("ended", { process: "gone", end: { at: NOW - 60_000, kind: "session-end" } }),
    ],
    { now: NOW },
  )
  const attention = rtl.within(view.getByRole("region", { name: "Needs you" }))
  const row = attention.getByTestId("home-task")
  expect(row.textContent).toContain("Chat needs")
  // A Chat has no step: the row names it Chat where a task names its step.
  expect(row.textContent).toContain("CodeChatNeeds you")
  expect(row.textContent).toContain("Answer Claude Code")
  expect(row.textContent).toContain("Needs you · run bun test services/reports?")
  const running = rtl.within(view.getByRole("region", { name: "Running" }))
  const lines = running.getAllByTestId("run-line")
  expect(lines.map((line) => line.textContent)).toEqual([expect.stringContaining("Chat works")])
  expect(lines[0]?.textContent).toContain("Chat")
  expect(view.queryByText("Chat ended")).toBeNull()
})
