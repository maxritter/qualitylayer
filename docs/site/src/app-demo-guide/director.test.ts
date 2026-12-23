// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest"
import { drawnPart } from "../../tools/demo/story.mjs"
import { createDirector } from "./director.ts"
import { page } from "./locator.ts"

const spot = vi.fn()

beforeEach(() => {
  spot.mockClear()
  // happy-dom lays nothing out: `data-box` says which elements have a size of their own.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const size = this.hasAttribute("data-box") ? 100 : 0
    return { width: size, height: size, top: 0, left: 0 } as DOMRect
  })
  Element.prototype.scrollIntoView = () => {}
  Object.assign(window, { __demo: { spot } })
})

const director = createDirector({
  fast: false,
  onNavigate: async () => {},
  showPage: () => {},
  avoidElement: () => {},
})

it("rings what a line without a size of its own opens", async () => {
  document.body.innerHTML = `<details data-testid="line" open><summary data-box>Decided with you</summary><div data-box id="panel"></div></details>`
  await director.focus(page.getByTestId("line"))
  expect(spot).toHaveBeenCalledWith(document.getElementById("panel"))
})

it("waits until the opened part is drawn", async () => {
  document.body.innerHTML = `<details data-testid="line" open><summary data-box>Screens</summary><div id="panel"></div></details>`
  setTimeout(() => document.getElementById("panel")?.setAttribute("data-box", ""), 80)
  await director.focus(page.getByTestId("line"))
  expect(spot).toHaveBeenCalledWith(document.getElementById("panel"))
})

it("rings the button of a closed line, and an element with a size as it is", () => {
  document.body.innerHTML = `<details><summary data-box>Closed</summary></details><section data-box></section>`
  const [line, section] = [...document.body.children] as [Element, Element]
  expect(drawnPart(line)).toBe(line.firstElementChild)
  expect(drawnPart(section)).toBe(section)
})
