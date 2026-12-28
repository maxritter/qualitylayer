// A stage while agents work, as the person sees it: one list, every row closed until it is opened (a
// failed one too), an opened row that stays open while its result changes, and the header line.

import { afterAll, afterEach, expect, test } from "bun:test"
import type { StageItem } from "../../src/ui/steps/progress/items.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { StageList } = await import("../../src/ui/steps/progress/StageList.tsx")

afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))

const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim()
const finding = {
  id: "f",
  severity: "high" as const,
  classification: "unambiguous" as const,
  message: "It counts twice",
  file: "a.ts",
  startLine: 4,
  endLine: 4,
}
const items = (state: StageItem["state"]): StageItem[] => [
  { key: "types", title: "Types", state: "done" },
  { key: "tests", title: "Tests", state, gist: "1 finding", detail: { findings: [finding] } },
]
const list = (state: StageItem["state"]) => (
  <StageList title="Checks" items={items(state)} now={Date.now()} />
)

test("a failed row is closed and says that it failed; an open row stays open when it passes", () => {
  const view = rtl.render(list("failed"))
  const row = () => view.getByRole("button", { name: /Tests/ })
  expect(row().getAttribute("aria-expanded")).toBe("false")
  expect(text(row())).toContain("Failed · 1 finding")
  expect(view.container.textContent).not.toContain("It counts twice")
  // A row with nothing to open is no button.
  expect(view.queryByRole("button", { name: /Types/ })).toBeNull()

  rtl.act(() => row().click())
  expect(text(view.container)).toContain("It counts twice")
  expect(text(view.container)).toContain("a.ts:4")
  view.rerender(list("done"))
  expect(row().getAttribute("aria-expanded")).toBe("true")
})

test("twelve rows show, then all of them", () => {
  const many = Array.from(
    { length: 20 },
    (_, n): StageItem => ({
      key: String(n),
      title: `Check ${n}`,
      state: "waiting",
    }),
  )
  const view = rtl.render(<StageList title="Checks" items={many} now={0} />)
  expect(view.getAllByTestId("stage-item")).toHaveLength(12)
  rtl.act(() => view.getByTestId("show-all").click())
  expect(view.getAllByTestId("stage-item")).toHaveLength(20)
})

test("the one thing a row offers runs once and says when it did not go through", async () => {
  const run = async () => {
    throw new Error("GitHub did not answer.")
  }
  const held: StageItem = {
    key: "held",
    title: "Ben commented",
    state: "waiting",
    detail: { text: "Why twice?", action: { label: "Hand to agent", run } },
  }
  const view = rtl.render(<StageList title="Checks and comments" items={[held]} now={0} />)
  rtl.act(() => view.getByRole("button", { name: /Ben commented/ }).click())
  await rtl.act(async () => view.getByRole("button", { name: "Hand to agent" }).click())
  expect(text(view.getByRole("alert"))).toBe("GitHub did not answer.")
})
