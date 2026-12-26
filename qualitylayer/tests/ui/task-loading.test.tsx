import { afterAll, afterEach, expect, jest, mock, test } from "bun:test"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { TaskLoading } = await import("../../src/ui/TaskLoading.tsx")
afterEach(() => {
  rtl.cleanup()
  jest.useRealTimers()
})
afterAll(() => unmountDom(rtl))

test("a task that is opening keeps its name and steps, says which step it opens, and offers a way out when slow", () => {
  jest.useFakeTimers()
  const home = mock(() => {})
  const search = mock(() => {})
  const view = rtl.render(
    <TaskLoading
      title="A detailed workflow"
      view="01-plan.md"
      error={null}
      onHome={home}
      onSearch={search}
    />,
  )
  expect(view.getByRole("heading", { level: 1 }).textContent).toBe("A detailed workflow")
  // The loaded header's own strip, inert: the three steps, the one in the address marked.
  const strip = rtl.within(view.getByRole("navigation", { hidden: true }))
  const steps = strip.getAllByRole("button", { hidden: true })
  expect(steps).toHaveLength(3)
  for (const [index, name] of ["Plan", "Implement", "Verify"].entries())
    expect(steps[index]?.textContent).toContain(name)
  expect(
    strip.getByRole("button", { hidden: true, name: /^Plan/ }).getAttribute("aria-current"),
  ).toBe("step")
  // They stand after the title in the one header row, where the loaded task has them.
  const head = view.getByTestId("task-loading-header")
  expect(head.querySelector("[data-steps-host]")?.hasAttribute("inert")).toBe(true)
  expect(head.querySelector(".q-title + [data-steps-host] [data-look='header']")).toBeTruthy()
  for (const name of ["Conversation", "Terminal", "Files", "Feedback"])
    expect(view.queryByText(name)).toBeNull()
  expect(view.getByRole("status").textContent).toBe("Opening the Plan")
  expect(view.queryByRole("button", { name: "Home" })).toBeNull()
  rtl.act(() => jest.advanceTimersByTime(5000))
  expect(view.getByRole("status").textContent).toContain("Still opening the Plan")
  expect(view.getByRole("status").textContent).toContain("5 s")
  rtl.fireEvent.click(view.getByRole("button", { name: "Home" }))
  expect(home).toHaveBeenCalledTimes(1)
  rtl.fireEvent.click(view.getByRole("button", { name: "another task" }))
  expect(search).toHaveBeenCalledTimes(1)
})

test("the header carries the project and name where the loaded header does, and the list button when it is closed", () => {
  const onOpen = mock(() => {})
  const view = rtl.render(
    <TaskLoading
      title="Rename the export"
      project={
        { id: "p", label: "acme/platform", letters: "AC", color: "#c0f", folder: "" } as never
      }
      menu={{ onOpen }}
      railWidth={400}
      error={null}
    />,
  )
  const head = rtl.within(view.getByTestId("task-loading-header"))
  expect(head.getByText("acme/platform")).toBeTruthy()
  rtl.fireEvent.click(head.getByRole("button", { name: "Show the task list" }))
  expect(onOpen).toHaveBeenCalledTimes(1)
  for (const name of ["Conversation", "Terminal", "Files"])
    expect(view.getByText(name)).toBeTruthy()
  expect(view.queryByText("Feedback")).toBeNull()
})

test("with no step in the address the status names the task, never an internal word", () => {
  const view = rtl.render(<TaskLoading title="Rename the export" error={null} />)
  expect(view.getByRole("status").textContent).toBe("Opening the task")
  expect(view.getByTestId("task-loading").textContent).not.toMatch(/Reading|Loading/)
})

test("a failed read is announced in one card and can be retried immediately", () => {
  const retry = mock(() => {})
  const home = mock(() => {})
  const view = rtl.render(
    <TaskLoading error={new Error("The task read timed out.")} onRetry={retry} onHome={home} />,
  )
  const card = view.getByRole("alert")
  expect(card.textContent).toContain("This task didn't open")
  expect(card.textContent).toContain("The task read timed out.")
  expect(view.getByTestId("task-loading").getAttribute("aria-busy")).toBe("false")
  rtl.fireEvent.click(view.getByRole("button", { name: "Try again" }))
  expect(retry).toHaveBeenCalledTimes(1)
  rtl.fireEvent.click(view.getByRole("button", { name: "Home" }))
  expect(home).toHaveBeenCalledTimes(1)
})
