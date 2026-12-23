// Your turn stays above the current step while answers are open. Batch counts and inline actions
// share the strip, with detailed guidance folded under the actions.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { Question } from "../../src/core/task/question.ts"
import type { TurnSnapshot } from "../../src/interaction/contracts.ts"
import type { TaskSurfaceProps } from "../../src/ui/interaction/props.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { detail } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { api } = await import("../../src/ui/api.ts")
const { QuestionBatch } = await import("../../src/ui/turn/QuestionBatch.tsx")
const { TaskWorkspace } = await import("../../src/ui/interaction/TaskWorkspace.tsx")
const { publishServerTurn, resetTurnProjection } = await import("../../src/ui/turn/projection.ts")
const { clearQuestionDrafts } = await import("../../src/ui/turn/drafts.ts")
const { setDocumentFullSize } = await import("../../src/ui/docs/mode.ts")
afterEach(() => {
  rtl.cleanup()
  clearQuestionDrafts()
  resetTurnProjection()
  setDocumentFullSize(false)
})
afterAll(() => unmountDom(rtl))

const q = (id: string, number: number): Question => ({
  id,
  number,
  question: `Decision ${id}?`,
  choices: [{ label: "Yes" }, { label: "No" }],
  recommended: 0,
  asked: 1,
})

/** A batch of six: q1 and q2 answered, q3 to q6 open. The questions carry their own running numbers. */
function sixOfWhichTwoAnswered(step?: string): TurnSnapshot {
  const open = [q("q3", 13), q("q4", 14), q("q5", 15), q("q6", 16)]
  const ids = ["q1", "q2", "q3", "q4", "q5", "q6"]
  return {
    batch: {
      id: "b1",
      asked: 1,
      agent: "claude-code",
      session: null,
      ...(step !== undefined ? { step } : {}),
      title: "What teams get first",
      questions: open,
      links: ids.map((questionId) => ({ questionId, points: [1] })),
    },
    questions: open,
    answered: ["q1", "q2"].map((id, index) => ({
      id,
      number: 11 + index,
      question: `Earlier ${id}?`,
      choice: "Both",
      at: 1,
      via: "app" as const,
    })),
    links: ids.map((questionId) => ({ questionId, points: [1] })),
    items: [],
    agreements: [],
    receipts: [],
  }
}

test("one header line: the Your turn mark, the batch's title and the strip; no amber frame", () => {
  const view = rtl.render(
    <QuestionBatch turn={sixOfWhichTwoAnswered()} send={() => true} theme="light" />,
  )
  const card = view.getByTestId("question-batch")
  const header = card.querySelector(".qbc-top") as HTMLElement
  expect(header.querySelector(".qbc-yt")?.textContent).toBe("Your turn")
  expect(header.querySelector(".bq-t")?.textContent).toBe("What teams get first · 3 of 6")
  expect(rtl.within(header).getAllByTestId("batch-strip-item")).toHaveLength(6)
  expect(view.getByTestId("batch-strip-place").textContent).toBe("question 3 of 6")
  // The question count line is gone, and the card is no longer the amber-framed turn card.
  expect(card.textContent).not.toContain("questions from")
})

test("Use all recommended is offered while more than one question is open", () => {
  const turn = sixOfWhichTwoAnswered()
  const open = [q("q1", 1), q("q2", 2), q("q3", 3)]
  const view = rtl.render(
    <QuestionBatch
      turn={{
        ...turn,
        questions: open,
        answered: [],
        batch: {
          ...(turn.batch as NonNullable<TurnSnapshot["batch"]>),
          questions: open,
          links: open.map((o) => ({ questionId: o.id, points: [1] })),
        },
      }}
      send={() => true}
      theme="light"
    />,
  )
  const all = view.getByTestId("batch-use-all")
  expect(all.textContent).toBe("Use all recommended")
  expect(all.getAttribute("aria-keyshortcuts")).toBe("A")
  // No key hints are drawn: the keys 1 to 9, M, R, A and Enter keep working without them.
  expect(view.getByTestId("question-batch").querySelector("kbd")).toBeNull()
})

test("the strip jumps to any open question; there is no separate Skip for now", () => {
  const view = rtl.render(
    <QuestionBatch turn={sixOfWhichTwoAnswered()} send={() => true} theme="light" />,
  )
  expect(view.queryByText(/Skip for now/)).toBeNull()
  const items = rtl.within(view.getByTestId("batch-strip")).getAllByTestId("batch-strip-item")
  rtl.fireEvent.click(items[5] as HTMLElement)
  expect(view.getByTestId("batch-strip-place").textContent).toBe("question 6 of 6")
  expect(view.getByRole("heading", { level: 3 }).textContent).toBe("Decision q6?")
  rtl.fireEvent.click(items[2] as HTMLElement)
  expect(view.getByTestId("batch-strip-place").textContent).toBe("question 3 of 6")
})

test("the last answer is one receipt line above the next question, with Change", () => {
  const turn = sixOfWhichTwoAnswered()
  const view = rtl.render(
    <QuestionBatch
      turn={{ ...turn, changeable: [q("q1", 11), q("q2", 12)] }}
      send={() => true}
      theme="light"
    />,
  )
  const receipt = view.getByTestId("batch-receipt")
  expect(receipt.textContent).toContain("Question 2 sent")
  expect(receipt.textContent).toContain("Both")
  expect(
    receipt.compareDocumentPosition(view.getByRole("heading", { level: 3 })) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
  rtl.fireEvent.click(rtl.within(receipt).getByRole("button", { name: "Change" }))
  expect(view.getByRole("heading", { level: 3 }).textContent).toBe("Decision q2?")
  expect(view.queryByTestId("batch-receipt")).toBeNull()
})

test("the meta line says what the question settles and who waits", () => {
  const view = rtl.render(
    <QuestionBatch turn={sixOfWhichTwoAnswered()} send={() => true} theme="light" />,
  )
  const settles = view.getByTestId("batch-settles")
  expect(settles.textContent).toBe("SettlesHow we prove it, 1")
  expect(view.getByTestId("batch-live").textContent).toBe("Claude Code waits")
})

test("Done means is a link into the Plan document when the question names no document", () => {
  const open = mock((_doc: string, _heading?: string) => {})
  const view = rtl.render(
    <QuestionBatch
      turn={sixOfWhichTwoAnswered()}
      send={() => true}
      theme="light"
      onOpenAt={open}
      planDoc="01-plan.md"
    />,
  )
  rtl.fireEvent.click(rtl.within(view.getByTestId("batch-settles")).getByRole("button"))
  expect(open).toHaveBeenCalledWith("01-plan.md", "Done means")
  // What the answer settles is not repeated in a fold under the card.
  expect(view.container.querySelector("details")).toBeNull()
})

test("the receipt says sent once; a delivery state follows only when it changes", () => {
  const turn = sixOfWhichTwoAnswered()
  const view = rtl.render(<QuestionBatch turn={turn} send={() => true} theme="light" />)
  expect(view.getByTestId("batch-receipt").textContent).toBe("Question 2 sentBoth")
  view.unmount()
  const picked = rtl.render(
    <QuestionBatch
      turn={{ ...turn, answered: turn.answered.map((a) => ({ ...a, delivered: true })) }}
      send={() => true}
      theme="light"
    />,
  )
  expect(picked.getByTestId("batch-receipt").textContent).toBe(
    "Question 2 sentBothpicked up by Claude Code",
  )
})

/** The batch of three, every question answered: the card that follows the last answer. */
function allAnswered(step = "plan"): TurnSnapshot {
  const ids = ["q1", "q2", "q3"]
  return {
    batch: {
      id: "b1",
      asked: 1,
      agent: "claude-code",
      session: null,
      step,
      title: "What teams get first",
      questions: [],
      links: ids.map((questionId) => ({ questionId, points: [1] })),
    },
    questions: [],
    answered: ids.map((id, index) => ({
      id,
      number: 1 + index,
      question: `Question ${id}?`,
      choice: `Answer ${id}`,
      at: 1,
      via: "app" as const,
    })),
    links: ids.map((questionId) => ({ questionId, points: [1] })),
    items: [],
    agreements: [],
    receipts: [],
  }
}

test("after the last answer the batch card is gone at once", () => {
  const view = rtl.render(
    <QuestionBatch
      turn={allAnswered()}
      send={() => true}
      theme="light"
      onReadDocument={() => {}}
      documentName="01-plan.md"
    />,
  )
  expect(view.queryByTestId("batch-done")).toBeNull()
  expect(view.container.textContent).toBe("")
})

test("a batch all answered leaves no card: the step's document reads as usual at once", () => {
  const props = surface()
  const Now = (_: TaskSurfaceProps) => <p>The card</p>
  publishServerTurn(props.task.id, allAnswered("plan"))
  const view = rtl.render(
    <TaskWorkspace now={<Now {...props} />}>
      <p>Your request</p>
    </TaskWorkspace>,
  )
  expect(view.getByTestId("interaction-now").hasAttribute("hidden")).toBe(true)
  expect(view.getByText("Your request")).toBeTruthy()
  expect(view.queryByRole("button", { name: "Your turn" })).toBeNull()
})

test("the helpers row: Tell me more, Use all recommended and Saved, with its tooltip words", () => {
  const view = rtl.render(
    <QuestionBatch turn={sixOfWhichTwoAnswered()} send={() => true} theme="light" />,
  )
  const row = view.getByTestId("question-batch").querySelector(".qbc-help") as HTMLElement
  const names = [...row.querySelectorAll("button")].map((b) => b.textContent)
  expect(names).toEqual(["Tell me more", "Use all recommended", "Saved"])
  expect(view.getByTestId("batch-saved").getAttribute("aria-label")).toContain(
    "Answers are saved as you go. Change them under Decided with you until the Plan is written.",
  )
  expect(view.queryByRole("button", { name: "Use recommendation" })).toBeNull()
})

test("while the batch waits, one row stands for the step's document and opens the Reader", () => {
  const read = mock(() => {})
  const plan = rtl.render(
    <QuestionBatch
      turn={sixOfWhichTwoAnswered("plan")}
      send={() => true}
      theme="light"
      onReadDocument={read}
      documentName="01-plan.md"
    />,
  )
  const row = plan.getByTestId("batch-doc")
  expect(row.querySelector(".qbc-file")?.textContent).toBe("01-plan.md")
  expect(row.textContent).toContain("4 questions open")
  const link = plan.getByTestId("batch-read-document")
  expect(link.textContent).toBe("Read Plan")
  rtl.fireEvent.click(link)
  expect(read).toHaveBeenCalledTimes(1)
  plan.unmount()
  const verify = rtl.render(
    <QuestionBatch
      turn={sixOfWhichTwoAnswered("verify")}
      send={() => true}
      theme="light"
      onReadDocument={read}
    />,
  )
  expect(verify.getByTestId("batch-read-document").textContent).toBe("Read Verify")
  expect(verify.queryByLabelText("Question shortcuts")).toBeNull()
  // Without a way to read the document no row is drawn.
  verify.unmount()
  const none = rtl.render(
    <QuestionBatch turn={sixOfWhichTwoAnswered()} send={() => true} theme="light" />,
  )
  expect(none.queryByTestId("batch-doc")).toBeNull()
})

function surface(): TaskSurfaceProps {
  const task = detail({ stage: "plan", question: null, items: [] })
  return {
    task,
    view: "01-plan.md",
    api,
    version: 1,
    theme: "light",
    live: { busy: false },
    tabs: [],
    onOpen: mock(() => {}),
    onOpenDoc: mock(() => {}),
    onSidebar: mock(() => {}),
    onCopy: mock(() => {}),
    reload: mock(() => {}),
  } as unknown as TaskSurfaceProps
}

test("while a batch waits on the Plan the current content stays below Your turn", () => {
  const props = surface()
  const Now = (_: TaskSurfaceProps) => <p>The card</p>
  const turn = sixOfWhichTwoAnswered("plan")
  publishServerTurn(props.task.id, turn)
  const view = rtl.render(
    <TaskWorkspace now={<Now {...props} />}>
      <p>Your request</p>
    </TaskWorkspace>,
  )
  expect(view.getByText("The card")).toBeTruthy()
  expect(view.getByText("Your request")).toBeTruthy()
  expect(view.container.querySelector(".ir-stage-reader")).toBeTruthy()
  expect(
    view.getByTestId("interaction-now").compareDocumentPosition(view.getByText("Your request")) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
  // Answered: the same current content remains.
  rtl.act(() => {
    publishServerTurn(props.task.id, { ...turn, batch: null, questions: [] })
  })
  expect(view.getByText("Your request")).toBeTruthy()
})

test("A serializes remaining recommendations and ignores repeated requests before rendering", async () => {
  let release: ((saved: boolean) => void) | undefined
  const sent: string[] = []
  const send = mock((answer: { id: string }) => {
    sent.push(answer.id)
    return sent.length === 1
      ? new Promise<boolean>((resolve) => {
          release = resolve
        })
      : true
  })
  const view = rtl.render(
    <QuestionBatch turn={sixOfWhichTwoAnswered()} send={send} theme="light" />,
  )
  const card = view.getByTestId("question-batch")
  rtl.fireEvent.keyDown(card, { key: "a" })
  rtl.fireEvent.keyDown(card, { key: "a" })
  rtl.fireEvent.click(view.getByTestId("batch-use-all"))
  rtl.fireEvent.keyDown(card, { key: "r" })
  expect(sent).toEqual(["q3"])
  release?.(true)
  await rtl.waitFor(() => expect(sent).toEqual(["q3", "q4", "q5", "q6"]))
})

test("A leaves modified keys, composition, editable fields and an open More chooser alone", () => {
  const send = mock(() => true)
  const view = rtl.render(
    <QuestionBatch turn={sixOfWhichTwoAnswered()} send={send} theme="light" />,
  )
  const card = view.getByTestId("question-batch")
  for (const extra of [
    { altKey: true },
    { ctrlKey: true },
    { metaKey: true },
    { shiftKey: true },
    { repeat: true },
    { isComposing: true },
  ])
    rtl.fireEvent.keyDown(card, { key: "a", ...extra })
  const prevented = new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true })
  prevented.preventDefault()
  rtl.fireEvent(card, prevented)
  for (const tag of ["input", "textarea", "select"]) {
    const field = document.createElement(tag)
    card.append(field)
    rtl.fireEvent.keyDown(field, { key: "a" })
    field.remove()
  }
  const editable = document.createElement("div")
  editable.setAttribute("contenteditable", "true")
  const nested = document.createElement("span")
  editable.append(nested)
  card.append(editable)
  rtl.fireEvent.keyDown(nested, { key: "a" })
  rtl.fireEvent.click(view.getByRole("button", { name: "Tell me more" }))
  rtl.fireEvent.keyDown(card, { key: "a" })
  expect(send).not.toHaveBeenCalled()
})

test("A does not race an individual answer already being saved", () => {
  const send = mock(() => new Promise<boolean>(() => {}))
  const view = rtl.render(
    <QuestionBatch turn={sixOfWhichTwoAnswered()} send={send} theme="light" />,
  )
  const card = view.getByTestId("question-batch")
  rtl.fireEvent.keyDown(card, { key: "r" })
  rtl.fireEvent.keyDown(card, { key: "a" })
  expect(send).toHaveBeenCalledTimes(1)
})

test("all three current steps retain their content; unopened future steps remain private", () => {
  const steps = ["plan", "implement", "verify"] as const
  const Now = (_: TaskSurfaceProps) => <p>Attention first</p>
  for (const [index, step] of steps.entries()) {
    const props = surface()
    props.task = detail({ stage: step, question: q("open", 1) })
    props.view = `0${index + 1}-${step}.md`
    publishServerTurn(props.task.id, { ...sixOfWhichTwoAnswered(step), batch: null })
    const view = rtl.render(
      <TaskWorkspace now={<Now {...props} />}>
        <p>Current {step} content</p>
      </TaskWorkspace>,
    )
    expect(view.container.querySelector(".ir-stage-reader")).not.toBeNull()
    expect(view.getByText(`Current ${step} content`)).toBeTruthy()
    expect(view.getByText(`Current ${step} content`).closest("details:not([open])")).toBeNull()
    expect(view.getByText(`Current ${step} content`).closest("[hidden]")).toBeNull()
    view.unmount()
  }
  const props = surface()
  props.view = "03-verify.md"
  const view = rtl.render(
    <TaskWorkspace now={<Now {...props} />}>
      <p>Future Verify must stay hidden</p>
    </TaskWorkspace>,
  )
  expect(view.queryByText("Future Verify must stay hidden")).toBeNull()
})
