import { expect, test } from "bun:test"
import type { CanvasDocument, Placement } from "../../src/core/artifact/canvas-types.ts"
import {
  elementsIn,
  openingFrame,
  sameView,
  viewed,
  viewLabel,
} from "../../src/ui/artifact/canvas/canvas-view.ts"

const frame = (id: string, extra: Partial<Placement> = {}): Placement => ({
  id,
  name: "Checkout",
  page: "Explore",
  source: "original",
  theme: "light",
  x: 0,
  y: 0,
  width: 800,
  height: 600,
  ...extra,
})
const doc = (...frames: Placement[]) => ({ frames }) as unknown as CanvasDocument
const failed = { state: "Failed", first: "Ready", theme: "dark" as const }

test("the page's own view opens in Focus's state and theme; a picked theme and other views stay", () => {
  const shown = viewed(
    doc(
      frame("main", { followsTheme: true }),
      frame("two", { section: "receipt" }),
      frame("three"),
    ),
    failed,
  )
  expect(shown.frames.map((f) => [f.state, f.theme])).toEqual([
    ["Failed", "dark"],
    [undefined, "light"],
    [undefined, "light"],
  ])
})

test("the canvas opens on the view with the picked state, else on the last selection", () => {
  const shown = viewed(doc(frame("main"), frame("two", { section: "receipt" })), failed)
  expect(openingFrame(shown, failed, "two")).toBe("main")
  expect(openingFrame(shown, { ...failed, state: "Ready" }, "two")).toBe("two")
})

test("a view names its state or section once", () => {
  expect(viewLabel({ name: "Failed", state: "Failed" })).toBe("Failed")
  expect(viewLabel({ name: "2 Payment", section: "payment" })).toBe("2 Payment")
  expect(viewLabel({ name: "Checkout", state: "Failed" }, "Retry")).toBe(
    "Checkout · Failed · Retry",
  )
  expect(viewLabel({ name: "Unfailed", state: "Failed" })).toBe("Unfailed · Failed")
  const cut = "A very long state name that nobody shoul"
  expect(viewLabel({ name: cut, state: cut })).toBe("A very long state name that nobody…")
})

test("controls of a state that is not shown are not offered", () => {
  const element = (id: string) => ({ id, tag: "p", text: id, editable: true })
  const screens = [
    { id: "", title: "Page", elements: [element("intro")] },
    { id: "ok", title: "Ready", state: "Ready", elements: [element("pay")] },
    { id: "bad", title: "Failed", state: "Failed", elements: [element("retry")] },
  ]
  const ids = (f: Placement) => elementsIn(screens, f).map((e) => e.id)
  expect(ids(frame("main", { state: "Failed" }))).toEqual(["intro", "retry"])
  expect(ids(frame("main"))).toEqual(["intro", "pay"])
  expect(ids(frame("main", { section: "bad" }))).toEqual(["retry"])
})

test("the whole page in its first state is the same view whether or not it names it", () => {
  expect(sameView(frame("a", { state: "Ready" }), frame("b"), "Ready")).toBe(true)
  expect(sameView(frame("a", { state: "Failed" }), frame("b"), "Ready")).toBe(false)
})
