// The comments that came with a shared page stand on it in the App, numbered where they are found and
// complete in their list, and there is nothing to send or change.

import { afterAll, afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import type { SharedComment } from "../../src/core/share/types.ts"
import { commentsOn, notesOf, placesOf } from "../../src/ui/artifact/received-places.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { useReceived } = await import("../../src/ui/artifact/ReceivedPins.tsx")
const { shareApi } = await import("../../src/ui/api-share.ts")
const received = spyOn(shareApi, "received")

const COMMENTS: SharedComment[] = [
  {
    remark: "Say what it costs.",
    quote: "bill the extra",
    spot: { x: 4, y: 90, section: "Decided" },
  },
  { remark: "And Finance?", section: "Who" },
  { remark: "Is this still so?", quote: "on the 1st", page: "other.html" },
]
const BOX = { x: 10, y: 20, width: 100, height: 10 }
const LOCATED = [
  { key: "received-0", how: "element" as const, box: BOX },
  { key: "received-1", how: "gone" as const },
]

beforeEach(() => void received.mockReset())
afterEach(() => rtl.cleanup())
afterAll(() => {
  received.mockRestore()
  unmountDom(rtl)
})

test("a comment is looked for by its place, its words and its section", () => {
  expect(placesOf(COMMENTS)).toEqual([
    { key: "received-0", y: 90, section: "Decided", quote: "bill the extra" },
    { key: "received-1", y: 0, section: "Who" },
    { key: "received-2", y: 0, quote: "on the 1st" },
  ])
  expect(commentsOn(COMMENTS, "index.html")).toHaveLength(2)
  expect(commentsOn(COMMENTS, undefined)).toHaveLength(3)
})

test("two on one place stand beside each other; one that is hidden or gone has no mark", () => {
  const at = (key: string, more: object = {}) => ({
    key,
    how: "element" as const,
    box: BOX,
    ...more,
  })
  const notes = notesOf(COMMENTS, [
    at("received-0"),
    at("received-1"),
    at("received-2", { hidden: true }),
  ])
  expect(notes.map((note) => note.at)).toEqual([{ x: 110, y: 20 }, { x: 88, y: 20 }, null])
  expect(notesOf(COMMENTS, LOCATED)[1]).toMatchObject({ gone: true, at: null })
})

const PLACE = { task: "one~shop", step: "plan" }
function Host({ scale = 1 }: { scale?: number }) {
  const came = useReceived(PLACE)
  return <div>{came ? came.draw({ located: LOCATED, scale, file: null }) : "nothing came"}</div>
}

test("the marks and the list only show: no field, nothing to send", async () => {
  received.mockResolvedValue({ received: { at: 1, comments: COMMENTS.slice(0, 2) } })
  const view = rtl.render(<Host scale={0.5} />)
  const pin = await view.findByRole("button", { name: "Received comment 1" })
  expect(pin.style.left).toBe("45px")
  expect(view.queryByRole("button", { name: "Received comment 2" })).toBeNull()
  rtl.fireEvent.click(pin)
  expect(view.getByRole("note").textContent).toContain("Say what it costs.")
  rtl.fireEvent.keyDown(pin, { key: "Escape" })
  expect(view.queryByRole("note")).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "2 received comments" }))
  const list = view.getByRole("region", { name: "Received comments" })
  expect(list.textContent).toContain("And Finance?")
  expect(list.textContent).toContain("This place is no longer on the page")
  expect(view.queryByRole("textbox")).toBeNull()
  expect(received).toHaveBeenCalledTimes(1)
})

test("a page nothing came with has no layer, also when that could not be read", async () => {
  received.mockResolvedValueOnce({ received: null })
  const view = rtl.render(<Host />)
  await rtl.waitFor(() => expect(received).toHaveBeenCalled())
  expect(view.getByText("nothing came")).toBeTruthy()
  rtl.cleanup()
  received.mockRejectedValueOnce(new Error("away"))
  const again = rtl.render(<Host />)
  await rtl.waitFor(() => expect(received).toHaveBeenCalledTimes(2))
  expect(again.getByText("nothing came")).toBeTruthy()
})

test("files that were renamed are told once, also on a page without comments", async () => {
  localStorage.clear()
  received.mockResolvedValue({ received: null, renamed: ["CLAUDE.md", "sub/<b>AGENTS</b>.md"] })
  const view = rtl.render(<Host />)
  const notice = await view.findByTestId("received-renamed")
  expect(notice.textContent).toBe(
    "2 files that came with this page now end in .txt: CLAUDE.md and sub/<b>AGENTS</b>.md. An agent could have taken them for your instructions.",
  )
  expect(view.queryByRole("button", { name: /received comment/ })).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Close the note" }))
  expect(view.getByText("nothing came")).toBeTruthy()
  rtl.cleanup()
  const again = rtl.render(<Host />)
  await rtl.act(async () => {})
  expect(again.getByText("nothing came")).toBeTruthy()
  rtl.cleanup()
  // Files nobody can tell about still stand there: a note of its own, closed on its own.
  received.mockResolvedValue({ received: null, renamed: ["CLAUDE.md"], unsure: ["AGENTS.md"] })
  const both = rtl.render(<Host />)
  await both.findByText(
    "AGENTS.md in this folder may have come with the page. Check it before an agent works here.",
  )
  expect(both.getAllByTestId("received-renamed")).toHaveLength(2)
  rtl.fireEvent.click(both.getAllByRole("button", { name: "Close the note" })[0] as HTMLElement)
  expect(both.getAllByTestId("received-renamed")).toHaveLength(1)
  rtl.cleanup()
  // The version before stayed in a folder of its own.
  received.mockResolvedValue({ received: null, beside: "tests" })
  const beside = rtl.render(<Host />)
  await beside.findByText(
    "The version before is still in “tests”. Test runners look into a folder of that name, so this one has a folder of its own.",
  )
  rtl.fireEvent.click(beside.getByRole("button", { name: "Close the note" }))
  expect(beside.getByText("nothing came")).toBeTruthy()
  rtl.cleanup()
  // Another file later is told again.
  received.mockResolvedValue({ received: null, renamed: ["GEMINI.md"] })
  const later = rtl.render(<Host />)
  await later.findByText(
    /^1 file that came with this page now ends in \.txt: GEMINI\.md\. .* taken it for/,
  )
})
