// The Plan's artifact preview dialog (decisions 15.5.2, row 6): Annotate points as Feedback does on an
// artifact page, and the same quick field opens at the place inside the dialog; no tray.

import { afterAll, afterEach, expect, test } from "bun:test"
import { createRef } from "react"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { ArtifactPreviewDialog } = await import("../../src/ui/artifact/ArtifactPreviewDialog.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

test("Annotate opens the quick field at the chosen place inside the dialog, with no tray", async () => {
  const asked: string[] = []
  const view = rtl.render(
    <ArtifactPreviewDialog
      open
      close={() => {}}
      name="Billing mode"
      file="artifacts/billing.html"
      html="<html><body><button id='pay'>Pay</button></body></html>"
      width={800}
      layout={{ width: 800, height: 600, parts: [] }}
      onOpen={null}
      ask={{
        task: "pay~billing",
        agentName: "Claude Code",
        mark: (file, title, mark) => {
          asked.push(`${file} ${title} ${mark.path?.join(" › ")}`)
          return {
            kind: "artifact",
            place: `${title} › ${mark.path?.at(-1)}`,
            quote: mark.quote,
            at: { x: 20, y: 40 },
            path: mark.path,
            ...(mark.controls ? { onAddPlace: mark.controls.add, id: mark.controls.id } : {}),
            context: async () => {
              throw new Error("unused")
            },
          }
        },
      }}
      initialAnnotate
      returnFocus={createRef<HTMLElement>()}
    />,
  )
  expect(view.queryByTestId("annotate-tray")).toBeNull()
  expect(view.getByTestId("annotate-mode-arm").getAttribute("aria-pressed")).toBe("true")
  const frame = view.getByTestId("artifact-page-frame") as HTMLIFrameElement
  await rtl.act(async () => {
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: "null",
        data: {
          type: "ql:artifact",
          kind: "mark",
          mark: "element",
          x: 10,
          y: 10,
          width: 60,
          height: 30,
          quote: "Pay",
          path: ["Main", "Button · Pay"],
          place: 1,
          boxes: [{ x: 10, y: 10, width: 60, height: 30 }],
        },
        source: frame.contentWindow,
      }),
    )
  })
  expect(asked).toEqual(["artifacts/billing.html Billing mode Main › Button · Pay"])
  const field = await rtl.waitFor(() => view.getByTestId("quick-ask"))
  expect(view.getByTestId("artifact-preview-overlay").contains(field)).toBe(true)
  expect(field.textContent).toContain("Button · Pay")
  // The bar's hint says what a click does now.
  expect(view.getByText("Shift-click adds a place · Esc clears")).toBeTruthy()
})
