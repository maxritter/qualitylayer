import { afterAll, afterEach, expect, test } from "bun:test"
import { useState } from "react"
import type { CanvasPoint, CanvasRequest } from "../../src/core/artifact/canvas-assignment-types.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { CanvasDraftChips } = await import(
  "../../src/ui/agent-window/conversation/CanvasDraftChips.tsx"
)
const { useCanvasFollow } = await import("../../src/ui/artifact/canvas/use-canvas-follow.ts")
const address = { scope: "project" as const, owner: "booking", file: "docs/artifacts/visits.html" }
const sourceRevision = "a".repeat(64)

const request: CanvasRequest = {
  ...address,
  layoutRevision: "0",
  targets: [
    { frame: "main", element: "next", source: "original", sourceRevision, label: "Next button" },
    { frame: "extra", source: "original", sourceRevision, label: "Confirmation" },
  ],
  references: [{ frame: "image", label: "Reference photo" }],
}

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

test("removing each canvas chip changes the outgoing attachment without changing the selection", () => {
  function Editor() {
    const [canvas, setCanvas] = useState(request)
    return (
      <>
        <CanvasDraftChips canvas={canvas} onChange={setCanvas} />
        <output>{canvas.targets.map(({ frame }) => frame).join(",")}</output>
      </>
    )
  }
  const view = rtl.render(<Editor />)
  const remove = (label: string) =>
    rtl.fireEvent.click(view.getByRole("button", { name: `Remove ${label} from this request` }))
  remove("Next button")
  expect(view.getByText("extra", { selector: "output" })).toBeDefined()
  remove("Reference photo")
  expect(view.getByRole("button", { name: "Remove Confirmation from this request" })).toBeDefined()
  remove("Confirmation")
  expect(view.queryByRole("group", { name: "Canvas targets and references" })).toBeNull()
  expect(request.targets.map(({ frame }) => frame)).toEqual(["main", "extra"])
})

const location = (sequence: number, frame: string): CanvasPoint => ({
  ...address,
  generation: 1,
  sequence,
  at: 100 + sequence,
  sourceRevision,
  frame,
})

test("Follow reacts only to new points after opt-in and Escape or recipient changes cancel it", () => {
  const visited: string[] = []
  function Canvas({ point, recipient = "owner" }: { point: CanvasPoint; recipient?: string }) {
    const follow = useCanvasFollow({
      address,
      point,
      recipient,
      select: (frame) => visited.push(frame),
    })
    return (
      <button type="button" onClick={follow.following ? follow.cancel : follow.start}>
        {follow.following ? "Stop following" : "Follow agent"}
      </button>
    )
  }
  const view = rtl.render(<Canvas point={location(1, "old")} />)
  expect(visited).toEqual([])
  rtl.fireEvent.click(view.getByRole("button", { name: "Follow agent" }))
  expect(visited).toEqual([])
  view.rerender(<Canvas point={{ ...location(2, "unrelated"), owner: "foreign" }} />)
  view.rerender(<Canvas point={location(3, "current")} />)
  expect(visited).toEqual(["current"])
  rtl.fireEvent.keyDown(window, { key: "Escape" })
  view.rerender(<Canvas point={location(4, "after Escape")} />)
  expect(visited).toEqual(["current"])
  rtl.fireEvent.click(view.getByRole("button", { name: "Follow agent" }))
  view.rerender(<Canvas point={location(5, "second recipient")} recipient="other" />)
  expect(view.getByRole("button", { name: "Follow agent" })).toBeDefined()
  expect(visited).toEqual(["current"])
})
