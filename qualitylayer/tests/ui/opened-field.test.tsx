// A field that appears because the person asked for it takes the focus; the tabs' keys go round the row.
import { afterAll, afterEach, expect, test } from "bun:test"
import { useState } from "react"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { focusOpened } = await import("../../src/ui/components/ui/first-focus.ts")
const { openTabForKey, tabForKey } = await import("../../src/ui/kit/tab-keys.ts")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

test("a field takes the focus when it opens, never again while it stays", () => {
  function Reason() {
    const [open, setOpen] = useState(false)
    const [words, setWords] = useState("")
    return (
      <>
        <button type="button" onClick={() => setOpen(!open)}>
          Why
        </button>
        {open ? (
          <input
            ref={focusOpened}
            aria-label="Reason"
            value={words}
            onChange={(event) => setWords(event.target.value)}
          />
        ) : null}
      </>
    )
  }
  const view = rtl.render(<Reason />)
  const why = view.getByRole("button")
  why.focus()
  rtl.fireEvent.click(why)
  const field = view.getByRole("textbox")
  expect(document.activeElement).toBe(field)
  why.focus()
  rtl.fireEvent.change(field, { target: { value: "It blocks the release" } })
  expect(document.activeElement).toBe(why)
  rtl.fireEvent.click(why)
  rtl.fireEvent.click(why)
  expect(document.activeElement).toBe(view.getByRole("textbox"))
})

test("arrows, Home and End move along the tabs, and only the opening kind clicks them", () => {
  const clicked: string[] = []
  const tab = (name: string, onKeyDown: React.KeyboardEventHandler<HTMLElement>, off = false) => (
    <button
      type="button"
      role="tab"
      aria-selected={name === "One"}
      aria-disabled={off || undefined}
      onClick={() => clicked.push(name)}
      onKeyDown={onKeyDown}
    >
      {name}
    </button>
  )
  const Row = ({ opens }: { opens: boolean }) => {
    const keys: React.KeyboardEventHandler<HTMLElement> = opens
      ? openTabForKey
      : (event) => tabForKey(event)?.focus()
    return (
      <div role="tablist" aria-label="Views">
        {tab("One", keys)}
        {tab("Two", keys, true)}
        {tab("Three", keys)}
      </div>
    )
  }
  const view = rtl.render(<Row opens={false} />)
  const press = (key: string) => {
    const at = document.activeElement as HTMLElement
    const goesOn = rtl.fireEvent.keyDown(at, { key })
    return [document.activeElement?.textContent, goesOn]
  }
  view.getByRole("tab", { name: "One" }).focus()
  expect(press("ArrowRight")).toEqual(["Two", false])
  expect(press("End")).toEqual(["Three", false])
  expect(press("ArrowRight")).toEqual(["One", false])
  expect(press("ArrowLeft")).toEqual(["Three", false])
  expect(press("Home")).toEqual(["One", false])
  expect(press("ArrowDown")).toEqual(["One", true])
  expect(press("constructor")).toEqual(["One", true])
  expect(clicked).toEqual([])
  view.rerender(<Row opens />)
  // The one that is off is passed over.
  expect(press("ArrowRight")).toEqual(["Three", false])
  expect(press("ArrowRight")).toEqual(["One", false])
  expect(clicked).toEqual(["Three", "One"])
})
