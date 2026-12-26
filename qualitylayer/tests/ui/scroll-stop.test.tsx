// A box is a stop for the keyboard exactly while it scrolls, whatever makes it start or stop.
import { afterAll, afterEach, beforeEach, expect, test } from "bun:test"
import { useRef, useState } from "react"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { layOutScroll } from "../helpers/scroll-layout.ts"

const rtl: Rtl = await mountDom()
const { ScrollPre, scrollStop, useScrollStop } = await import(
  "../../src/ui/components/ui/scroll-stop.tsx"
)

/** Reports when told to, for what it watches at that moment. */
class Sizes {
  static all = new Set<Sizes>()
  watched = new Set<Element>()
  constructor(readonly report: () => void) {
    Sizes.all.add(this)
  }
  observe(el: Element) {
    this.watched.add(el)
  }
  unobserve(el: Element) {
    this.watched.delete(el)
  }
  disconnect() {
    Sizes.all.delete(this)
  }
  static changed(el: Element) {
    for (const one of Sizes.all) if (one.watched.has(el)) one.report()
  }
}

beforeEach(() => {
  Sizes.all.clear()
  Object.assign(globalThis, { ResizeObserver: Sizes })
})
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const Region = ({ children }: { children?: React.ReactNode }) => (
  <section ref={scrollStop} className="box" aria-label="The log">
    {children}
  </section>
)

test("a box that shows everything is no stop; it becomes one when it is made smaller", () => {
  using box = layOutScroll(".box", { content: 200, shown: 200 })
  const view = rtl.render(<Region>words</Region>)
  const region = view.getByRole("region", { name: "The log" })
  expect(region.tabIndex).toBe(-1)
  box.resize({ shown: 120 })
  Sizes.changed(region)
  expect(region.tabIndex).toBe(0)
  box.resize({ shown: 200 })
  Sizes.changed(region)
  expect(region.tabIndex).toBe(-1)
})

test("a pixel of rounding is no overflow, and neither is content a box does not let scroll", () => {
  using box = layOutScroll(".box", { content: 201, shown: 200 })
  const view = rtl.render(<Region />)
  const region = view.getByRole("region")
  expect(region.tabIndex).toBe(-1)
  region.style.overflowY = "clip"
  box.resize({ content: 900 })
  Sizes.changed(region)
  expect(region.tabIndex).toBe(-1)
  region.style.overflowY = ""
  Sizes.changed(region)
  expect(region.tabIndex).toBe(0)
})

test("what grows inside a box, and what arrives later, is seen without the box changing size", async () => {
  using box = layOutScroll(".box", { content: 100, shown: 200 })
  const view = rtl.render(
    <Region>
      <p>first</p>
    </Region>,
  )
  const region = view.getByRole("region")
  box.resize({ content: 300 })
  Sizes.changed(view.getByText("first"))
  expect(region.tabIndex).toBe(0)
  box.resize({ content: 100 })
  Sizes.changed(region)
  view.rerender(
    <Region>
      <p>first</p>
      <p>second</p>
    </Region>,
  )
  await rtl.waitFor(() => {
    box.resize({ content: 300 })
    Sizes.changed(view.getByText("second"))
    expect(region.tabIndex).toBe(0)
  })
  const second = view.getByText("second")
  view.rerender(
    <Region>
      <p>first</p>
    </Region>,
  )
  await rtl.waitFor(() => expect([...Sizes.all].some((one) => one.watched.has(second))).toBe(false))
})

test("code takes its name with the stop, and streaming more text keeps the focus in it", async () => {
  using box = layOutScroll("pre", { content: 100, shown: 200 })
  // The box's own report follows its text: the observer asks for it again.
  class Fresh extends Sizes {
    override observe(el: Element) {
      super.observe(el)
      queueMicrotask(() => this.report())
    }
  }
  Object.assign(globalThis, { ResizeObserver: Fresh })
  const view = rtl.render(<ScrollPre name="Code">one</ScrollPre>)
  const pre = view.getByText("one")
  expect(view.queryByRole("group")).toBeNull()
  expect(pre.hasAttribute("aria-label")).toBe(false)
  box.resize({ content: 500 })
  view.rerender(<ScrollPre name="Code">one two</ScrollPre>)
  await rtl.waitFor(() => expect(view.getByRole("group", { name: "Code" })).toBe(pre))
  expect(pre.tabIndex).toBe(0)
  pre.focus()
  view.rerender(<ScrollPre name="Code">one two three</ScrollPre>)
  await rtl.act(async () => {})
  expect(document.activeElement).toBe(pre)
  // It holds the focus as the text gets short again: no stop any more, and the focus stays.
  box.resize({ content: 100 })
  view.rerender(<ScrollPre name="Code">one</ScrollPre>)
  await rtl.waitFor(() => expect(pre.tabIndex).toBe(-1))
  expect(document.activeElement).toBe(pre)
  expect(view.queryByRole("group")).toBeNull()
})

test("a box that does not scroll still takes the focus of a click or a jump, and its ref follows it", () => {
  using box = layOutScroll(".box", { content: 500, shown: 200 })
  const refs: (HTMLElement | null)[] = []
  function Text() {
    const own = useRef<HTMLElement>(null)
    const ref = useScrollStop(own)
    const [shown, setShown] = useState(true)
    return (
      <>
        <button type="button" onClick={() => refs.push(own.current)}>
          Read
        </button>
        <button type="button" onClick={() => setShown(!shown)}>
          Toggle
        </button>
        {shown ? <section ref={ref} className="box" aria-label="The text" /> : null}
      </>
    )
  }
  const view = rtl.render(<Text />)
  const region = view.getByRole("region")
  const read = () => rtl.fireEvent.click(view.getByRole("button", { name: "Read" }))
  const toggle = () => rtl.fireEvent.click(view.getByRole("button", { name: "Toggle" }))
  expect(region.tabIndex).toBe(0)
  box.resize({ content: 100 })
  Sizes.changed(region)
  expect(region.getAttribute("tabindex")).toBe("-1")
  region.focus()
  expect(document.activeElement).toBe(region)
  read()
  toggle()
  read()
  expect(refs).toEqual([region, null])
  expect(Sizes.all.size).toBe(0)
  toggle()
  read()
  expect(refs[2]).toBe(view.getByRole("region"))
})
