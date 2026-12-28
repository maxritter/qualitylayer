// A drawn diagram answers a click: the part or the message, its note, what it is connected to, and the way on.

import { afterAll, beforeEach, expect, test } from "bun:test"
import { DIAGRAM_CLICKS } from "../../src/core/artifact/diagram-clicks.ts"
import { changedFile } from "../../src/ui/review-workspace/shown-code.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
afterAll(() => unmountDom(rtl))

const who = (id: string, name: string, note = "") =>
  `<g data-et="participant" data-ql-part="${id}"${note}><text>${name}</text></g>`
const message = (step: number, from: string, to: string, words: string, note = "") =>
  `<text class="messageText">${words}</text><line data-et="message" data-ql-step="${step}" data-from="${from}" data-to="${to}"${note}/>`

const script = DIAGRAM_CLICKS.slice("<script>".length, -"</script>".length)
let started = false
beforeEach(() => {
  document.body.innerHTML = `<div data-ql-diagram="x"><svg>${who("b", "Board")}${who("s", "Store", ' data-ql-note="Keeps every card."')}${message(1, "b", "s", "save")}${message(2, "s", "b", "saved", ' data-ql-note="Only when there is room."')}</svg></div><p>Text</p>`
  if (!started) new Function(script)()
  started = true
})

const card = () => document.querySelector(".ql-dc-card")
const said = (selector: string) => card()?.querySelector(selector)?.textContent
const click = (selector: string) => rtl.fireEvent.click(document.querySelector(selector) as Element)

test("a part shows its note and its connections, and leads on to them", () => {
  click("[data-ql-part=s]")
  expect(said(".ql-dc-name")).toBe("Store")
  expect(said(".ql-dc-note")).toBe("Keeps every card.")
  expect([...(card()?.querySelectorAll(".ql-dc-way") ?? [])].map((row) => row.textContent)).toEqual(
    ["←Boardsave", "→Boardsaved"],
  )
  expect(document.querySelector("svg")?.hasAttribute("data-ql-open")).toBe(true)
  click("button.ql-dc-way")
  expect(said(".ql-dc-name")).toBe("Board")
})

test("a message opens as a step, and the arrows walk the run", () => {
  click(".messageText")
  expect(said(".ql-dc-name")).toBe("Board → Store")
  expect(said(".ql-dc-count")).toBe("1 of 2")
  click("[aria-label='Next step']")
  expect(said(".ql-dc-name")).toBe("Store → Board")
  expect(card()?.textContent).toContain("Only when there is room.")
  expect(card()?.querySelector("[aria-label='Next step']")?.hasAttribute("disabled")).toBe(true)
})

test("another click on it, a click beside it and Escape close the card", () => {
  const closes = [
    () => click("[data-ql-part=s]"),
    () => click("p"),
    () => rtl.fireEvent.keyDown(document.body, { key: "Escape" }),
  ]
  for (const close of closes) {
    click("[data-ql-part=s]")
    expect(card()).not.toBeNull()
    close()
    expect(card()).toBeNull()
    expect(document.querySelector("[data-ql-lit]")).toBeNull()
  }
})

test("a file on a diagram may leave out where its folder is, as long as one changed file fits", () => {
  const changed = ["apps/board/src/main.ts", "apps/board/src/map.ts", "apps/other/src/map.ts"]
  expect(changedFile(changed, "src/main.ts")).toBe("apps/board/src/main.ts")
  expect(changedFile(changed, "apps/board/src/map.ts")).toBe("apps/board/src/map.ts")
  expect(changedFile(changed, "src/map.ts")).toBeNull()
  expect(changedFile(changed, "ain.ts")).toBeNull()
})
