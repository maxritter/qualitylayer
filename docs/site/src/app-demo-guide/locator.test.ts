// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest"
import { roleOf } from "./dom.ts"
import { page } from "./locator.ts"

beforeEach(() => {
  // happy-dom lays nothing out: an element without `hidden` counts as drawn.
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (this: Element) {
    return (this.closest("[hidden]") ? [] : [{}]) as unknown as DOMRectList
  })
  Element.prototype.scrollIntoView = () => {}
  document.elementFromPoint = () => null
})

it("gives an element named like something every object has no role", () => {
  const roles = ["constructor", "button"].map((tag) => roleOf(document.createElement(tag)))
  expect(roles).toEqual([null, "button"])
})

it("says whether the first match shows, without waiting", async () => {
  document.body.innerHTML = `<p data-testid="a">A</p><p data-testid="b" hidden>B</p>`
  expect(await page.getByTestId("a").isVisible()).toBe(true)
  expect(await page.getByTestId("b").isVisible()).toBe(false)
  expect(await page.getByTestId("none").isVisible()).toBe(false)
})

it("finds a named section as a region, and only a named one", async () => {
  document.body.innerHTML = `<section aria-label="Diagrams">x</section><section>y</section>`
  expect(await page.getByRole("region").count()).toBe(1)
  expect(await page.getByRole("region", { name: "Diagrams", exact: true }).count()).toBe(1)
})

it("selects the paragraph under three clicks before the mouse comes up", async () => {
  document.body.innerHTML = `<p>Bill API customers for usage</p>`
  let marked = ""
  document.addEventListener("mouseup", () => (marked = String(window.getSelection())), { once: true })
  await page.locator("p").first().click({ clickCount: 3 })
  expect(marked).toBe("Bill API customers for usage")
})
