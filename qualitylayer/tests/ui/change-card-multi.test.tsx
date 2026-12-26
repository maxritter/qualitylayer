// Change on a several-answer question: every current pick is checked and Save sends the whole set;
// own words add one more pick. A one-answer question still sends its new choice at once.

import { afterAll, afterEach, describe, expect, test } from "bun:test"
import type { AnsweredQuestion } from "../../src/core/task/question.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { ChangeCard } = await import("../../src/ui/FocusQuestion.tsx")

afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))

const given = (more: Partial<AnsweredQuestion>): AnsweredQuestion => ({
  number: 4,
  question: "Where should people learn that the App is optional?",
  choice: "First start + Docs guide",
  choices: ["First start", "Docs guide", "README line", "Closing message"],
  at: 1,
  ...more,
})

function mount(answer: AnsweredQuestion) {
  const sent: unknown[] = []
  let done = 0
  const view = rtl.render(
    <ChangeCard
      last={answer}
      who="Claude Code"
      actions={{
        answer: async () => true,
        cancel: async () => true,
        change: async (number, body) => {
          sent.push({ number, ...body })
          return true
        },
      }}
      onDone={() => {
        done += 1
      }}
    />,
  )
  return { view, sent, done: () => done }
}

describe("Change on a several-answer question", () => {
  const several = given({
    multi: true,
    picked: [0, 1],
    pickedLabels: ["First start", "Docs guide"],
  })

  test("checks every current pick and keeps Save off until something changes", () => {
    const { view } = mount(several)
    const boxes = view.getAllByRole("checkbox") as HTMLInputElement[]
    expect(boxes.map((box) => box.checked)).toEqual([true, true, false, false])
    expect((view.getByTestId("focus-change-send") as HTMLButtonElement).disabled).toBe(true)
  })

  test("Save sends the whole set of picks", async () => {
    const { view, sent, done } = mount(several)
    rtl.fireEvent.click(view.getAllByRole("checkbox")[2] as HTMLElement)
    rtl.fireEvent.click(view.getAllByRole("checkbox")[0] as HTMLElement)
    rtl.fireEvent.click(view.getByTestId("focus-change-send"))
    await rtl.waitFor(() => expect(done()).toBe(1))
    expect(sent).toEqual([{ number: 4, choices: [1, 2], replaces: 1 }])
  })

  test("own words go with the set as one more pick", async () => {
    const { view, sent } = mount(several)
    rtl.fireEvent.change(view.getByLabelText("Add your own answer"), {
      target: { value: "the team wiki" },
    })
    rtl.fireEvent.click(view.getByTestId("focus-change-send"))
    await rtl.waitFor(() => expect(sent.length).toBe(1))
    expect(sent).toEqual([{ number: 4, choices: [0, 1], text: "the team wiki", replaces: 1 }])
  })

  test("with no pick left Save stays off", () => {
    const { view } = mount(several)
    rtl.fireEvent.click(view.getAllByRole("checkbox")[0] as HTMLElement)
    rtl.fireEvent.click(view.getAllByRole("checkbox")[1] as HTMLElement)
    expect((view.getByTestId("focus-change-send") as HTMLButtonElement).disabled).toBe(true)
  })
})

describe("Change on a one-answer question", () => {
  test("sends the new choice at once, with no Save", async () => {
    const { view, sent } = mount(given({ choice: "Docs guide" }))
    expect((view.getByTestId("focus-change-send") as HTMLButtonElement).disabled).toBe(true)
    rtl.fireEvent.click(view.getAllByTestId("focus-change-choice")[2] as HTMLElement)
    await rtl.waitFor(() => expect(sent.length).toBe(1))
    expect(sent).toEqual([{ number: 4, choice: 2, replaces: 1 }])
  })

  test("numbers and marks the choices as the question asked them, the recommended one first", async () => {
    const { view, sent } = mount(given({ choice: "First start", recommended: 1 }))
    const rows = view.getAllByTestId("focus-change-choice")
    expect(rows.map((row) => row.textContent)).toEqual([
      "1RecommendedDocs guide",
      "2First start",
      "3README line",
      "4Closing message",
    ])
    rtl.fireEvent.click(rows[0] as HTMLElement)
    await rtl.waitFor(() => expect(sent).toEqual([{ number: 4, choice: 1, replaces: 1 }]))
  })
})
