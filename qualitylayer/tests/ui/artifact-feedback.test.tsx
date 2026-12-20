// Deliberate feedback on an artifact (App Model artifact-feedback.html): marks reach the quick field only
// after the Feedback button arms one, Escape leaves with focus back on the button, and selected words
// offer a chip. The bridge's own handling of real clicks, drags and keys runs in Chrome
// (tests/e2e/artifact-feedback.e2e.ts).

import { afterAll, afterEach, expect, test } from "bun:test"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { ArtifactPage } = await import("../../src/ui/artifact/ArtifactPage.tsx")
type ArtifactPageMark = import("../../src/ui/artifact/ArtifactPage.tsx").ArtifactPageMark
type ArtifactMarkControls =
  import("../../src/ui/artifact/use-artifact-selection.ts").ArtifactMarkControls
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

function setup() {
  const marks: { mark: string; quote: string }[] = []
  const view = rtl.render(
    <ArtifactPage
      title="Pricing page"
      artifact={null}
      html="<html><body><p>Prices include VAT</p></body></html>"
      back={{ label: "Artifacts", onClick: () => {} }}
      onOpenBrowser={() => {}}
      fullScreen={false}
      onFullScreen={() => {}}
      onMark={(mark) => marks.push({ mark: mark.mark, quote: mark.quote })}
    />,
  )
  const frame = view.getByTestId("artifact-page-frame") as HTMLIFrameElement
  const told: Record<string, unknown>[] = []
  const win = frame.contentWindow as Window
  win.postMessage = ((data: Record<string, unknown>) => told.push(data)) as Window["postMessage"]
  const say = (data: Record<string, unknown>, source: MessageEventSource | null = win) =>
    rtl.act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", { data: { type: "ql:artifact", ...data }, source }),
      )
    })
  const button = () => view.getByTestId("artifact-feedback")
  return { view, marks, told, say, button }
}

const spot = { kind: "mark", mark: "spot", x: 40, y: 60, quote: "Choose Pro", boxes: [] }

test("a mark is heard only while Feedback is armed, and Feedback stays on to point again", async () => {
  const { view, marks, told, say, button } = setup()
  expect(button().getAttribute("aria-pressed")).toBe("false")
  await say(spot)
  expect(marks).toEqual([])

  rtl.fireEvent.click(button())
  expect(button().getAttribute("aria-pressed")).toBe("true")
  expect(view.getByTestId("artifact-feedback-hint").textContent).toContain(
    "Click an element or drag an area",
  )
  await rtl.waitFor(() =>
    expect(told.at(-1)).toMatchObject({ kind: "mode", mark: true, armed: true, select: true }),
  )
  // Another window cannot mark, even while armed.
  await say(spot, window)
  expect(marks).toEqual([])
  await say(spot)
  expect(marks).toEqual([{ mark: "spot", quote: "Choose Pro" }])
  // Select mode: Feedback stays on, so the next click chooses again or Shift-click adds.
  expect(button().getAttribute("aria-pressed")).toBe("true")
  expect(view.getByTestId("artifact-feedback-hint").textContent).toContain(
    "Shift-click adds a place",
  )
})

test("Escape from the page or the hint's Esc leaves Feedback and returns focus to the button", async () => {
  const { view, say, button } = setup()
  rtl.fireEvent.click(button())
  await say({ kind: "key", key: "Escape" })
  expect(button().getAttribute("aria-pressed")).toBe("false")
  expect(document.activeElement).toBe(button())

  rtl.fireEvent.click(button())
  rtl.fireEvent.click(view.getByRole("button", { name: "Cancel feedback" }))
  expect(button().getAttribute("aria-pressed")).toBe("false")
  expect(document.activeElement).toBe(button())

  rtl.fireEvent.click(button())
  rtl.fireEvent.keyDown(window, { key: "Escape" })
  expect(button().getAttribute("aria-pressed")).toBe("false")
})

test("selected words offer a chip; only choosing it marks them", async () => {
  const { view, marks, say } = setup()
  await say({
    kind: "selection",
    quote: "Prices include VAT",
    x: 4,
    y: 8,
    boxes: [{ x: 4, y: 8, width: 120, height: 18 }],
  })
  const chip = await rtl.waitFor(() => view.getByTestId("artifact-feedback-chip"))
  expect(marks).toEqual([])
  rtl.fireEvent.click(chip)
  expect(marks).toEqual([{ mark: "text", quote: "Prices include VAT" }])
  expect(view.queryByTestId("artifact-feedback-chip")).toBeNull()

  await say({
    kind: "selection",
    quote: "Prices include VAT",
    x: 4,
    y: 8,
    boxes: [{ x: 4, y: 8, width: 120, height: 18 }],
  })
  await rtl.waitFor(() => view.getByTestId("artifact-feedback-chip"))
  await say({ kind: "selection", quote: "" })
  expect(view.queryByTestId("artifact-feedback-chip")).toBeNull()
})

test("a read-only artifact has no Feedback button and hears no marks", async () => {
  const marks: unknown[] = []
  const view = rtl.render(
    <ArtifactPage
      title="Pricing page"
      artifact={null}
      html="<html><body>x</body></html>"
      back={{ label: "Artifacts", onClick: () => {} }}
      onOpenBrowser={() => {}}
      fullScreen={false}
      onFullScreen={() => {}}
      readOnly
      onMark={(mark) => marks.push(mark)}
    />,
  )
  expect(view.queryByTestId("artifact-feedback")).toBeNull()
  expect(view.getByTestId("export-trigger")).toBeTruthy()
})

const element = (place: number, name: string, extra: Record<string, unknown> = {}) => ({
  kind: "mark",
  mark: "element",
  x: 10 * place,
  y: 20,
  width: 120,
  height: 30,
  quote: name,
  path: ["Card form", name],
  place,
  boxes: [{ x: 10, y: 20, width: 120, height: 30 }],
  ...extra,
})

function selecting() {
  type Seen = ArtifactPageMark & { controls?: ArtifactMarkControls }
  const seen: Seen[] = []
  const unmarked: number[] = []
  const view = rtl.render(
    <ArtifactPage
      title="Checkout"
      artifact={null}
      html="<html><body><button>Pay</button></body></html>"
      back={{ label: "Artifacts", onClick: () => {} }}
      onOpenBrowser={() => {}}
      fullScreen={false}
      onFullScreen={() => {}}
      onMark={(mark) => seen.push(mark)}
      onUnmark={() => unmarked.push(1)}
    />,
  )
  const frame = view.getByTestId("artifact-page-frame") as HTMLIFrameElement
  const told: Record<string, unknown>[] = []
  const win = frame.contentWindow as Window
  win.postMessage = ((data: Record<string, unknown>) => told.push(data)) as Window["postMessage"]
  const say = (data: Record<string, unknown>) =>
    rtl.act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", { data: { type: "ql:artifact", ...data }, source: win }),
      )
    })
  rtl.fireEvent.click(view.getByTestId("artifact-feedback"))
  return { view, seen, unmarked, told, say }
}

test("Shift-click adds numbered places, a path part widens one, × drops one, Escape clears then leaves", async () => {
  const { view, seen, unmarked, told, say } = selecting()
  await say(element(1, "Button · Pay €29"))
  expect(seen.at(-1)?.controls?.places).toHaveLength(1)
  const first = seen.at(-1)?.controls?.id
  // The page outlines the chosen place.
  await rtl.waitFor(() =>
    expect(told.findLast((m) => m.kind === "mode")?.pins).toEqual([
      expect.objectContaining({ kind: "select", num: 1, x: 10, y: 20 }),
    ]),
  )

  await say(element(2, "Field · Card number", { add: true }))
  const two = seen.at(-1)?.controls
  expect(two?.places.map((p) => p.quote)).toEqual(["Button · Pay €29", "Field · Card number"])
  // One selection: an open field keeps its words while places are added.
  expect(two?.id).toBe(first)
  expect(view.getByTestId("artifact-feedback-hint").textContent).toContain("2 places")

  rtl.act(() => two?.widen?.(0))
  expect(told.at(-1)).toMatchObject({ kind: "widen", place: 2, depth: 0 })
  await say(element(2, "Card form", { replace: 2, path: ["Card form"] }))
  expect(seen.at(-1)?.controls?.places.map((p) => p.quote)).toEqual([
    "Button · Pay €29",
    "Card form",
  ])

  rtl.act(() => seen.at(-1)?.controls?.remove(0))
  expect(told).toContainEqual(expect.objectContaining({ kind: "drop", place: 1 }))
  expect(seen.at(-1)?.controls?.places.map((p) => p.quote)).toEqual(["Card form"])

  // The first Escape clears the places and closes the field; Feedback stays on.
  await say({ kind: "key", key: "Escape" })
  expect(unmarked).toHaveLength(1)
  expect(told.some((m) => m.kind === "clear")).toBe(true)
  const button = view.getByTestId("artifact-feedback")
  expect(button.getAttribute("aria-pressed")).toBe("true")
  // The second leaves Feedback.
  await say({ kind: "key", key: "Escape" })
  expect(button.getAttribute("aria-pressed")).toBe("false")
})

test("leaving the page with places chosen closes their field and drops the words kept for it", async () => {
  const { keepDraft, takeDraft } = await import("../../src/ui/quick-ask/store.ts")
  const { view, unmarked, say } = selecting()
  await say(element(1, "Button · Pay €29"))
  keepDraft("Make it bigger", [])
  view.unmount()
  expect(unmarked).toHaveLength(1)
  expect(takeDraft()).toBeNull()
})

test("the + button tells the page the next click adds a place", async () => {
  const { seen, told, say } = selecting()
  await say(element(1, "Button · Pay €29"))
  rtl.act(() => seen.at(-1)?.controls?.add?.())
  expect(told.at(-1)).toMatchObject({ kind: "add" })
})

test("sent places stay as numbered pins until the agent's revision lands", async () => {
  const { view, seen, told, say } = selecting()
  await say(element(1, "Button · Pay €29"))
  const controls = seen.at(-1)?.controls
  // While the words travel, the places and Feedback stay; once they arrive Feedback leaves, the
  // field's closing clears the places, and the outline turns into a pending pin.
  rtl.act(() => controls?.sending())
  expect(view.getByTestId("artifact-feedback").getAttribute("aria-pressed")).toBe("true")
  rtl.act(() => {
    controls?.settled("sent")
    controls?.closed()
  })
  expect(view.getByTestId("artifact-feedback").getAttribute("aria-pressed")).toBe("false")
  await rtl.waitFor(() =>
    expect(told.findLast((m) => m.kind === "mode")?.pins).toEqual([
      expect.objectContaining({ kind: "pending", num: 1 }),
    ]),
  )
  view.rerender(
    <ArtifactPage
      title="Checkout"
      artifact={null}
      html="<html><body><button>Pay €29 now</button></body></html>"
      back={{ label: "Artifacts", onClick: () => {} }}
      onOpenBrowser={() => {}}
      fullScreen={false}
      onFullScreen={() => {}}
      onMark={(mark) => seen.push(mark)}
    />,
  )
  const frame = view.getByTestId("artifact-page-frame") as HTMLIFrameElement
  const again: Record<string, unknown>[] = []
  ;(frame.contentWindow as Window).postMessage = ((data: Record<string, unknown>) =>
    again.push(data)) as Window["postMessage"]
  rtl.fireEvent.load(frame)
  await rtl.waitFor(() =>
    expect(again.findLast((m) => m.kind === "mode")?.pins).toEqual([
      expect.objectContaining({ kind: "pending", done: true }),
    ]),
  )
})

test("a send that fails keeps every place and Feedback; words only staged leave no pins", async () => {
  const { view, seen, told, say } = selecting()
  await say(element(1, "Button · Pay €29"))
  const controls = seen.at(-1)?.controls
  rtl.act(() => controls?.sending())
  rtl.act(() => controls?.settled("failed"))
  // Try again works on the same places: still chosen, still outlined, Feedback still on.
  expect(view.getByTestId("artifact-feedback").getAttribute("aria-pressed")).toBe("true")
  await rtl.waitFor(() =>
    expect(told.findLast((m) => m.kind === "mode")?.pins).toEqual([
      expect.objectContaining({ kind: "select", num: 1 }),
    ]),
  )
  expect(told.some((m) => m.kind === "clear")).toBe(false)
  rtl.act(() => controls?.sending())
  rtl.act(() => {
    controls?.settled("staged")
    controls?.closed()
  })
  expect(view.getByTestId("artifact-feedback").getAttribute("aria-pressed")).toBe("false")
  await rtl.waitFor(() => expect(told.findLast((m) => m.kind === "mode")?.pins).toEqual([]))
})

test("a page that declares states shows one strip; a tab shows that state and survives the mode", async () => {
  const { view, told, say } = selecting()
  await say({
    kind: "layout",
    size: { width: 1280, height: 800 },
    sections: [],
    states: ["Default", "Declined", "Paid"],
    state: "Default",
  })
  const strip = await view.findByRole("tablist", { name: "States of Checkout" })
  const tabs = rtl.within(strip).getAllByRole("tab")
  expect(tabs.map((tab) => tab.textContent)).toEqual(["Default", "Declined", "Paid"])
  expect(tabs[0]?.getAttribute("aria-selected")).toBe("true")
  rtl.fireEvent.click(tabs[2] as HTMLElement)
  // The page is told in its mode, so the state survives a reload of the same page.
  await rtl.waitFor(() =>
    expect(told.findLast((m) => m.kind === "mode")).toMatchObject({ state: "Paid" }),
  )
  expect(rtl.within(strip).getByRole("tab", { name: "Paid" }).getAttribute("aria-selected")).toBe(
    "true",
  )
  // Arrow keys move between states, as in any tab list.
  rtl.fireEvent.keyDown(rtl.within(strip).getByRole("tab", { name: "Paid" }), { key: "ArrowRight" })
  await rtl.waitFor(() =>
    expect(told.findLast((m) => m.kind === "mode")).toMatchObject({ state: "Default" }),
  )
})

test("a page without states shows no strip", async () => {
  const { view, say } = selecting()
  await say({ kind: "layout", size: { width: 1280, height: 800 }, sections: [] })
  expect(view.queryByTestId("artifact-states")).toBeNull()
})
