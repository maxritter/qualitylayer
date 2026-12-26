import { afterAll, afterEach, expect, test } from "bun:test"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { ArtifactPage } = await import("../../src/ui/artifact/ArtifactPage.tsx")
const { readBridge } = await import("../../src/ui/artifact/ArtifactPageFrame.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))
test("only this sandbox can report a bounded runtime failure; reload keeps the viewer mounted", async () => {
  const props = {
    title: "Broken artifact",
    artifact: null,
    html: "<html><body>Fixture</body></html>",
    comments: [],
    back: { label: "Artifacts", onClick: () => {} },
    onComment: async () => true,
    onPin: () => {},
    onOpenBrowser: () => {},
    fullScreen: false,
    onFullScreen: () => {},
  }
  const view = rtl.render(<ArtifactPage {...props} />),
    frame = view.getByTestId("artifact-page-frame") as HTMLIFrameElement
  const error = { type: "ql:artifact", kind: "runtime-error", message: "Fixture StepStrip failed" }
  window.dispatchEvent(new MessageEvent("message", { origin: "null", data: error, source: window }))
  expect(view.queryByRole("alert")).toBeNull()
  await rtl.act(async () => {
    window.dispatchEvent(
      new MessageEvent("message", { origin: "null", data: error, source: frame.contentWindow }),
    )
  })
  await rtl.waitFor(() =>
    expect(view.getByRole("alert").textContent).toContain("Fixture StepStrip failed"),
  )
  rtl.fireEvent.click(view.getByRole("button", { name: "Reload artifact" }))
  expect(view.queryByRole("alert")).toBeNull()
  expect(view.getByTestId("artifact-page-frame")).not.toBe(frame)
  expect(
    readBridge({ type: "ql:artifact", kind: "runtime-error", message: "x".repeat(1000) }),
  ).toEqual({ kind: "runtime-error", message: "x".repeat(600) })
  expect(readBridge({ type: "ql:artifact", kind: "runtime-error", message: {} })).toBeNull()
})
