import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { detail, pendingGate } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { ApprovedOutside } = await import("../../src/ui/steps/implement/ApprovedOutside.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

test("the compact route shows the recorded size and copies the existing approved-build prompt", () => {
  const read = mock()
  const copy = mock(async () => true)
  const prompt = "Using QualityLayer, implement the approved plan for task fixture"
  const view = rtl.render(
    <ApprovedOutside
      task={detail({
        start: { where: "here", agent: "claude-code", compact: true, route: true },
        gate: { ...pendingGate("01-plan.md"), decision: "approved", decided: 120_000 },
        implementStart: {
          slices: 1,
          tasks: 2,
          agents: [{ agent: "other", name: "Other", prompt, advice: "" }],
          flowLine: "",
        },
      })}
      onRead={read}
      onCopy={copy}
    />,
  )
  expect(view.getByRole("heading", { name: "Compact, then build" })).toBeTruthy()
  expect(view.getByText(/Plan approved.*1 step, 2 tasks/)).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "Read the Plan" }))
  expect(read).toHaveBeenCalledTimes(1)
  const fold = view.getByText("Other ways to build").closest("details")
  if (!fold) throw new Error("Missing build alternatives disclosure")
  expect(fold.classList.contains("q-disc")).toBe(true)
  expect(fold.open).toBe(false)
  fold.open = true
  expect(view.getByText("Build without compacting")).toBeTruthy()
  expect(view.getByText(prompt)).toBeTruthy()
  rtl.fireEvent.click(view.getByText("Copy", { exact: true }))
  expect(copy).toHaveBeenCalledWith(prompt, "Build prompt copied")
})

test("the same-session route retains a usable fallback prompt without planned sizes", () => {
  const copy = mock(async () => true)
  const view = rtl.render(
    <ApprovedOutside
      task={detail({
        slug: "pending-build-fixture",
        start: { where: "here", agent: "codex", route: true },
      })}
      onRead={mock()}
      onCopy={copy}
    />,
  )
  expect(view.getByRole("heading", { name: "Building next in Codex" })).toBeTruthy()
  expect(view.getByText("Plan approved", { exact: true })).toBeTruthy()
  const fold = view.getByText("Other ways to build").closest("details")
  if (!fold) throw new Error("Missing build alternatives disclosure")
  fold.open = true
  expect(view.getByText("Compact first", { exact: true })).toBeTruthy()
  expect(view.getByText(/stop it before starting another session/)).toBeTruthy()
  expect(view.container.querySelector("code")?.textContent).toContain("pending-build-fixture")
  rtl.fireEvent.click(view.getByText("Copy", { exact: true }))
  expect(copy).toHaveBeenCalledTimes(1)
})
