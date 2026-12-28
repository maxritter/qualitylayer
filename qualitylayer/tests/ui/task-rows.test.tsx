// The task's two rows as parts: the steps that fold into a counted menu, the way back to what runs, the
// button of the panel, and the facts one click apart.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { StageTab } from "../../src/ui/model.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { StepTrack } = await import("../../src/ui/shell/StepTrack.tsx")
const { PanelToggle } = await import("../../src/ui/shell/PanelToggle.tsx")
const { BarFact } = await import("../../src/ui/shell/bar-slots.tsx")
const { factButton, loadTaskBars } = await import("../helpers/task-bars.tsx")
const TaskBars = await loadTaskBars()

const sizes = (["clientWidth", "offsetWidth"] as const).map(
  (name) => [name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)] as const,
)
/** Every step is 100 px wide in a row of `room`. */
function measure(room: number) {
  const of = (get: (el: HTMLElement) => number) => ({
    configurable: true,
    get(this: HTMLElement) {
      return get(this)
    },
  })
  Object.defineProperty(
    HTMLElement.prototype,
    "clientWidth",
    of((el) => (el.classList.contains("tb-steps") ? room : 0)),
  )
  Object.defineProperty(
    HTMLElement.prototype,
    "offsetWidth",
    of((el) => (el.classList.contains("tb-step") ? 100 : 0)),
  )
}
afterEach(() => {
  rtl.cleanup()
  for (const [name, was] of sizes)
    if (was) Object.defineProperty(HTMLElement.prototype, name, was)
    else Reflect.deleteProperty(HTMLElement.prototype, name)
})
afterAll(() => unmountDom(rtl))

const STAGES = [
  ["Plan", "done"],
  ["Reproduce", "done"],
  ["Fix", "done"],
  ["Checks", "live"],
  ["Review", "todo"],
  ["Verify", "todo"],
] as const
const tabs = STAGES.map(([label, tone]) => ({
  ...{ key: label, step: "implement", stageId: label.toLowerCase(), label, tone },
  ...{ state: tone === "done" ? "finished" : "", title: label, enabled: true, added: 0 },
})) as unknown as StageTab[]

test("steps that do not fit stand in one counted menu, each with where it stands, and open from there", async () => {
  measure(520)
  const onOpen = mock((_key: string) => {})
  const view = rtl.render(<StepTrack tabs={tabs} step={null} activeKey="Checks" onOpen={onOpen} />)
  const steps = rtl.within(view.getByRole("navigation", { name: "The task’s steps" }))
  await rtl.waitFor(() =>
    expect(steps.getAllByRole("button").map((each) => each.textContent)).toEqual([
      "3 done",
      "Checks",
      "Review",
      "Verify",
    ]),
  )
  rtl.fireEvent.click(steps.getByRole("button", { name: "3 done: show them" }))
  const menu = await rtl.screen.findByRole("menu")
  expect(
    rtl
      .within(menu)
      .getAllByRole("menuitem")
      .map((each) => each.textContent),
  ).toEqual(["Planfinished", "Reproducefinished", "Fixfinished"])
  rtl.fireEvent.click(rtl.within(menu).getByRole("menuitem", { name: /^Reproduce/ }))
  expect(onOpen).toHaveBeenCalledWith("Reproduce")
})

test("Live leads back to what runs, with its round", () => {
  const onJump = mock(() => {})
  const view = rtl.render(
    <StepTrack
      tabs={tabs}
      step={null}
      onOpen={() => {}}
      live={{ stageLabel: "Checks", round: 2, onJump }}
    />,
  )
  const live = view.getByRole("button", { name: "Live · Checks R2" })
  rtl.fireEvent.click(live)
  expect(onJump).toHaveBeenCalledTimes(1)
})

test("the closed panel's button says who works and what it does now; nobody is said as such", () => {
  const onToggle = mock(() => {})
  const at = (props: Partial<Parameters<typeof PanelToggle>[0]>) => (
    <PanelToggle
      open={false}
      agent="codex"
      name="Codex"
      state="working"
      onToggle={onToggle}
      {...props}
    >
      <span>what it does</span>
    </PanelToggle>
  )
  const view = rtl.render(at({}))
  rtl.fireEvent.click(
    view.getByRole("button", { name: "Codex, working. Show the agent and files" }),
  )
  expect(onToggle).toHaveBeenCalledTimes(1)
  expect(view.getByText("what it does")).toBeTruthy()
  view.rerender(at({ state: "nobody", agent: null, name: "No agent" }))
  const nobody = view.getByRole("button", { name: "No agent yet. Show the agent and files" })
  expect(nobody.textContent).toBe("No agent")
  view.rerender(at({ open: true }))
  expect(view.getByRole("button", { name: "Hide the agent and files" })).toBeTruthy()
  // Open, the panel's own head says what the agent does.
  expect(view.queryByText("what it does")).toBeNull()
})

test("one fact is open at a time, a second click closes it, and one with nothing behind it is no button", async () => {
  const jump = mock(() => {})
  const view = rtl.render(
    <TaskBars>
      <BarFact id="b" rank={2} strong="2" words="decided with you">
        <p>What was decided</p>
      </BarFact>
      <BarFact id="a" rank={1} words="passed">
        <p>What ran</p>
      </BarFact>
      <BarFact id="c" rank={3} words="further down" onOpen={jump} />
      <BarFact id="d" rank={4} words="Read only" />
      <BarFact id="e" rank={5} words="failed" tone="bad" />
    </TaskBars>,
  )
  const said = [...view.getByTestId("task-facts").querySelectorAll(":scope > [data-fact]")]
  expect(said.map((each) => each.getAttribute("data-fact"))).toEqual(["e", "a", "b", "c", "d"])
  expect(factButton("d")).toBeNull()
  rtl.fireEvent.click(factButton("a") as HTMLElement)
  expect(await view.findByText("What ran")).toBeTruthy()
  rtl.fireEvent.click(factButton("b") as HTMLElement)
  expect(await view.findByText("What was decided")).toBeTruthy()
  expect(view.queryByText("What ran")).toBeNull()
  rtl.fireEvent.click(factButton("b") as HTMLElement)
  await rtl.waitFor(() => expect(view.queryByText("What was decided")).toBeNull())
  rtl.fireEvent.click(factButton("c") as HTMLElement)
  expect(jump).toHaveBeenCalledTimes(1)
})
