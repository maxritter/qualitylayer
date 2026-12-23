// Going back to an answered question shows the answer as it was given, ready to change. Leaving it or
// sending it unchanged sends nothing; words not sent yet stay with their question.

import { afterAll, afterEach, expect, spyOn, test } from "bun:test"
import type { AnsweredQuestion, Question } from "../../src/core/task/question.ts"
import type { BatchAnswer, TurnSnapshot } from "../../src/interaction/contracts.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { QuestionBatch } = await import("../../src/ui/turn/QuestionBatch.tsx")
const { ChangeCard } = await import("../../src/ui/FocusQuestion.tsx")
const { clearQuestionDrafts } = await import("../../src/ui/turn/drafts.ts")
const { acknowledgeTurn } = await import("../../src/ui/turn/acknowledge.ts")
const { publishServerTurn, resetTurnProjection, turnFor } = await import(
  "../../src/ui/turn/projection.ts"
)
afterEach(() => {
  rtl.cleanup()
  clearQuestionDrafts()
  resetTurnProjection()
})
afterAll(() => unmountDom(rtl))

const LABELS = ["Bill page", "Own page", "Both"]
const ask = (n: number, more: Partial<Question> = {}): Question => ({
  id: `q${n}`,
  number: n,
  question: `Question ${n}?`,
  choices: LABELS.map((label) => ({ label })),
  recommended: 1,
  asked: 1,
  ...more,
})
const said = (n: number, more: Partial<AnsweredQuestion>): AnsweredQuestion => ({
  id: `q${n}`,
  number: n,
  question: `Question ${n}?`,
  choice: LABELS[0] as string,
  choices: LABELS,
  at: 100 + n,
  via: "app",
  ...more,
})

/** Question 1 took one choice, 2 several, 3 own words, 4 Not sure; 5 and 6 still wait. */
function turn(more: Partial<TurnSnapshot> = {}): TurnSnapshot {
  const links = [1, 2, 3, 4, 5, 6].map((n) => ({ questionId: `q${n}`, points: [1] }))
  const questions = [ask(5), ask(6)]
  return {
    batch: { id: "b1", asked: 1, agent: "claude-code", session: null, questions, links },
    questions,
    answered: [
      said(1, {}),
      said(2, {
        multi: true,
        choice: "Bill page + Both",
        picked: [0, 2],
        pickedLabels: ["Bill page", "Both"],
      }),
      said(3, { choice: "Only for groups", words: true }),
      said(4, { choice: "Own page", kind: "unsure" }),
    ],
    changeable: [ask(1), ask(2, { multi: true }), ask(3), ask(4)],
    links,
    items: [],
    agreements: [],
    receipts: [],
    ...more,
  }
}

function card(shown = turn()) {
  const sent: BatchAnswer[] = []
  const files: File[][] = []
  const view = rtl.render(
    <QuestionBatch
      turn={shown}
      theme="light"
      send={(answer, with_) => {
        sent.push(answer)
        files.push(with_ ?? [])
        return true
      }}
    />,
  )
  const strip = (n: number) =>
    rtl.fireEvent.click(view.getAllByTestId("batch-strip-item")[n - 1] as HTMLElement)
  const title = () => view.getByRole("heading", { level: 3 }).textContent
  const words = () => view.getByLabelText("Your own answer") as HTMLTextAreaElement
  const marked = () =>
    view.getAllByTestId("batch-choice").findIndex((row) => row.querySelector(".cl-chosen") !== null)
  const ticked = () =>
    (view.getAllByRole("checkbox") as HTMLInputElement[]).flatMap((b, i) => (b.checked ? [i] : []))
  return { view, sent, files, strip, title, words, marked, ticked }
}

test("going back shows a choice, several choices, own words and Not sure as they were given", () => {
  const c = card()
  c.strip(1)
  expect([c.title(), c.marked()]).toEqual(["Question 1?", 0])
  c.strip(2)
  expect([c.title(), c.ticked()]).toEqual(["Question 2?", [0, 2]])
  c.strip(3)
  expect([c.title(), c.words().value]).toEqual(["Question 3?", "Only for groups"])
  c.strip(4)
  expect([c.title(), c.marked()]).toEqual(["Question 4?", 1])
  expect(c.sent).toEqual([])
})

test("the arrows step through answered questions too", () => {
  const c = card()
  const section = c.view.getByTestId("question-batch")
  rtl.fireEvent.keyDown(section, { key: "ArrowUp" })
  expect(c.title()).toBe("Question 4?")
  rtl.fireEvent.keyDown(section, { key: "ArrowUp" })
  expect(c.words().value).toBe("Only for groups")
  // Enter keeps the answer that is there; it never takes the recommendation instead.
  rtl.fireEvent.keyDown(section, { key: "Enter" })
  expect([c.title(), c.sent]).toEqual(["Question 5?", []])
})

test("the same answer again, or Keep my answer, sends nothing and goes on", () => {
  const c = card()
  c.strip(1)
  rtl.fireEvent.click(c.view.getAllByTestId("batch-choice")[0] as HTMLElement)
  expect(c.title()).toBe("Question 5?")
  c.strip(2)
  rtl.fireEvent.click(c.view.getByTestId("batch-multi-send"))
  expect(c.title()).toBe("Question 5?")
  c.strip(3)
  rtl.fireEvent.click(c.view.getByRole("button", { name: "Send" }))
  expect(c.title()).toBe("Question 5?")
  c.strip(3)
  rtl.fireEvent.change(c.words(), { target: { value: "Something else" } })
  rtl.fireEvent.click(c.view.getByTestId("batch-keep"))
  c.strip(3)
  expect(c.words().value).toBe("Only for groups")
  expect(c.sent).toEqual([])
})

test("another answer names the one it takes the place of; a sure choice replaces Not sure", () => {
  const c = card()
  c.strip(1)
  rtl.fireEvent.click(c.view.getAllByTestId("batch-choice")[2] as HTMLElement)
  c.strip(2)
  rtl.fireEvent.click(c.view.getAllByRole("checkbox")[1] as HTMLElement)
  rtl.fireEvent.click(c.view.getByTestId("batch-multi-send"))
  c.strip(4)
  rtl.fireEvent.click(c.view.getAllByTestId("batch-choice")[1] as HTMLElement)
  expect(c.sent).toEqual([
    { id: "q1", batch: "b1", choice: 2, replaces: 101 },
    { id: "q2", batch: "b1", choices: [0, 1, 2], replaces: 102 },
    { id: "q4", batch: "b1", choice: 1, replaces: 104 },
  ])
  expect(c.title()).toBe("Question 5?")
})

test("Tell me more on an answered question names its answer and stays on the question", () => {
  const c = card()
  c.strip(3)
  rtl.fireEvent.click(c.view.getByRole("button", { name: "Tell me more" }))
  rtl.fireEvent.keyDown(c.view.getByTestId("question-batch"), { key: "1" })
  expect(c.sent).toHaveLength(1)
  expect(c.sent[0]).toMatchObject({ id: "q3", replaces: 103 })
  expect("more" in (c.sent[0] as BatchAnswer)).toBe(true)
})

test("an answer taken back (Undo, Tell me more) is still there on the question that waits again", () => {
  const c = card(
    turn({
      questions: [ask(3), ask(5)],
      answered: [],
      changeable: [],
      withdrawn: [said(3, { choice: "Only for groups", words: true, reopened: true })],
    }),
  )
  expect(c.words().value).toBe("Only for groups")
  // It waits, so the same words are an answer again.
  rtl.fireEvent.click(c.view.getByRole("button", { name: "Send" }))
  expect(c.sent).toEqual([{ id: "q3", batch: "b1", text: "Only for groups" }])
})

test("unsent words and ticks survive switching between open and answered questions", () => {
  const c = card(turn({ questions: [ask(5), ask(6, { multi: true })] }))
  rtl.fireEvent.change(c.words(), { target: { value: "half a thought" } })
  c.strip(6)
  rtl.fireEvent.click(c.view.getAllByRole("checkbox")[1] as HTMLElement)
  c.strip(3)
  rtl.fireEvent.change(c.words(), { target: { value: "Only for big groups" } })
  c.strip(5)
  expect(c.words().value).toBe("half a thought")
  c.strip(6)
  expect(c.ticked()).toEqual([1])
  c.strip(3)
  expect(c.words().value).toBe("Only for big groups")
  expect(c.sent).toEqual([])
})

test("the files of an answer come back with it and go along with a change", async () => {
  const fetched = spyOn(globalThis, "fetch").mockImplementation(
    (async () => new Response("PNG")) as unknown as typeof fetch,
  )
  try {
    const file = { name: "bill.png", type: "image/png" as const, size: 3, path: "/x/bill.png" }
    const base = turn()
    const c = card({
      ...base,
      answered: base.answered.map((a) => (a.id === "q1" ? { ...a, files: [file] } : a)),
    })
    c.strip(1)
    await rtl.waitFor(() =>
      expect(c.view.getByRole("button", { name: "Remove bill.png" })).toBeDefined(),
    )
    rtl.fireEvent.click(c.view.getAllByTestId("batch-choice")[0] as HTMLElement)
    expect(c.sent).toEqual([])
    c.strip(1)
    await rtl.waitFor(() =>
      expect(c.view.getByRole("button", { name: "Remove bill.png" })).toBeDefined(),
    )
    rtl.fireEvent.click(c.view.getAllByTestId("batch-choice")[1] as HTMLElement)
    expect(c.sent).toEqual([{ id: "q1", batch: "b1", choice: 1, replaces: 101 }])
    expect(c.files[0]?.map((f) => f.name)).toEqual(["bill.png"])
  } finally {
    fetched.mockRestore()
  }
})

test("Change on a receipt starts from own words; unchanged it sends nothing", async () => {
  const sent: unknown[] = []
  let done = 0
  const mount = () =>
    rtl.render(
      <ChangeCard
        taskId="t1"
        last={said(3, { choice: "Only for groups", words: true })}
        who="Claude Code"
        actions={{
          answer: async () => true,
          cancel: async () => true,
          change: async (number, answer) => {
            sent.push({ number, ...answer })
            return true
          },
        }}
        onDone={() => {
          done += 1
        }}
      />,
    )
  const first = mount()
  const field = () => first.getByLabelText("Your own answer") as HTMLTextAreaElement
  const send = () => first.getByTestId("focus-change-send") as HTMLButtonElement
  expect([field().value, send().disabled]).toEqual(["Only for groups", true])
  rtl.fireEvent.click(first.getByTestId("focus-change-keep"))
  expect([done, sent]).toEqual([1, []])
  rtl.fireEvent.change(field(), { target: { value: "Only for big groups" } })
  rtl.fireEvent.click(send())
  await rtl.waitFor(() => expect(done).toBe(2))
  expect(sent).toEqual([{ id: "q3", number: 3, replaces: 103, text: "Only for big groups" }])
})

test("a saved answer can be gone back to at once, before the next read of the task", () => {
  publishServerTurn("t1", turn())
  acknowledgeTurn("t1", { answer: said(5, { choice: "Both" }) })
  expect(turnFor("t1")?.changeable?.map((q) => q.id)).toEqual(["q1", "q2", "q3", "q4", "q5"])
  acknowledgeTurn("t1", { more: ask(5, { more: { request: "Why?", at: 9 } }) })
  const now = turnFor("t1")
  expect(now?.questions.map((q) => q.id)).toEqual(["q5", "q6"])
  expect(now?.withdrawn?.map((a) => a.choice)).toEqual(["Both"])
  expect(now?.changeable?.map((q) => q.id)).toEqual(["q1", "q2", "q3", "q4"])
})
