// The page of a scheduled run: it leaves the App like any other page, its own scripts never run, and
// closing it gives the keyboard back to the button that opened it.

import { afterAll, afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import type { AutomationRun } from "../../src/factory-contracts.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { api } = await import("../../src/ui/api.ts")
const { ReportPage } = await import("../../src/ui/automations/ReportPage.tsx")
const { inertPage } = await import("../../src/ui/reader/ArtifactFrame.tsx")

const HTML =
  "<!doctype html><html><body><h1>One needs you</h1><p>Anna asked a question.</p></body></html>"
const run = {
  projectId: "pay",
  runId: "11111111-1111-4111-8111-111111111111",
  automationId: "open-pull-requests",
  updatedAt: Date.UTC(2026, 11, 23, 16, 40),
} as unknown as AutomationRun

let answered: ReturnType<typeof spyOn>
beforeEach(() => {
  answered = spyOn(globalThis, "fetch").mockImplementation((async () =>
    Response.json({ ok: true, html: HTML })) as unknown as typeof fetch)
})
afterEach(() => {
  rtl.cleanup()
  answered.mockRestore()
})
afterAll(() => unmountDom(rtl))

async function opened() {
  const view = rtl.render(<ReportPage run={run} />)
  const button = view.getByRole("button", { name: "Open report" })
  rtl.fireEvent.click(button)
  const dialog = await rtl.screen.findByRole("dialog")
  return { button, dialog, frame: dialog.querySelector("iframe") as HTMLIFrameElement }
}

test("Escape inside the report closes it, and the button that opened it has the focus again", async () => {
  const { button, frame } = await opened()
  rtl.act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: "null",
        source: frame.contentWindow,
        data: { type: "ql:artifact", kind: "key", key: "Escape" },
      }),
    )
  })
  await rtl.waitFor(() => expect(rtl.screen.queryByRole("dialog")).toBeNull())
  await rtl.waitFor(() => expect(document.activeElement).toBe(button))
})

test("a report offers the same ways out as every page, each kind of file and copy", async () => {
  const { dialog } = await opened()
  const inside = rtl.within(dialog)
  expect(await inside.findByRole("button", { name: "Copy document" })).toBeTruthy()
  const save = spyOn(api, "exportFile").mockRejectedValue(new Error("No browser here"))
  try {
    rtl.fireEvent.click(inside.getByTestId("share-trigger"))
    for (const name of [/^HTML/, /^PDF/, /^Images/, /^Markdown/])
      expect(await rtl.screen.findByRole("radio", { name })).toBeTruthy()
    rtl.fireEvent.click(rtl.screen.getByRole("radio", { name: /^PDF/ }))
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Export PDF" }))
    await rtl.waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      format: "pdf",
      pages: [{ html: HTML }],
    })
    // As HTML it is one file already, and nothing has to be asked.
    rtl.fireEvent.click(rtl.screen.getByRole("radio", { name: /^HTML/ }))
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Export HTML" }))
    expect(await rtl.screen.findByText("Download started")).toBeTruthy()
    expect(save).toHaveBeenCalledTimes(1)
  } finally {
    save.mockRestore()
  }
})

test("only the App's own line may run in an inert page", () => {
  const page = inertPage("<!doctype html><script>steal()</script>", "1-1-1-1-1")
  expect(page).toContain("script-src 'nonce-1-1-1-1-1'")
  expect(page).not.toContain("script-src 'unsafe-inline'")
  expect(page.match(/nonce="1-1-1-1-1"/g)).toHaveLength(1)
  expect(page.indexOf("Content-Security-Policy")).toBeLessThan(page.indexOf("steal()"))
})
