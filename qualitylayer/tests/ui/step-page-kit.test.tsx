import { afterAll, afterEach, expect, test } from "bun:test"
import { FileTextIcon } from "lucide-react"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { GalleryTabs } = await import("../../src/ui/step-page/kit/GalleryTabs.tsx")
const { PictureViewer, groupByRun } = await import("../../src/ui/step-page/kit/PictureViewer.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const tab = (id: string, label = id) => ({
  id,
  icon: <FileTextIcon aria-hidden="true" />,
  label,
  panel: <p>{`panel ${id}`}</p>,
})
const visible = (view: ReturnType<typeof rtl.render>) =>
  [...view.container.querySelectorAll<HTMLElement>('[role="tabpanel"]')]
    .filter((panel) => !panel.hidden)
    .map((panel) => panel.textContent)

test("tabs switch by click, one panel at a time", () => {
  const view = rtl.render(<GalleryTabs label="Diagrams" tabs={[tab("a"), tab("b"), tab("c")]} />)
  expect(view.getAllByRole("tab")).toHaveLength(3)
  expect(view.getByRole("tab", { name: "a" }).getAttribute("aria-selected")).toBe("true")
  expect(visible(view)).toEqual(["panel a"])
  rtl.fireEvent.click(view.getByRole("tab", { name: "c" }))
  expect(visible(view)).toEqual(["panel c"])
  expect(view.getByRole("tab", { name: "c" }).getAttribute("aria-selected")).toBe("true")
  // A panel stays mounted once shown, so its diagram keeps its size.
  expect(view.container.querySelectorAll('[role="tabpanel"]')).toHaveLength(2)
})

test("one item stands alone, without a tab row, and a replaced one shows at once", () => {
  const view = rtl.render(<GalleryTabs label="Screens" tabs={[tab("old-capture")]} />)
  expect(view.queryByRole("tablist")).toBeNull()
  view.rerender(<GalleryTabs label="Screens" tabs={[tab("new-capture")]} />)
  expect(view.getByRole("region", { name: "Screens: new-capture" }).textContent).toBe(
    "panel new-capture",
  )
})

test("arrow keys move between tabs with a roving tabindex", () => {
  const view = rtl.render(<GalleryTabs label="Screens" tabs={[tab("a"), tab("b"), tab("c")]} />)
  const a = view.getByRole("tab", { name: "a" })
  const b = view.getByRole("tab", { name: "b" })
  expect([a.tabIndex, b.tabIndex]).toEqual([0, -1])
  a.focus()
  rtl.fireEvent.keyDown(a, { key: "ArrowRight" })
  expect(visible(view)).toEqual(["panel b"])
  expect(document.activeElement).toBe(b)
  expect([a.tabIndex, b.tabIndex]).toEqual([-1, 0])
  rtl.fireEvent.keyDown(b, { key: "ArrowLeft" })
  rtl.fireEvent.keyDown(a, { key: "ArrowLeft" })
  expect(visible(view)).toEqual(["panel c"])
  rtl.fireEvent.keyDown(view.getByRole("tab", { name: "c" }), { key: "Home" })
  expect(visible(view)).toEqual(["panel a"])
})

test("three tabs and a fourth: four tabs add a More tab that lists the rest", async () => {
  const three = rtl.render(<GalleryTabs label="Diagrams" tabs={[tab("a"), tab("b"), tab("c")]} />)
  expect(three.queryByRole("tab", { name: /More/ })).toBeNull()
  three.unmount()
  const view = rtl.render(
    <GalleryTabs
      label="Acceptance test"
      tabs={[tab("a"), tab("b"), tab("c"), tab("d"), tab("e")]}
    />,
  )
  expect(view.getAllByRole("tab").map((node) => node.textContent)).toEqual(["a", "b", "c", "More"])
  const more = view.getByRole("tab", { name: /More/ })
  rtl.fireEvent.click(more)
  const item = await rtl.screen.findByRole("menuitem", { name: "e" })
  expect(rtl.screen.getAllByRole("menuitem").map((node) => node.textContent)).toEqual(["d", "e"])
  rtl.fireEvent.click(item)
  await rtl.waitFor(() => expect(visible(view)).toEqual(["panel e"]))
  expect(view.getByRole("tab", { name: /More/ }).getAttribute("aria-selected")).toBe("true")
  expect(view.getByRole("tab", { name: "a" }).getAttribute("aria-selected")).toBe("false")
})

const shot = (n: number, run: string, runLabel: string, mode: "scripted" | "real-session") => ({
  src: `data:image/png;base64,${n}`,
  caption: `Picture ${n}`,
  run,
  runLabel,
  mode,
})
const pictures = [
  shot(1, "r1", "First review", "scripted"),
  shot(2, "r1", "First review", "scripted"),
  shot(3, "r2", "Second review", "real-session"),
]

test("runs group with the latest first and keep their pictures in order", () => {
  expect(groupByRun(pictures).map((group) => [group.label, group.items.map((i) => i.at)])).toEqual([
    ["Second review", [2]],
    ["First review", [0, 1]],
  ])
})

test("the viewer steps through pictures, toggles actual size, says the run's mode and returns focus", async () => {
  const view = rtl.render(<PictureViewer pictures={pictures} />)
  const trigger = view.getByRole("button", { name: "Open picture: Picture 1" })
  trigger.focus()
  rtl.fireEvent.click(trigger)
  const dialog = await rtl.screen.findByRole("dialog", { name: "Picture: Picture 1" })
  const within = rtl.within(dialog)
  expect(dialog.textContent).toContain("scripted run · 1 of 3")
  expect(within.getByRole("button", { name: "Previous" }).hasAttribute("disabled")).toBe(true)
  rtl.fireEvent.click(within.getByRole("button", { name: "Next" }))
  expect(dialog.textContent).toContain("Picture 2")
  rtl.fireEvent.keyDown(dialog, { key: "ArrowRight" })
  expect(dialog.textContent).toContain("real agent session · 3 of 3")
  expect(within.getByRole("button", { name: "Next" }).hasAttribute("disabled")).toBe(true)
  rtl.fireEvent.click(within.getByRole("button", { name: "Actual size" }))
  expect(dialog.querySelector('[data-actual="true"]')).not.toBeNull()
  rtl.fireEvent.click(within.getByRole("button", { name: "Fit picture" }))
  expect(dialog.querySelector('[data-actual="false"]')).not.toBeNull()
  rtl.fireEvent.keyDown(dialog, { key: "Escape" })
  await rtl.waitFor(() => expect(rtl.screen.queryByRole("dialog")).toBeNull())
  await rtl.waitFor(() => expect(document.activeElement).toBe(trigger))
})

test("All pictures lists the runs latest first and opens the picked picture", async () => {
  const view = rtl.render(<PictureViewer pictures={pictures} />)
  rtl.fireEvent.click(view.getByRole("button", { name: "Open picture: Picture 1" }))
  const dialog = await rtl.screen.findByRole("dialog")
  rtl.fireEvent.click(rtl.within(dialog).getByRole("button", { name: "All pictures" }))
  const index = await rtl.within(dialog).findByTestId("picture-index")
  expect([...index.querySelectorAll("h3")].map((h) => h.textContent)).toEqual([
    "Second review · 1",
    "First review · 2",
  ])
  rtl.fireEvent.click(rtl.within(index).getByRole("button", { name: "Open Picture 2" }))
  await rtl.waitFor(() => expect(dialog.textContent).toContain("2 of 3"))
  expect(rtl.within(dialog).queryByTestId("picture-index")).toBeNull()
})

test("a large set draws a short strip and pages the index instead of drawing every picture", async () => {
  const many = Array.from({ length: 187 }, (_, n) => shot(n, "r1", "Only run", "real-session"))
  const view = rtl.render(<PictureViewer pictures={many} />)
  expect(view.container.querySelectorAll(".pv-thumb")).toHaveLength(8)
  rtl.fireEvent.click(view.getByRole("button", { name: "Open all 187 pictures" }))
  const dialog = await rtl.screen.findByRole("dialog")
  const index = await rtl.within(dialog).findByTestId("picture-index")
  expect(index.querySelectorAll(".pv-thumb")).toHaveLength(48)
  rtl.fireEvent.click(rtl.within(index).getByRole("button", { name: /Show more · 139/ }))
  expect(index.querySelectorAll(".pv-thumb")).toHaveLength(96)
})
