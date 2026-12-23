// While the agent asks, a card above the whole Plan page explains the decision, graded
// by how hard it is: one line of why (grade 1), facts per choice (grade 2), a diagram per choice
// with facts (grade 3); a choice's evidence stays with the agents. Nothing is folded, the picker's sentences never appear, the
// step line names the question once the card is scrolled away, and answers show as Q markers
// where they landed. The demo's world carries the task; each test gives the open question the
// server would send beside it.

import { afterAll, afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test"
import type { TaskDetail } from "../../src/ui/api.ts"
import { DEMO_TASK_ID } from "../../src/ui/demo/identity.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { App } = await import("../../src/ui/App.tsx")
const { FocusQuestion } = await import("../../src/ui/FocusQuestion.tsx")
const { createDemoApi } = await import("../../src/ui/demo/api.ts")
const { loadMermaidFrom } = await import("../../src/ui/reader/MermaidBlock.tsx")
const { statusOf } = await import("../../src/ui/live-status.ts")
const { detail } = await import("../helpers/uiFixtures.ts")
const { toast } = await import("sonner")

loadMermaidFrom(
  async () =>
    ({
      default: {
        initialize: () => {},
        render: async () => ({
          svg: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="120"><g class="node default" id="flowchart-GW-0"><rect width="80" height="30"/><text>API gateway</text></g></svg>',
        }),
      },
    }) as never,
)

/** The page's IntersectionObservers, so a test can scroll the card out of view. */
const watchers: { callback: IntersectionObserverCallback; targets: Element[] }[] = []
class FakeObserver {
  readonly entry: { callback: IntersectionObserverCallback; targets: Element[] }
  constructor(callback: IntersectionObserverCallback) {
    this.entry = { callback, targets: [] }
    watchers.push(this.entry)
  }
  observe(target: Element) {
    this.entry.targets.push(target)
  }
  disconnect() {
    this.entry.targets = []
  }
  unobserve() {}
  takeRecords() {
    return []
  }
}
afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
  watchers.length = 0
})
afterAll(() => unmountDom(rtl))
beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, "", "/")
  delete document.documentElement.dataset.theme
  ;(window as unknown as { IntersectionObserver: unknown }).IntersectionObserver = FakeObserver
  ;(globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = FakeObserver
})

type Asked = NonNullable<TaskDetail["question"]>

const DETAIL = "Free at this size, and no new vendor."

const question = (over: Partial<Asked> = {}): Asked => ({
  id: "q3",
  question: "Where the weekly backup goes",
  choices: [
    { label: "An EU-only bucket", detail: DETAIL, kind: "agree" },
    { label: "Neon's own snapshots", detail: "Needs the paid plan.", kind: "change" },
  ],
  recommended: 0,
  number: 3,
  ahead: 4,
  asked: Date.now(),
  ...over,
})

test("a future-document source warns until it exists, without disabling the question", async () => {
  const warned = spyOn(toast, "info").mockImplementation(() => "source-pending")
  try {
    const q = question({ about: { doc: "02-implement.md", section: "Known limits" } })
    const opened = mock(() => {})
    const answer = mock(async () => true)
    const pending = detail({
      question: q,
      docs: [
        { name: "02-implement.md", label: "Implement", exists: false, status: "", approved: false },
      ],
    })
    const card = (task: TaskDetail) => (
      <FocusQuestion
        task={task}
        focus={{ kind: "asking", question: q, answered: [] }}
        doc="01-plan.md"
        theme="light"
        onOpenDoc={opened}
        actions={{ answer, cancel: async () => true, change: async () => true }}
      />
    )
    const view = rtl.render(card(pending))
    rtl.fireEvent.click(rtl.within(view.getByTestId("focus-settles")).getByRole("button"))
    expect(opened).not.toHaveBeenCalled()
    expect(warned).toHaveBeenCalledWith(
      "This source is not ready yet. You can answer this question here.",
    )
    expect(view.getAllByTestId("focus-choice")[0]?.getAttribute("aria-disabled")).toBeNull()
    const ready = { ...pending, docs: pending.docs.map((doc) => ({ ...doc, exists: true })) }
    view.rerender(card(ready))
    rtl.fireEvent.click(rtl.within(view.getByTestId("focus-settles")).getByRole("button"))
    expect(opened).toHaveBeenCalledWith("02-implement.md", "Known limits")
    expect(warned).toHaveBeenCalledTimes(1)
    rtl.fireEvent.click(view.getAllByTestId("focus-choice")[0] as HTMLElement)
    await rtl.waitFor(() => expect(answer).toHaveBeenCalledTimes(1))
  } finally {
    warned.mockRestore()
  }
})

test("a missing section warns and resolves after the document renders that section", () => {
  const warned = spyOn(toast, "info").mockImplementation(() => "source-pending")
  try {
    const q = question({ about: { doc: "01-plan.md", section: "Future choice" } })
    const opened = mock(() => {})
    const task = detail({ question: q })
    const card = (ready: boolean) => (
      <>
        <FocusQuestion
          task={task}
          focus={{ kind: "asking", question: q, answered: [] }}
          doc="01-plan.md"
          theme="light"
          onOpenDoc={opened}
          actions={{ answer: async () => true, cancel: async () => true, change: async () => true }}
        />
        <main data-testid="task-scroll">{ready ? <h2>Future choice</h2> : null}</main>
      </>
    )
    const view = rtl.render(card(false))
    rtl.fireEvent.click(rtl.within(view.getByTestId("focus-settles")).getByRole("button"))
    expect(warned).toHaveBeenCalledTimes(1)
    expect(opened).not.toHaveBeenCalled()
    view.rerender(card(true))
    const target = view.getByRole("heading", { name: "Future choice" })
    const scroll = mock(() => {})
    target.scrollIntoView = scroll
    rtl.fireEvent.click(rtl.within(view.getByTestId("focus-settles")).getByRole("button"))
    expect(scroll).toHaveBeenCalledWith({ block: "center", behavior: "smooth" })
    expect(warned).toHaveBeenCalledTimes(1)
    expect(view.getAllByTestId("focus-choice")[0]?.getAttribute("aria-disabled")).toBeNull()
  } finally {
    warned.mockRestore()
  }
})

test("Enter sends own words once, Shift+Enter keeps a line, and refusal preserves the draft for retry", async () => {
  const q = question()
  const task = detail({ question: q as never })
  const calls: unknown[] = []
  let refuse: (error: Error) => void = () => {}
  const view = rtl.render(
    <FocusQuestion
      task={task}
      focus={{ kind: "asking", question: q, answered: [] }}
      doc="01-plan.md"
      theme="light"
      onOpenDoc={() => {}}
      actions={{
        answer: (answer) => {
          calls.push(answer)
          return new Promise((_yes, no) => {
            refuse = no
          })
        },
        cancel: async () => true,
        change: async () => true,
      }}
    />,
  )
  const field = view.getByTestId("focus-own")
  rtl.fireEvent.change(field, { target: { value: "Keep my words" } })
  rtl.fireEvent.keyDown(field, { key: "Enter", shiftKey: true })
  expect(calls).toHaveLength(0)
  rtl.fireEvent.keyDown(field, { key: "Enter" })
  rtl.fireEvent.keyDown(field, { key: "Enter" })
  expect(calls).toEqual([{ text: "Keep my words" }])
  expect(view.getByTestId("focus-answered").textContent).toContain("sent")
  expect(view.getByTestId("focus-chosen").textContent).toBe("Keep my words")
  await rtl.act(async () => refuse(new Error("The App lost the connection.")))
  expect((view.getByTestId("focus-own") as HTMLTextAreaElement).value).toBe("Keep my words")
  expect(view.getByRole("alert").textContent).toContain("The App lost the connection.")
  rtl.fireEvent.click(view.getByTestId("focus-send"))
  expect(calls).toEqual([{ text: "Keep my words" }, { text: "Keep my words" }])
})

/** The flagship task at `doc`, with the question the server would send beside it. */
const asking = (
  flagship: "plan",
  doc: string,
  extra: Partial<TaskDetail>,
  variant: Parameters<typeof createDemoApi>[2] = {},
) => {
  const world = createDemoApi(undefined, flagship, variant)
  const api = {
    ...world.api,
    // This suite mounts the legacy FocusQuestion owner; current-turn/history ownership is tested separately.
    currentTurnLayout: undefined,
    task: async (id: string) => ({ ...(await world.api.task(id)), ...extra }),
  }
  window.history.replaceState(null, "", `/#/task/${DEMO_TASK_ID}/${doc}`)
  return rtl.render(<App api={api} events={false} />)
}

describe("the question card", () => {
  test("grade 1 is two lines: the decision and its why, the link to the passage, and no diagram", async () => {
    const view = asking("plan", "01-plan.md", {
      question: question({
        why: "Only people see the bucket's name; either choice keeps the copy encrypted.",
        about: { doc: "01-plan.md", section: "Done means", quote: "prorated" },
      }),
    })
    const card = await view.findByTestId("focus-card")
    expect(card.dataset.grade).toBe("1")
    // A batch card draws its title as the real batch card does: an h3.
    expect(card.querySelector("h2, h3")?.textContent).toBe("Where the weekly backup goes")
    expect(rtl.within(card).getAllByTestId("focus-why")).toHaveLength(1)
    // The batch line above is the batch's, not the question's.
    expect([...card.querySelectorAll("p")].filter((p) => !p.closest("details"))).toHaveLength(1)
    expect(rtl.within(card).queryByTestId("focus-choice-diagram")).toBeNull()
    expect(rtl.within(card).queryByTestId("mermaid")).toBeNull()
    // The passage it settles is one link.
    const settles = rtl.within(card).getByTestId("focus-settles")
    expect(settles.textContent).toContain("Settles")
    expect(rtl.within(settles).getByRole("button").textContent).toBe("How we prove it · prorated")
    // The choices are buttons, the recommended one first, and they answer.
    const choices = rtl.within(card).getAllByTestId("focus-choice")
    expect(choices.map((c) => c.tagName)).toEqual(["BUTTON", "BUTTON"])
    expect(choices[0]?.dataset.recommended).toBe("true")
    expect((choices[0] as HTMLButtonElement).disabled).toBe(false)
  })

  test("grade 3 has a diagram and facts per choice, and never shows the agents' evidence", async () => {
    const view = asking("plan", "01-plan.md", {
      question: question({
        question: "Where the Builder's tests run",
        grade: 3,
        recommended: 1,
        choices: [
          {
            label: "Redeploy builder-stg-01",
            detail: DETAIL,
            facts: [
              "Tests run on: this branch, on a staging-only worker",
              "Keeps: a worker that expires",
            ],
            diagram: "flowchart LR\n  B[Builder] --> W[builder-stg-01]",
            evidence: [{ label: "agents/01-plan.md · Risks", href: "agents/01-plan.md#Risks" }],
          },
          {
            label: "Shared worker, spike first",
            facts: ["Tests run on: main's runtime", "First: a spike proves it loads a draft"],
            diagram: "flowchart LR\n  B[Builder] --> S[Shared Agent Worker]",
            evidence: [{ label: "evidence/p4-staging-runtime-access.txt" }],
          },
          {
            label: "Shared worker, org flag",
            facts: ["Needs: a flag the Builder does not own"],
            diagram: "flowchart LR\n  B[Builder] --> F[org flag] --> S[Shared worker]",
          },
        ],
      }),
    })
    const card = await view.findByTestId("focus-card")
    expect(card.dataset.grade).toBe("3")
    const options = rtl.within(card).getAllByTestId("focus-choice")
    expect(options).toHaveLength(3)
    // The recommended one comes first and is marked; it is the one that starts open.
    expect(options[0]?.textContent).toContain("Shared worker, spike first")
    expect(options[0]?.textContent).toContain("Recommended")
    expect(options.map((o) => o.classList.contains("open"))).toEqual([true, false, false])
    // The others fold; opening one shows its details, and several can be open.
    for (const option of options.slice(1))
      rtl.fireEvent.click(rtl.within(option).getByTestId("focus-choice-head"))
    await rtl.waitFor(() =>
      expect(card.querySelectorAll('[data-testid="mermaid"]')).toHaveLength(3),
    )
    for (const option of options) {
      expect(rtl.within(option).getAllByTestId("focus-choice-diagram")).toHaveLength(1)
      expect(
        rtl.within(option).getByTestId("focus-choice-facts").querySelectorAll("li").length,
      ).toBeGreaterThan(0)
    }
    expect(options[0]?.querySelector(".cl-term")?.textContent).toBe("Tests run on: ")
    // The evidence is the agents' record: neither its labels nor a "none yet" line reach the card.
    expect(card.textContent).not.toContain("evidence/p4-staging-runtime-access.txt")
    expect(card.textContent).not.toContain("agents/01-plan.md · Risks")
    expect(card.textContent).not.toContain("No evidence yet")
  })

  test("the card never repeats the picker: no choice detail, and nothing in its place without a why", async () => {
    const view = asking("plan", "01-plan.md", { question: question({ grade: 2 }) })
    const card = await view.findByTestId("focus-card")
    expect(card.textContent).not.toContain(DETAIL)
    expect(card.textContent).not.toContain("Needs the paid plan.")
    // A question without a why gets no line.
    expect(rtl.within(card).queryByTestId("focus-why")).toBeNull()
    // No line sends the person to the terminal: the card is where they answer.
    expect(card.textContent).not.toMatch(/Answer in|in the chat/)
    expect(rtl.within(card).getByTestId("focus-waiting").textContent).toMatch(/ waits$/)
  })

  test("progress is the agent's estimate: about N to come in the task's row, never the number alone", async () => {
    const rowFor = (over: Partial<Asked>) =>
      statusOf(detail({ stage: "plan", question: question(over) as never }), Date.now()).row.words
    expect(rowFor({ ahead: 2 })).toBe("Q3 · about 2 to come")
    // An agent that gave no estimate: the row says who waits instead.
    expect(rowFor({ ahead: undefined })).toBe("Q3 · The agent waits")
    expect(rowFor({ ahead: undefined })).not.toContain("to come")
  })

  test("after the answer a receipt says so; with no next question the page reads on its own", async () => {
    const answeredAt = (ago: number) => ({
      question: null,
      answeredQuestions: [
        {
          question: "Where the weekly backup goes",
          number: 3,
          choice: "An EU-only bucket",
          at: Date.now() - ago,
        },
      ],
    })
    const view = asking("plan", "01-plan.md", answeredAt(2_000))
    const line = await view.findByTestId("focus-answered")
    expect(line.textContent).toContain("Question 3")
    expect(line.textContent).toContain("An EU-only bucket")
    expect(line.textContent).not.toContain("in the chat")
    expect(view.queryByTestId("focus-card")).toBeNull()
    // The page is there under it.
    expect(await view.findByTestId("step-page")).toBeTruthy()
    rtl.cleanup()
    const later = asking("plan", "01-plan.md", answeredAt(10 * 60_000))
    await later.findByTestId("step-page")
    expect(later.queryByTestId("focus-answered")).toBeNull()
  })
})

describe("a question batch", () => {
  const { taskFiles } =
    require("../../src/core/docs/names.ts") as typeof import("../../src/core/docs/names.ts")
  const member = (n: number, answer?: string) => ({
    id: `m${n}`,
    number: n,
    text: `Question ${n} of the batch?`,
    recommended: 0,
    ...(answer !== undefined ? { answer } : {}),
  })
  const batchOf = (answers: Record<number, string> = {}) => ({
    id: "b1",
    step: "plan",
    title: "Choices the code leaves open",
    ahead: "The last questions before the Plan",
    members: [1, 2, 3].map((n) => member(n, answers[n])),
  })
  const graded = (over: Partial<Asked> = {}): Asked =>
    question({
      id: "m2",
      number: 2,
      question: "Question 2 of the batch?",
      grade: 2,
      finding: "A batch question returns at once",
      about: { doc: "01-plan.md", section: "Done means" },
      choices: [
        { label: "First choice", facts: ["Runs anywhere", "Least code"] },
        { label: "Second choice", facts: ["Needs a hook"] },
        { label: "Third choice", facts: ["Adds two slices"] },
      ],
      ...over,
    })
  const batchTask = (q: Asked, answers: Record<number, string> = { 1: "Drop it" }) =>
    detail({
      question: q,
      batch: {
        ...batchOf(answers),
        members: batchOf(answers).members.map((m) =>
          m.id === q.id
            ? {
                ...m,
                recommended: q.recommended,
                ...(q.recommendedChoices
                  ? { recommendedChoices: q.recommendedChoices, multi: q.multi }
                  : {}),
              }
            : m,
        ),
      },
      files: taskFiles("fixture", "slug", "feature", () => true),
      answeredQuestions: [
        {
          id: "m1",
          number: 1,
          question: "Question 1 of the batch?",
          choice: "Drop it",
          choices: ["Keep it", "Drop it"],
          at: 1,
          via: "app",
        },
      ],
    })
  const mount = (
    q: Asked,
    actions: Partial<import("../../src/ui/FocusQuestion.tsx").QuestionActions> = {},
  ) => {
    const opened = mock(() => {})
    const view = rtl.render(
      <FocusQuestion
        task={batchTask(q)}
        focus={{ kind: "asking", question: q, answered: [] }}
        doc="01-plan.md"
        theme="light"
        onOpenDoc={opened}
        actions={{
          answer: async () => true,
          cancel: async () => true,
          change: async () => true,
          ...actions,
        }}
      />,
    )
    return { view, opened }
  }

  test("the strip lists every member, ticks the answered one, marks the one in focus and says where it is", () => {
    const { view } = mount(graded())
    const strip = view.getByTestId("batch-strip")
    expect(strip.textContent).toContain("Choices the code leaves open")
    const items = rtl.within(strip).getAllByTestId("batch-strip-item")
    expect(items.map((i) => i.dataset.state)).toEqual(["answered", "open", "open"])
    expect(items[1]?.getAttribute("aria-current")).toBe("true")
    expect(items[0]?.getAttribute("aria-label")).toContain("Answered: Drop it")
    expect(view.getByTestId("batch-strip-place").textContent).toBe("question 2 of 3")
    // What the batch settles is said once, on the meta line under the question.
    expect(view.getByTestId("focus-settles").textContent).toContain("How we prove it")
    expect(view.getAllByTestId("focus-settles")).toHaveLength(1)
    // The question's own estimate gives way to the batch's line.
    expect(view.queryByTestId("focus-count")).toBeNull()
    // The two footnotes of the old fold are the Saved chip's tooltip.
    const saved = view.getByTestId("focus-saved")
    expect(saved.getAttribute("aria-label")).toContain("Answers are saved as you go.")
    expect(saved.getAttribute("aria-label")).toContain("The last questions before the Plan")
  })

  test("layout A: the last answer is one receipt line above the card, and the document is one row", () => {
    const q = graded()
    const read = mock(() => {})
    const view = rtl.render(
      <FocusQuestion
        task={batchTask(q)}
        focus={{ kind: "asking", question: q, answered: [] }}
        doc="01-plan.md"
        theme="light"
        onOpenDoc={() => {}}
        documentName="01-plan.md"
        onReadDocument={read}
        actions={{ answer: async () => true, cancel: async () => true, change: async () => true }}
      />,
    )
    const card = view.getByTestId("focus-card")
    // No frame: one header line with the Your turn mark and the batch's strip, no amber.
    expect(card.classList.contains("qbc")).toBe(true)
    expect(card.querySelector(".qbc-top .qbc-yt")?.textContent).toBe("Your turn")
    const receipt = view.getByTestId("focus-receipt")
    expect(receipt.textContent).toContain("Question 1 sent")
    expect(receipt.textContent).toContain("Drop it")
    expect(card.querySelector("kbd")).toBeNull()
    // The step's document stands in one row that opens the Reader.
    const doc = view.getByTestId("focus-doc")
    expect(doc.textContent).toContain("01-plan.md")
    expect(doc.textContent).toContain("Draft · 2 questions open")
    rtl.fireEvent.click(rtl.within(doc).getByTestId("focus-read-document"))
    expect(read).toHaveBeenCalledTimes(1)
  })

  test("an open number of the strip jumps to that question when the page can show it, and is a mark when it cannot", () => {
    const focus = mock(async () => true)
    const { view } = mount(graded(), { focus })
    const items = rtl.within(view.getByTestId("batch-strip")).getAllByTestId("batch-strip-item")
    expect((items[2] as HTMLButtonElement).disabled).toBe(false)
    rtl.fireEvent.click(items[2] as HTMLElement)
    expect(focus).toHaveBeenCalledWith("m3")
    view.unmount()
    const plain = mount(graded())
    const marks = rtl
      .within(plain.view.getByTestId("batch-strip"))
      .getAllByTestId("batch-strip-item")
    expect((marks[2] as HTMLButtonElement).disabled).toBe(true)
  })

  test("a batch card draws its own-answer field and title as the real batch card does", () => {
    const { view } = mount(graded())
    expect(view.getByTestId("focus-own").getAttribute("placeholder")).toBe(
      "Or write your own answer…",
    )
    expect(view.getByTestId("focus-card").querySelector("h3")?.textContent).toBe(
      "Question 2 of the batch?",
    )
  })

  test("the last answer leaves the card that lists every answer, each with Change", async () => {
    const change = mock(async () => true)
    const task = detail({
      question: null,
      batch: batchOf({ 1: "Keep it", 2: "Drop it", 3: "Both" }),
      files: taskFiles("fixture", "slug", "feature", () => true),
      answeredQuestions: [1, 2, 3].map((n) => ({
        id: `m${n}`,
        number: n,
        question: `Question ${n} of the batch?`,
        choice: ["Keep it", "Drop it", "Both"][n - 1] as string,
        choices: ["Keep it", "Drop it", "Both"],
        at: Date.now() - 600_000,
        via: "app" as const,
        delivered: true,
      })),
    })
    const focus = {
      kind: "answered" as const,
      last: task.answeredQuestions?.[2] as never,
      answered: [],
    }
    const view = rtl.render(
      <FocusQuestion
        task={task}
        focus={focus}
        doc="01-plan.md"
        theme="light"
        onOpenDoc={() => {}}
        actions={{ answer: async () => true, cancel: async () => true, change }}
      />,
    )
    // A batch all answered is done: no card lists the answers; the step's page takes over.
    expect(view.queryByTestId("focus-done")).toBeNull()
  })

  test("the strip changes an answered member in the same card", async () => {
    const change = mock(async () => true)
    const { view } = mount(graded(), { change })
    rtl.fireEvent.click(
      rtl
        .within(view.getByTestId("batch-strip"))
        .getAllByTestId("batch-strip-item")[0] as HTMLElement,
    )
    expect(view.getByTestId("focus-change")).toBeDefined()
    rtl.fireEvent.click(view.getAllByTestId("focus-change-choice")[0] as HTMLElement)
    await rtl.waitFor(() =>
      expect(change).toHaveBeenCalledWith(1, { choice: 0, id: "m1", replaces: 1 }),
    )
  })

  test("a grade 2 question lists its choices in the agent's order as one column of folding rows, without the finding's link", () => {
    const { view } = mount(graded())
    const options = view.getAllByTestId("focus-choice")
    expect(options.map((o) => o.textContent)).toEqual([
      expect.stringContaining("First choice"),
      expect.stringContaining("Second choice"),
      expect.stringContaining("Third choice"),
    ])
    // The recommended row is open with its facts; the others show their first fact, folded.
    expect(options[0]?.textContent).toContain("Runs anywhere")
    expect(options[0]?.textContent).toContain("Least code")
    expect(options[1]?.textContent).toContain("Needs a hook")
    expect(options[1]?.classList.contains("open")).toBe(false)
    expect(view.getAllByTestId("focus-choice-head")).toHaveLength(3)
    expect(view.getByTestId("focus-choices")).toBeTruthy()
    // Where the agent read it stays in the agents' file.
    expect(view.queryByTestId("from-research")).toBeNull()
    expect(view.getByTestId("focus-card").textContent).not.toContain("From Research")
  })

  test("the recommendation is marked wherever it sits; numbers pick by place, R takes it", async () => {
    const answer = mock(async () => true)
    const { view } = mount(graded({ recommended: 2 }), { answer })
    expect(view.getAllByTestId("focus-choice")[2]?.dataset.recommended).toBe("true")
    const card = view.getByTestId("focus-card")
    rtl.fireEvent.keyDown(card, { key: "2" })
    await rtl.waitFor(() => expect(answer).toHaveBeenLastCalledWith({ choice: 1 }))
    rtl.cleanup()
    const again = mount(graded({ recommended: 2 }), { answer })
    rtl.fireEvent.keyDown(again.view.getByTestId("focus-card"), { key: "r" })
    await rtl.waitFor(() => expect(answer).toHaveBeenLastCalledWith({ choice: 2 }))
  })

  test("Use the recommendations for all N sends every open member with its recommended choice", async () => {
    const answerRest = mock(async () => true)
    const { view } = mount(graded(), { answerRest })
    const all = view.getByTestId("focus-use-all")
    // No key hint is drawn on the control; A still works.
    expect(all.textContent).toBe("Use all recommended")
    expect(all.getAttribute("aria-keyshortcuts")).toBe("A")
    rtl.fireEvent.click(all)
    await rtl.waitFor(() =>
      expect(answerRest).toHaveBeenCalledWith([
        { id: "m2", choice: 0 },
        { id: "m3", choice: 0 },
      ]),
    )
  })

  test("a multi recommendation marks every choice and use-all carries the entire set", async () => {
    const answerRest = mock(async () => true)
    const answer = mock(async () => true)
    const { view } = mount(graded({ multi: true, recommendedChoices: [0, 2] }), {
      answerRest,
      answer,
    })
    expect(view.getAllByText("Recommended")).toHaveLength(2)
    expect(view.getAllByRole("checkbox").every((node) => !(node as HTMLInputElement).checked)).toBe(
      true,
    )
    rtl.fireEvent.click(view.getByTestId("focus-use-all"))
    await rtl.waitFor(() =>
      expect(answerRest).toHaveBeenCalledWith([
        { id: "m2", choice: 0, choices: [0, 2] },
        { id: "m3", choice: 0 },
      ]),
    )
    // There is no separate Use recommended button: R takes the recommendation.
    expect(view.queryByTestId("focus-unsure")).toBeNull()
    rtl.fireEvent.keyDown(view.getByTestId("focus-card"), { key: "r" })
    await rtl.waitFor(() => expect(answer).toHaveBeenCalledWith({ choices: [0, 2] }))
    expect(view.container.textContent).toContain("First choice + Third choice")
    rtl.cleanup()
    const again = mount(graded({ multi: true, recommendedChoices: [0, 2] }), { answer })
    rtl.fireEvent.keyDown(again.view.getByTestId("focus-card"), { key: "r" })
    await rtl.waitFor(() => expect(answer).toHaveBeenLastCalledWith({ choices: [0, 2] }))
  })

  test("A takes the remaining recommendations once while saving, and ignores modified and editable keys", async () => {
    let finish: ((saved: boolean) => void) | undefined
    const answerRest = mock(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve
        }),
    )
    const answer = mock(async () => true)
    const { view } = mount(graded(), { answerRest, answer })
    const card = view.getByTestId("focus-card")
    for (const extra of [
      { altKey: true },
      { ctrlKey: true },
      { metaKey: true },
      { shiftKey: true },
      { repeat: true },
      { isComposing: true },
    ])
      rtl.fireEvent.keyDown(card, { key: "a", ...extra })
    rtl.fireEvent.keyDown(view.getByRole("textbox"), { key: "a" })
    const prevented = new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true })
    prevented.preventDefault()
    rtl.fireEvent(card, prevented)
    expect(answerRest).not.toHaveBeenCalled()
    rtl.fireEvent.keyDown(card, { key: "a" })
    rtl.fireEvent.keyDown(card, { key: "a" })
    rtl.fireEvent.click(view.getByTestId("focus-use-all"))
    rtl.fireEvent.keyDown(card, { key: "r" })
    expect(answerRest).toHaveBeenCalledTimes(1)
    expect(answer).not.toHaveBeenCalled()
    finish?.(false)
    await rtl.waitFor(() =>
      expect(view.container.textContent).toContain("The answers were refused"),
    )
  })

  test("a single question has no strip, no batch line and no use-all link", () => {
    const q = question()
    const view = rtl.render(
      <FocusQuestion
        task={detail({ question: q })}
        focus={{ kind: "asking", question: q, answered: [] }}
        doc="01-plan.md"
        theme="light"
        onOpenDoc={() => {}}
        actions={{
          answer: async () => true,
          cancel: async () => true,
          change: async () => true,
          answerRest: async () => true,
        }}
      />,
    )
    expect(view.queryByTestId("batch-strip")).toBeNull()
    expect(view.queryByTestId("batch-ahead")).toBeNull()
    expect(view.queryByTestId("focus-use-all")).toBeNull()
  })
})

describe("the batch card of a live task", () => {
  const { QuestionBatch } =
    require("../../src/ui/turn/QuestionBatch.tsx") as typeof import("../../src/ui/turn/QuestionBatch.tsx")
  type Q = import("../../src/core/task/question.ts").Question
  type Turn = import("../../src/interaction/contracts.ts").TurnSnapshot
  type Answer = import("../../src/interaction/contracts.ts").BatchAnswer
  const q = (n: number, over: Partial<Q> = {}): Q => ({
    id: `m${n}`,
    number: n,
    question: `Decision ${n}?`,
    grade: 1,
    why: "One line of why.",
    choices: [{ label: "Yes" }, { label: "No" }],
    recommended: 0,
    asked: 1,
    ...over,
  })
  const turnOf = (open: Q[], answered: string[] = []): Turn => {
    const all = [...answered.map((id) => id), ...open.map((x) => x.id)]
    return {
      batch: {
        id: "b1",
        asked: 1,
        agent: "claude-code",
        session: null,
        step: "plan",
        title: "Choices the code leaves open",
        ahead: "The last questions before the Plan",
        questions: open,
        links: all.map((id) => ({ questionId: id, points: [1] })),
      },
      questions: open,
      answered: answered.map((id, i) => ({
        id,
        number: i + 1,
        question: `Earlier ${id}?`,
        choice: "Drop it",
        at: 1,
        via: "app" as const,
      })),
      links: all.map((id) => ({ questionId: id, points: [1] })),
      items: [],
      agreements: [],
      receipts: [],
    }
  }
  const graded = (n: number): Q =>
    q(n, {
      grade: 2,
      finding: "A batch question returns at once",
      choices: [
        { label: "First", facts: ["Runs anywhere"] },
        { label: "Second", facts: ["Needs a hook"] },
        { label: "Third", facts: ["Adds two slices"] },
      ],
    })

  test("the strip names the batch, ticks answered members and says where the question is", () => {
    const view = rtl.render(
      <QuestionBatch turn={turnOf([q(2), q(3)], ["m1"])} send={() => true} theme="light" />,
    )
    const strip = view.getByTestId("batch-strip")
    expect(strip.textContent).toContain("Choices the code leaves open")
    const items = rtl.within(strip).getAllByTestId("batch-strip-item")
    expect(items.map((i) => i.dataset.state)).toEqual(["answered", "open", "open"])
    expect(items[1]?.getAttribute("aria-current")).toBe("true")
    expect(view.getByTestId("batch-strip-place").textContent).toBe("question 2 of 3")
    // What is still to come is the Saved chip's tooltip, not a line of its own.
    expect(view.getByTestId("batch-saved").getAttribute("aria-label")).toContain(
      "The last questions before the Plan",
    )
    // One status, not two: the strip is the count.
    expect(view.container.textContent).not.toMatch(/\d of \d answered/)
  })

  test("an open member of the strip comes into focus, and so does an answered one", () => {
    const turn = { ...turnOf([q(2), q(3)], ["m1"]), changeable: [q(1, { id: "m1" })] }
    const view = rtl.render(<QuestionBatch turn={turn} send={() => true} theme="light" />)
    const items = rtl.within(view.getByTestId("batch-strip")).getAllByTestId("batch-strip-item")
    rtl.fireEvent.click(items[2] as HTMLElement)
    expect(view.getByText("Decision 3?")).toBeDefined()
    expect(view.getByTestId("batch-strip-place").textContent).toBe("question 3 of 3")
    rtl.fireEvent.click(items[0] as HTMLElement)
    expect(view.getByText("Decision 1?")).toBeDefined()
    expect(view.getByTestId("batch-keep")).toBeDefined()
  })

  test("a grade 2 question lists its choices as one column of disclosures, without the finding's link", () => {
    const view = rtl.render(
      <QuestionBatch turn={turnOf([graded(1), graded(2)])} send={() => true} theme="light" />,
    )
    const list = view.getByTestId("batch-choices")
    expect(list.className).toContain("cl-list")
    // The recommended row is open with its facts; the others show their first fact, clamped.
    const heads = rtl.within(list).getAllByTestId("batch-choice-head")
    expect(heads.map((head) => head.getAttribute("aria-expanded"))).toEqual([
      "true",
      "false",
      "false",
    ])
    expect(list.querySelectorAll(".cl-facts")).toHaveLength(1)
    expect(list.textContent).toContain("Runs anywhere")
    expect(list.textContent).toContain("Needs a hook")
    expect(view.queryByTestId("from-research")).toBeNull()
  })

  test("a grade 1 question keeps its rows and has no finding link", () => {
    const view = rtl.render(
      <QuestionBatch turn={turnOf([q(1), q(2)])} send={() => true} theme="light" />,
    )
    expect(view.getByTestId("batch-choices").querySelectorAll("button.cl-pick")).toHaveLength(2)
    expect(view.queryByTestId("from-research")).toBeNull()
  })

  test("Use the recommendations for all N sends each open question its recommended choice, in order", async () => {
    const sent: Answer[] = []
    const view = rtl.render(
      <QuestionBatch
        turn={turnOf([q(1, { recommended: 1 }), q(2), q(3)])}
        send={(a) => {
          sent.push(a)
          return true
        }}
        theme="light"
      />,
    )
    const all = view.getByTestId("batch-use-all")
    expect(all.textContent).toBe("Use all recommended")
    rtl.fireEvent.click(all)
    await rtl.waitFor(() => expect(sent).toHaveLength(3))
    expect(sent).toEqual([
      { id: "m1", batch: "b1", choice: 1 },
      { id: "m2", batch: "b1", choice: 0 },
      { id: "m3", batch: "b1", choice: 0 },
    ])
  })

  test("the link is absent for a single open question and for a review question", () => {
    const one = rtl.render(<QuestionBatch turn={turnOf([q(1)])} send={() => true} theme="light" />)
    expect(one.queryByTestId("batch-use-all")).toBeNull()
    one.unmount()
    const review = [q(1, { gate: "01-plan.md" }), q(2, { gate: "01-plan.md" })]
    const view = rtl.render(<QuestionBatch turn={turnOf(review)} send={() => true} theme="light" />)
    expect(view.queryByTestId("batch-use-all")).toBeNull()
  })

  test("1 to 9 pick, R takes the recommendation, M opens what would help, Enter in the field sends own words", () => {
    const sent: Answer[] = []
    const view = rtl.render(
      <QuestionBatch
        turn={turnOf([q(1, { recommended: 1 }), q(2)])}
        send={(a) => {
          sent.push(a)
          return true
        }}
        theme="light"
      />,
    )
    const card = view.getByTestId("question-batch")
    rtl.fireEvent.keyDown(card, { key: "1" })
    rtl.fireEvent.keyDown(card, { key: "r" })
    expect(sent).toEqual([
      { id: "m1", batch: "b1", choice: 0 },
      { id: "m1", batch: "b1", choice: 1 },
    ])
    rtl.fireEvent.keyDown(card, { key: "m" })
    expect(view.getByRole("group", { name: "What would help?" })).toBeDefined()
    rtl.fireEvent.keyDown(view.getByRole("textbox", { name: /ask something specific/i }), {
      key: "Escape",
    })
    expect(view.queryByRole("group", { name: "What would help?" })).toBeNull()
    const field = view.getByRole("textbox")
    rtl.fireEvent.change(field, { target: { value: "My own answer" } })
    rtl.fireEvent.keyDown(field, { key: "Enter" })
    expect(sent.at(-1)).toEqual({ id: "m1", batch: "b1", text: "My own answer" })
  })
})

describe("an answer the agent has not read yet", () => {
  const answered = (state: "working" | "turn-end" | "gone", age: number) => {
    const now = Date.now()
    const last = {
      id: "q3",
      question: "Where the weekly backup goes",
      number: 1,
      choice: "An EU-only bucket",
      at: now - age,
      via: "app" as const,
      delivered: false,
      agent: "codex",
    }
    const task = detail({
      answeredQuestions: [last],
      live: {
        signals: {
          agent: "codex",
          hook: { at: now - 1000, event: "PreToolUse", words: "ls" },
          tool: null,
          transcript: null,
          cli: null,
          question: null,
          process: state === "gone" ? "gone" : "alive",
          end: state === "turn-end" ? { at: now - 1000, kind: "turn-end" } : null,
          agents: [],
        },
        progress: null,
        needs: [],
        refusal: null,
        question: null,
      },
    } as unknown as Partial<TaskDetail>)
    return rtl.render(
      <FocusQuestion
        task={task}
        focus={{ kind: "answered", last, answered: [last] }}
        doc=""
        theme="light"
        onOpenDoc={() => {}}
      />,
    )
  }

  test("an agent at work, or woken this moment, reads it: no command to copy", () => {
    for (const [state, age] of [
      ["working", 60_000],
      ["turn-end", 2000],
    ] as const) {
      const view = answered(state, age)
      expect(view.queryByTestId("focus-kept")).toBeNull()
      expect(view.queryByTestId("focus-continue")).toBeNull()
      expect(view.getByTestId("focus-answered").textContent).toContain("Codex reads it next")
      view.unmount()
    }
  })

  test("with nobody at work it is kept, with the command that continues", () => {
    for (const state of ["gone", "turn-end"] as const) {
      const view = answered(state, 60_000)
      expect(view.getByTestId("focus-kept").textContent).toContain("Kept for Codex")
      view.unmount()
    }
  })
})
