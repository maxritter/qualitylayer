// A task started from the person's existing plan in the App: it starts at Plan, and the Plan page and
// Files end with the original, read-only.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { OriginalLine } = await import("../../src/ui/steps/stop/StopLines.tsx")
const { demoTask } = await import("../../src/ui/demo/task/index.ts")
const { loadTaskBars } = await import("../helpers/task-bars.tsx")
const TaskBars = await loadTaskBars()

afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))

const adopted = () => ({
  ...demoTask("plan-approve"),
  original: { file: "original-plan.md", sha256: "3f9c1a7e0b64d2c58e11", intact: true },
})

test("the Plan page shows the original read-only", async () => {
  const task = adopted() as never
  const doc = mock(async () => ({
    name: "original-plan.md",
    markdown: "# Plan\r\n- keep me\r\n",
    validation: { valid: true, doc: "original-plan.md", errors: [] },
  }))
  rtl.render(<OriginalLine task={task} agreement="" api={{ doc } as never} />, {
    wrapper: TaskBars,
  })
  rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Your original plan" }))
  const original = await rtl.screen.findByTestId("original-plan")
  expect(original.textContent).toContain("original-plan.md")
  await rtl.waitFor(() =>
    expect(rtl.screen.getByLabelText("Full text of original-plan.md").textContent).toBe(
      "# Plan\r\n- keep me\r\n",
    ),
  )
  expect(doc).toHaveBeenCalledWith(
    (task as { id: string }).id,
    "original-plan.md",
    expect.anything(),
  )
})

test("a source-line jump marks the cited lines of the original and moves focus into it", async () => {
  const { OriginalPlan } = await import("../../src/ui/adoption/AdoptedPages.tsx")
  const task = adopted() as never
  const doc = mock(async () => ({
    name: "original-plan.md",
    markdown: "# Plan\n\n## Acceptance\n- 429 over the limit\n- headers on every response\n",
    validation: { valid: true, doc: "original-plan.md", errors: [] },
  }))
  rtl.render(
    <OriginalPlan
      task={task}
      api={{ doc } as never}
      agreement={
        "## Done means\n\n1. **A key over its limit gets 429** in seconds. Source: original-plan.md, lines 4–5.\n"
      }
    />,
  )
  const jump = await rtl.screen.findByRole("button", { name: "Show lines 4–5 of your plan" })
  expect(rtl.screen.getByText("A key over its limit gets 429")).toBeTruthy()
  rtl.fireEvent.click(jump)
  const region = rtl.screen.getByLabelText("Full text of original-plan.md")
  await rtl.waitFor(() => expect(document.activeElement).toBe(region))
  const marked = [...region.querySelectorAll(".q-original-line.on")].map((el) =>
    el.getAttribute("data-line"),
  )
  expect(marked).toEqual(["4", "5"])
})

test("Files lists the original, read-only, after the Plan", async () => {
  const { FilesTab } = await import("../../src/ui/docs/FilesTab.tsx")
  const { taskFiles } = await import("../../src/core/docs/names.ts")
  const open = mock()
  const task = {
    ...adopted(),
    files: taskFiles("fixture", "task", "feature", (role) => role === "plan"),
  } as never
  const view = rtl.render(
    <FilesTab task={task} view="01-plan.md" onOpen={open} artifacts={<p>Task artifacts</p>} />,
  )
  const rows = [...view.container.querySelectorAll("[data-testid='document-row']")]
  expect(rows.map((r) => r.getAttribute("data-step"))).toContain("plan")
  expect(view.queryByText("not run")).toBeNull()
  rtl.fireEvent.click(
    view.getByRole("button", { name: "Original plan original-plan.md, read-only" }),
  )
  expect(open).toHaveBeenCalledWith("original-plan.md")
})

test("HTML originals open on demand as pages in the artifact sandbox", async () => {
  const { OriginalPlan } = await import("../../src/ui/adoption/AdoptedPages.tsx")
  const task = adopted()
  task.original.file = "original-plan.html"
  const doc = mock(async () => ({ markdown: "<h1>Billing</h1>" }))
  rtl.render(<OriginalPlan task={task as never} api={{ doc } as never} />)
  expect(doc).not.toHaveBeenCalled()
  rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Open original plan" }))
  const frame = await rtl.screen.findByTitle("Original plan")
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts")
  expect(frame.getAttribute("srcdoc")).toContain("Billing")
  expect(frame.getAttribute("srcdoc")).toContain("default-src 'none'")
  rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Close fullscreen" }))
})
