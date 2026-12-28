// The frame's bridge in a DOM (App Model artifact-feedback, "Select precisely", "States", "What
// changed"): in select mode a click chooses the element it lands on with its path in words, Feedback
// stays on, Shift adds a place, the App can widen one to a part around it, Escape is only told; a page
// that declares states shows one at a time; the parts it shows are reported for the change marks.

import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { BRIDGE } from "../../src/server/artifact-bridge.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()

type Said = Record<string, unknown>
const told: Said[] = []
const parent = { postMessage: (data: Said) => told.push(data) }
const realRect = Element.prototype.getBoundingClientRect

beforeAll(() => {
  // happy-dom lays nothing out: every element gets a box from its data-box attribute.
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const [x, y, width, height] = (this.getAttribute("data-box") ?? "0 0 0 0")
      .split(" ")
      .map(Number)
    return {
      x,
      y,
      left: x,
      top: y,
      width,
      height,
      right: (x ?? 0) + (width ?? 0),
      bottom: (y ?? 0) + (height ?? 0),
      toJSON() {},
    } as DOMRect
  }
  document.body.innerHTML = `
    <main data-screen-label="Payment" id="payment" data-box="0 0 800 600">
      <form data-ql-name="Card form" data-box="20 40 400 300">
        <label data-box="20 40 200 20">Card number</label>
        <button id="pay" data-box="20 200 140 40"><span data-box="30 210 60 20">Pay €29</span></button>
      </form>
      <section data-ql-state="Default" data-box="20 360 400 40"><p data-box="20 360 300 20">Ready</p></section>
      <section data-ql-state="Declined" data-box="20 360 400 40"><p data-box="20 360 300 20">Card declined</p></section>
    </main>`
  // A frame with a viewport, so the bridge reports its layout.
  Object.defineProperty(document.documentElement, "clientWidth", { value: 800, configurable: true })
  new Function("parent", BRIDGE)(parent)
})
afterAll(() => {
  Element.prototype.getBoundingClientRect = realRect
  unmountDom(rtl)
})
beforeEach(() => {
  told.length = 0
})

const tell = (data: Said) =>
  window.dispatchEvent(
    new MessageEvent("message", {
      data: { type: "ql:artifact", ...data },
      source: parent as never,
    }),
  )
const select = (on: boolean, extra: Said = {}) =>
  tell({ kind: "mode", mark: true, armed: on, select: on, ...extra })

function press(target: Element, shiftKey = false) {
  for (const type of ["pointerdown", "pointerup"])
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        isPrimary: true,
        pointerType: "mouse",
        button: 0,
        clientX: 40,
        clientY: 215,
        shiftKey,
      }),
    )
}
const marks = () => told.filter((said) => said.kind === "mark")

test("a click on a word inside a button chooses the button, with its path, and Feedback stays on", () => {
  select(true)
  press(document.querySelector("#pay span") as Element)
  const [mark] = marks()
  expect(mark).toMatchObject({
    mark: "element",
    path: ["Payment", "Card form", "Button · Pay €29"],
    add: false,
    width: 140,
    height: 40,
  })
  expect(typeof mark?.place).toBe("number")
  // Still armed: the next click chooses again, Shift-click adds.
  told.length = 0
  press(document.querySelector("label") as Element, true)
  expect(marks()[0]).toMatchObject({
    mark: "element",
    add: true,
    path: ["Payment", "Card form", "Label · Card number"],
  })
})

test("Edit heard while the page still arrives waits for its texts: a heading is typed in, not commented on", () => {
  const units = [{ id: "text-1", tag: "h1", text: "Pay now", nth: 0, of: 1, parts: [] }]
  const state = (value: string) =>
    Object.defineProperty(document, "readyState", { value, configurable: true })
  const heading = document.createElement("h1")
  heading.textContent = "Pay now"
  heading.dataset.box = "20 0 300 30"
  state("loading")
  try {
    select(false, { select: true, edit: { on: true, at: "early", units } })
    document.querySelector("#payment")?.prepend(heading)
    state("interactive")
    window.dispatchEvent(new Event("DOMContentLoaded"))
    press(heading)
    expect(marks()).toEqual([])
    expect(heading.isContentEditable || heading.getAttribute("contenteditable") === "true").toBe(
      true,
    )
  } finally {
    select(false, { edit: { on: false } })
    heading.remove()
    Reflect.deleteProperty(document, "readyState")
  }
})

test("the App widens a place to a part of its path; the mark replaces it in its slot", () => {
  select(true)
  press(document.querySelector("#pay") as Element)
  const place = marks()[0]?.place
  told.length = 0
  tell({ kind: "widen", place, depth: 1 })
  expect(marks()[0]).toMatchObject({
    replace: place,
    place,
    path: ["Payment", "Card form"],
    width: 400,
    height: 300,
  })
})

test("Escape in select mode is told, never leaves Feedback on its own", () => {
  select(true)
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  )
  expect(told).toContainEqual({ type: "ql:artifact", kind: "key", key: "Escape" })
  told.length = 0
  press(document.querySelector("#pay") as Element)
  expect(marks()).toHaveLength(1)
})

test("a page that declares states shows the first; the App's mode shows another", () => {
  select(false)
  const [first, second] = Array.from(document.querySelectorAll<HTMLElement>("[data-ql-state]"))
  // One rule hides a state: the part's own style (an authored flex) is never touched.
  if (second) second.style.display = "flex"
  select(false, { state: "Default" })
  expect(first?.hasAttribute("data-ql-state-off")).toBe(false)
  expect(second?.hasAttribute("data-ql-state-off")).toBe(true)
  select(false, { state: "Declined" })
  expect(first?.hasAttribute("data-ql-state-off")).toBe(true)
  expect(second?.hasAttribute("data-ql-state-off")).toBe(false)
  expect(second?.style.display).toBe("flex")
  expect(first?.style.display).toBe("")
  expect(document.querySelector("style[data-ql-bridge-ui]")?.textContent).toContain(
    "[data-ql-state-off]{display:none !important}",
  )
  const layout = told.findLast((said) => said.kind === "layout")
  expect(layout).toMatchObject({ states: ["Default", "Declined"], state: "Declined" })
})

test("an empty field is named by its label alone; a hidden state's parts come without a box", async () => {
  const extra = document.createElement("div")
  extra.innerHTML = `<label for="num" data-box="20 420 200 20">Card number</label><input id="num" data-box="20 440 300 30">`
  document.querySelector("main")?.append(extra)
  try {
    select(true)
    press(document.querySelector("#num") as Element)
    expect(marks()[0]?.path).toEqual(["Payment", "Field · Card number"])
    select(false, { state: "Default" })
    await Bun.sleep(600)
    const items = (told.findLast((said) => said.kind === "snapshot")?.items ?? []) as {
      text: string
      width: number
    }[]
    expect(items.find((item) => item.text === "Ready")?.width).toBe(300)
    expect(items.find((item) => item.text === "Card declined")?.width).toBe(0)
  } finally {
    extra.remove()
  }
})

const move = (target: Element) =>
  target.dispatchEvent(
    new PointerEvent("pointermove", { bubbles: true, cancelable: true, pointerType: "mouse" }),
  )

test("the hover outlines what a click would choose, and choosing clears it", () => {
  select(true)
  const label = document.querySelector("label") as Element
  move(label)
  // The label itself, as a click chooses it, not the form around it.
  expect(document.querySelector("[data-ql-hover]")).toBe(label)
  press(label)
  expect(document.querySelector("[data-ql-hover]")).toBeNull()
})

test("Shift-click on a place already chosen adds nothing", () => {
  select(true)
  press(document.querySelector("#pay") as Element)
  told.length = 0
  press(document.querySelector("#pay") as Element, true)
  expect(marks()).toHaveLength(0)
})

test("after + in the App, a plain click adds a place like Shift-click, once, and never one already chosen", () => {
  select(true)
  press(document.querySelector("#pay") as Element)
  const first = marks()[0]?.place
  told.length = 0
  tell({ kind: "add" })
  press(document.querySelector("label") as Element)
  expect(marks()[0]).toMatchObject({
    add: true,
    path: ["Payment", "Card form", "Label · Card number"],
  })
  // The first place is still the frame's: widening it still works.
  told.length = 0
  tell({ kind: "widen", place: first, depth: 1 })
  expect(marks()[0]).toMatchObject({ replace: first, path: ["Payment", "Card form"] })
  // + then a click on a place already chosen adds nothing and + stays on: the next new place adds.
  told.length = 0
  tell({ kind: "add" })
  press(document.querySelector("label") as Element)
  expect(marks()).toHaveLength(0)
  press(document.querySelector("#pay span") as Element)
  expect(marks()[0]).toMatchObject({
    add: true,
    path: ["Payment", "Card form", "Button · Pay €29"],
  })
  // + is used up: the next plain click replaces every place.
  told.length = 0
  press(document.querySelector("#pay") as Element)
  expect(marks()[0]).toMatchObject({ add: false })
})

test("several places carry their number above the top-left corner bracket", () => {
  select(true)
  press(document.querySelector("#pay") as Element)
  tell({ kind: "add" })
  press(document.querySelector("label") as Element)
  tell({
    kind: "pins",
    pins: [
      { num: 1, kind: "select", x: 20, y: 200, width: 140, height: 40 },
      { num: 2, kind: "select", x: 20, y: 40, width: 200, height: 20 },
    ],
  })
  const badge = Array.from(document.querySelectorAll("[data-ql-bridge-ui] span")).find(
    (el) => el.textContent === "2",
  ) as HTMLElement | undefined
  expect(badge?.style.top).toBe("-22px")
  expect(badge?.style.left).toBe("-6px")
  tell({ kind: "pins", pins: [] })
})

test("a part inside an open shadow root is chosen itself, with the parts around its host", () => {
  const host = document.createElement("div")
  host.setAttribute("data-ql-name", "Widget")
  host.setAttribute("data-box", "500 40 200 100")
  document.querySelector("main")?.append(host)
  const root = host.attachShadow({ mode: "open" })
  root.innerHTML = `<button id="inner" data-box="520 60 80 30">Renew</button>`
  const inner = root.querySelector("#inner") as Element
  const realAt = document.elementFromPoint
  const realShadowAt = (root as ShadowRoot & { elementFromPoint?: unknown }).elementFromPoint
  document.elementFromPoint = () => host
  Object.defineProperty(root, "elementFromPoint", { value: () => inner, configurable: true })
  try {
    select(true)
    told.length = 0
    press(host)
    expect(marks()[0]).toMatchObject({
      mark: "element",
      path: ["Payment", "Widget", "Button · Renew"],
      width: 80,
      height: 30,
    })
  } finally {
    document.elementFromPoint = realAt
    if (realShadowAt === undefined) delete (root as { elementFromPoint?: unknown }).elementFromPoint
    host.remove()
  }
})

test("a chosen place follows its element when the page reflows", async () => {
  select(true)
  const pay = document.querySelector("#pay") as Element
  press(pay)
  const place = marks()[0]?.place
  told.length = 0
  // The page reflows: the button moves down and grows.
  pay.setAttribute("data-box", "20 260 160 44")
  pay.setAttribute("data-moved", "1")
  await Bun.sleep(200)
  expect(marks()[0]).toMatchObject({ replace: place, place, y: 260, width: 160, height: 44 })
  // Nothing moved: nothing more is said.
  told.length = 0
  pay.setAttribute("data-moved", "2")
  await Bun.sleep(200)
  expect(marks()).toHaveLength(0)
  pay.setAttribute("data-box", "20 200 140 40")
  pay.removeAttribute("data-moved")
  select(false)
})

test("a button's words inside a span are its words for the change marks", async () => {
  select(false, { state: "Default" })
  told.length = 0
  window.dispatchEvent(new Event("load"))
  await Bun.sleep(600)
  const items = (told.findLast((said) => said.kind === "snapshot")?.items ?? []) as {
    key: string
    text: string
    leaf?: boolean
  }[]
  expect(items.find((item) => item.key === "#pay")).toMatchObject({ text: "Pay €29", leaf: true })
})

test("a part the App hides names no place: a click outside every part belongs to none", () => {
  document.body.insertAdjacentHTML(
    "beforeend",
    `<p id="loose" data-box="20 700 300 20">Outside every part</p>
     <section id="ql-proof" data-screen-label="How we prove it" data-box="0 0 0 0"></section>`,
  )
  try {
    document.querySelector("#payment")?.removeAttribute("id")
    select(true)
    press(document.querySelector("#loose") as Element)
    expect(marks()[0]).toMatchObject({ mark: "element" })
    expect(marks()[0]?.section).toBeUndefined()
  } finally {
    document.querySelector("main")?.setAttribute("id", "payment")
    for (const added of document.querySelectorAll("#loose, #ql-proof")) added.remove()
  }
})

const editing = (on: boolean) =>
  tell({
    kind: "mode",
    mark: true,
    armed: false,
    select: true,
    edit: on
      ? {
          on,
          at: "r1",
          units: [{ id: "text-1", tag: "p", text: "Ready", nth: 0, of: 1, parts: [] }],
        }
      : { on },
  })
const marksSaid = () => told.filter(({ kind }) => kind === "mark")

test("on an edited page a text takes the cursor and everything else is a place to comment on", () => {
  editing(true)
  told.length = 0
  const text = document.querySelector("[data-ql-text]") as HTMLElement
  expect(text.textContent).toBe("Ready")
  press(text)
  expect(marksSaid()).toEqual([])
  expect(told.findLast(({ kind }) => kind === "edit-chosen")).toMatchObject({
    unit: "text-1",
    box: { x: 20, y: 360, width: 300, height: 20 },
  })
  press(document.querySelector("form") as Element)
  expect(marksSaid()).toEqual([
    expect.objectContaining({ mark: "element", quote: expect.any(String) }),
  ])
  // The text was let go: the App's tools for it leave.
  expect(told.findLast(({ kind }) => kind === "edit-chosen")?.unit).toBeNull()
  editing(false)
})

test("the App asks for the chosen text as a place; + takes a text as the next one", () => {
  editing(true)
  const text = document.querySelector("[data-ql-text]") as HTMLElement
  press(text)
  told.length = 0
  tell({ kind: "edit-ask" })
  expect(marksSaid()).toEqual([expect.objectContaining({ x: 20, y: 360, quote: "Ready" })])
  tell({ kind: "clear" })
  press(document.querySelector("form") as Element)
  tell({ kind: "add" })
  told.length = 0
  press(text)
  expect(marksSaid()).toEqual([expect.objectContaining({ add: true })])
  editing(false)
})

test("outside Edit the page keeps its clicks", () => {
  editing(false)
  told.length = 0
  let clicks = 0
  const pay = document.getElementById("pay") as HTMLElement
  pay.addEventListener("click", () => {
    clicks += 1
  })
  press(pay)
  pay.click()
  expect(clicks).toBe(1)
  expect(marksSaid()).toEqual([])
})
