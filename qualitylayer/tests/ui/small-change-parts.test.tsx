// The small change's and the verification rounds' parts of the step pages: the quiet row on
// the Plan with its one choice, the rounds meter; and the pages that carry them.

import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { IntakeRow } = await import("../../src/ui/steps/small-change-parts.tsx")

afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))

const text = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim()

const INTAKE = {
  pick: "small" as const,
  chosen: false,
  offered: true,
  reason: "3 files inspected · no risk surface found",
}

describe("the row that says how the task runs", () => {
  test("it names the pick, who made it and why, and offers the other way as the one choice", () => {
    const view = rtl.render(
      <IntakeRow intake={INTAKE} taskId="t" api={undefined} reload={undefined} />,
    )
    const row = view.getByTestId("intake-row")
    expect(text(row)).toContain("Small change")
    expect(text(row)).toContain("picked for you")
    expect(text(row)).toContain(INTAKE.reason)
    const small = view.getByRole("button", { name: "Small change" })
    const full = view.getByRole("button", { name: "Full workflow" })
    expect(small.getAttribute("aria-pressed")).toBe("true")
    expect(full.getAttribute("aria-pressed")).toBe("false")
  })

  test("choosing the full workflow sends the one choice and the row says it is the person's", async () => {
    const putProfile = mock(async () => ({ intake: null }))
    const reload = mock(() => {})
    const view = rtl.render(
      <IntakeRow intake={INTAKE} taskId="t" api={{ putProfile } as never} reload={reload} />,
    )
    rtl.fireEvent.click(view.getByRole("button", { name: "Full workflow" }))
    await rtl.waitFor(() => expect(putProfile).toHaveBeenCalledWith("t", "full"))
    await rtl.waitFor(() =>
      expect(view.getByRole("button", { name: "Full workflow" }).getAttribute("aria-pressed")).toBe(
        "true",
      ),
    )
    expect(text(view.getByTestId("intake-row"))).toContain("You chose the full workflow")
    expect(reload).toHaveBeenCalled()
  })

  test("a refusal is said in the row and the pick stays", async () => {
    const putProfile = mock(async () => {
      throw new Error("a small change is offered only while the first look keeps its bounds")
    })
    const view = rtl.render(
      <IntakeRow
        intake={{ ...INTAKE, pick: "full", offered: true, reason: "The first look saw more." }}
        taskId="t"
        api={{ putProfile } as never}
        reload={undefined}
      />,
    )
    rtl.fireEvent.click(view.getByRole("button", { name: "Small change" }))
    await rtl.waitFor(() => expect(view.getByRole("alert")).toBeTruthy())
    expect(text(view.getByRole("alert"))).toContain("only while the first look keeps its bounds")
    expect(view.getByRole("button", { name: "Full workflow" }).getAttribute("aria-pressed")).toBe(
      "true",
    )
  })

  test("a small change that is not open to the person cannot be chosen", () => {
    const view = rtl.render(
      <IntakeRow
        intake={{ ...INTAKE, pick: "full", offered: false }}
        taskId="t"
        api={{ putProfile: mock(async () => ({ intake: null })) } as never}
        reload={undefined}
      />,
    )
    expect((view.getByRole("button", { name: "Small change" }) as HTMLButtonElement).disabled).toBe(
      true,
    )
  })
})
