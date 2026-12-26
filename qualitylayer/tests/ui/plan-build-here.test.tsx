// Approve Plan as the Review step's split button (12.9). Approve and build here approves at once and
// continues the planning session; Choose where to build opens Start the build, whose own button
// approves. Each button says what it does; when the session cannot build, the arrow says why.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { TaskSurfaceProps } from "../../src/ui/interaction/props.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { detail, pendingGate } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { ApproveCard } = await import("../../src/ui/turn/ApproveCard.tsx")
const { resetTurnProjection } = await import("../../src/ui/turn/projection.ts")

afterEach(() => {
  rtl.cleanup()
  resetTurnProjection()
})
afterAll(() => unmountDom(rtl))

const surfaceOf = (buildHere: TaskSurfaceProps["buildHere"] | undefined) => {
  const onPlanDecision = mock(async () => undefined)
  const start = mock(async () => true)
  const surface = {
    task: detail({
      id: "plan-app",
      stage: "plan",
      answers: "app",
      gate: pendingGate("03-plan.md"),
    }),
    live: { busy: false, decide: mock(async () => true) },
    api: { gate: mock(async () => ({})) },
    reload: mock(),
    onSidebar: mock(),
    onPlanDecision,
    ...(buildHere ? { buildHere: { ...buildHere, start } } : {}),
  } as unknown as TaskSurfaceProps
  return { surface, onPlanDecision, start }
}

const openMenu = async (view: ReturnType<typeof rtl.render>) => {
  // As the Review step's menu is opened in its tests: one click on the arrow.
  rtl.fireEvent.click(view.getByRole("button", { name: "Other ways to build" }))
  return view.findByRole("menu")
}

test("a live planner: Approve Plan approves through the build-here transaction", async () => {
  const { surface, start, onPlanDecision } = surfaceOf({
    available: true,
    lead: "Claude Code · Opus 5.6",
    start: async () => true,
  })
  const view = rtl.render(<ApproveCard items={[]} busy={false} surface={surface} />)
  const approve = view.getByRole("button", { name: "Approve Plan" })
  await rtl.act(async () => rtl.fireEvent.click(approve))
  expect(start).toHaveBeenCalledTimes(1)
  expect(onPlanDecision).not.toHaveBeenCalled()
})

test("the arrow's Choose where to build opens Start the build at once and names who approves", async () => {
  const { surface, start, onPlanDecision } = surfaceOf({
    available: true,
    lead: "Claude Code · Opus 5.6",
    start: async () => true,
  })
  const view = rtl.render(<ApproveCard items={[]} busy={false} surface={surface} />)
  const menu = await openMenu(view)
  expect(menu.textContent).toContain("You approve there")
  expect(menu.textContent).toContain("continues Claude Code · Opus 5.6")
  expect(rtl.within(menu).queryAllByRole("menuitemradio")).toEqual([])
  await rtl.act(async () =>
    rtl.fireEvent.click(rtl.within(menu).getByRole("menuitem", { name: /Choose where to build/ })),
  )
  expect(onPlanDecision).toHaveBeenCalledWith("approved", undefined)
  expect(start).not.toHaveBeenCalled()
})

test("a planner that cannot build here: the concise Approve Plan button opens Start the build and the arrow says why", async () => {
  const { surface, start, onPlanDecision } = surfaceOf({
    available: false,
    reason: "Planned in your own agent",
    start: async () => true,
  })
  const view = rtl.render(<ApproveCard items={[]} busy={false} surface={surface} />)
  const menu = await openMenu(view)
  const item = rtl.within(menu).getByRole("menuitem", { name: /Approve and build here/ })
  expect(item.textContent).toContain("Planned in your own agent.")
  expect(item.getAttribute("aria-disabled") ?? item.getAttribute("data-disabled")).not.toBeNull()
  rtl.fireEvent.keyDown(menu, { key: "Escape" })
  await rtl.act(async () => rtl.fireEvent.click(view.getByRole("button", { name: "Approve Plan" })))
  expect(onPlanDecision).toHaveBeenCalledWith("approved", undefined)
  expect(start).not.toHaveBeenCalled()
})

test("a surface without the build-here offer keeps the single Approve Plan button", () => {
  const { surface } = surfaceOf(undefined)
  const view = rtl.render(<ApproveCard items={[]} busy={false} surface={surface} />)
  expect(view.getByRole("button", { name: "Approve Plan" })).toBeTruthy()
  expect(view.queryByRole("button", { name: "Other ways to build" })).toBeNull()
})

test("while the approval is on its way the button says so, not that the Plan is unready", async () => {
  let saved = (_: boolean) => {}
  const { surface } = surfaceOf({
    available: true,
    lead: "Claude Code · Opus 5.6",
    start: async () => true,
  })
  Object.assign(surface.buildHere as object, {
    start: () => new Promise<boolean>((done) => (saved = done)),
  })
  const view = rtl.render(<ApproveCard items={[]} busy={false} surface={surface} />)
  await rtl.act(async () => rtl.fireEvent.click(view.getByRole("button", { name: "Approve Plan" })))
  const why = view.getByRole("group", { name: "Why Approve Plan is unavailable" })
  await rtl.act(async () => why.focus())
  await rtl.waitFor(() => expect(document.body.textContent).toContain("Saving your decision."))
  expect(document.body.textContent).not.toContain("not ready for approval")
  await rtl.act(async () => saved(true))
})
