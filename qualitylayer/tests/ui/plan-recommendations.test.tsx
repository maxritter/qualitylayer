import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { TurnSnapshot } from "../../src/interaction/contracts.ts"
import type { Api } from "../../src/ui/api.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { detail } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { useRecommendationReview } = await import("../../src/ui/steps/plan/RecommendationReview.tsx")
const { publishTurn } = await import("../../src/ui/turn/projection.ts")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

test("keyboard and pointer batch actions review every answer before applying", async () => {
  const task = detail({ stage: "plan", id: "plan-review-test" })
  const submit = mock(() => {})
  const questions = ["Which currency?", "Who approves?"].map((question, index) => ({
    id: String(index),
    question,
    choices: [{ label: "EUR" }, { label: "Finance" }],
    recommended: index,
  }))
  publishTurn(task.id, { questions, batch: { id: "review" } } as unknown as TurnSnapshot)
  function Frame() {
    const review = useRecommendationReview(task, {} as Api, () => {})
    return (
      <>
        <div className="qbc" onClickCapture={review.capture} onKeyDownCapture={review.capture}>
          <div className="qbc-help">
            <button type="button" aria-keyshortcuts="A" onClick={submit}>
              Use all recommended
            </button>
          </div>
        </div>
        {review.dialog}
      </>
    )
  }
  const view = rtl.render(<Frame />)
  const trigger = view.getByText("Use all recommended")
  rtl.fireEvent.keyDown(trigger, { key: "a" })
  expect(view.getByText("EUR")).toBeTruthy()
  expect(view.getByText("Finance")).toBeTruthy()
  rtl.fireEvent.click(view.getByText("Back"))
  expect(submit).not.toHaveBeenCalled()
  rtl.fireEvent.click(trigger)
  expect(submit).not.toHaveBeenCalled()
  rtl.fireEvent.click(view.getByText("Apply recommendations"))
  expect(submit).toHaveBeenCalledTimes(1)
})

test("a batch without its own turn answers its open questions one after the other", async () => {
  const questions = [
    { id: "currency", question: "Which currency?", choices: [{ label: "EUR" }], recommended: 0 },
    { id: "approver", question: "Who approves?", choices: [{ label: "Finance" }], recommended: 0 },
  ]
  const member = ({ id, question }: { id: string; question: string }, answer?: string) => ({
    id,
    text: question,
    recommended: 0,
    answer,
  })
  const task = detail({
    stage: "plan",
    id: "plan-review-legacy",
    question: questions[0],
    batch: {
      id: "review",
      members: [
        member({ id: "done", question: "Answered already?" }, "Yes"),
        ...questions.map((question) => member(question)),
      ],
    },
  } as unknown as Parameters<typeof detail>[0])
  publishTurn(task.id, { questions } as unknown as TurnSnapshot)
  const calls: unknown[] = []
  const api = {
    focusQuestion: async (_task: string, id: string) => void calls.push(["focus", id]),
    answerQuestion: async (_task: string, answer: unknown) => void calls.push(answer),
  } as unknown as Api
  const reload = mock(() => {})
  function Frame() {
    const review = useRecommendationReview(task, api, reload)
    return (
      <>
        <div className="qbc" onClickCapture={review.capture} onKeyDownCapture={review.capture}>
          <input aria-label="Own answer" />
          <div className="qbc-help">
            <button type="button" aria-keyshortcuts="A">
              Use all recommended
            </button>
          </div>
        </div>
        {review.dialog}
      </>
    )
  }
  const view = rtl.render(<Frame />)
  rtl.fireEvent.keyDown(view.getByLabelText("Own answer"), { key: "a" })
  rtl.fireEvent.keyDown(view.getByText("Use all recommended"), { key: "a", metaKey: true })
  expect(view.queryByText("Review recommendations")).toBeNull()
  rtl.fireEvent.click(view.getByText("Use all recommended"))
  expect(view.queryByText("Answered already?")).toBeNull()
  rtl.fireEvent.click(view.getByText("Apply recommendations"))
  await rtl.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  expect(calls).toEqual([
    ["focus", "currency"],
    { id: "currency", choice: 0 },
    ["focus", "approver"],
    { id: "approver", choice: 0 },
  ])
  expect(view.queryByText("Review recommendations")).toBeNull()
})
