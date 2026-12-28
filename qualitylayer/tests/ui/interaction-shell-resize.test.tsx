import { afterAll, afterEach, expect, test } from "bun:test"
import { DEMO_TASK_ID } from "../../src/ui/demo/identity.ts"
import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { WorkspaceResize } = await import("../../src/ui/shell/WorkspaceResize.tsx")
const { App } = await import("../../src/ui/App.tsx")
const { createDemoApi } = await import("../../src/ui/demo/api.ts")
const { createDemoRunAdapter } = await import("../../src/ui/demo/agent-window.ts")
afterEach(() => {
  rtl.cleanup()
  localStorage.clear()
})
afterAll(() => unmountDom(rtl))
test("entering a narrow task keeps its controls available until its sidebar is requested", async () => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 800 })
  window.history.replaceState(null, "", `/#/task/${DEMO_TASK_ID}/01-plan.md`)
  const v = rtl.render(
    <App
      api={createDemoApi(undefined, "plan", {}).api}
      events={false}
      runAdapter={createDemoRunAdapter()}
    />,
  )
  await v.findByTestId("task-view")
  expect(v.queryByRole("dialog") !== null).toBe(false)
  const toggle = v.getByTestId("sidebar-button")
  rtl.fireEvent.click(toggle)
  expect(await v.findByRole("dialog")).toBeTruthy()
  expect(v.getByRole("tab", { name: CONVERSATION_TAB })).toBeTruthy()
})
test("at 1920 px both panes keep a 700 px drag and protect 520 px in the middle", async () => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1920 })
  window.history.replaceState(null, "", `/#/task/${DEMO_TASK_ID}/01-plan.md`)
  const v = rtl.render(<App api={createDemoApi(undefined, "plan", {}).api} events={false} />)
  await v.findByTestId("task-view")
  // A wide window keeps the task list expanded on a task page (the person's choice holds; untouched it is open).
  const left = await v.findByRole("separator", { name: "Resize the task list" })
  rtl.fireEvent.pointerDown(left, { clientX: 232 })
  rtl.fireEvent.pointerMove(window, { clientX: 700 })
  rtl.fireEvent.pointerUp(window)
  await rtl.waitFor(() => expect(left.getAttribute("aria-valuenow")).toBe("700"))
  const right = await v.findByRole("separator", { name: "Resize the sidebar" })
  rtl.fireEvent.pointerDown(right, { clientX: 1600 })
  rtl.fireEvent.pointerMove(window, { clientX: 1220 })
  rtl.fireEvent.pointerUp(window)
  await rtl.waitFor(() => expect(right.getAttribute("aria-valuenow")).toBe("700"))
  rtl.fireEvent.pointerDown(left, { clientX: 700 })
  rtl.fireEvent.pointerMove(window, { clientX: 1200 })
  rtl.fireEvent.pointerUp(window)
  await rtl.waitFor(() => expect(Number(left.getAttribute("aria-valuenow"))).toBe(700))
  expect(
    1920 - Number(left.getAttribute("aria-valuenow")) - Number(right.getAttribute("aria-valuenow")),
  ).toBe(520)
})
test("Now keeps its responsive artifact width until the person resizes, and Reset returns to it", async () => {
  const v = rtl.render(
    <>
      <div data-testid="interaction-workspace">
        <aside className="ir-now">
          <p>Now</p>
        </aside>
      </div>
      <WorkspaceResize />
    </>,
  )
  const handle = await rtl.waitFor(() => v.getByRole("separator", { name: "Now column width" }))
  const root = v.getByTestId("interaction-workspace")
  expect(root.style.getPropertyValue("--ir-now-width")).toBe("")
  rtl.fireEvent.keyDown(handle, { key: "ArrowRight" })
  await rtl.waitFor(() => expect(root.style.getPropertyValue("--ir-now-width")).toMatch(/\d+px/))
  rtl.fireEvent.doubleClick(handle)
  await rtl.waitFor(() => expect(root.style.getPropertyValue("--ir-now-width")).toBe(""))
})
