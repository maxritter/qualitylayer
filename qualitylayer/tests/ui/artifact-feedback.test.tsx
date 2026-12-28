// Comments on an artifact (App Model artifact-feedback.html): outside Edit the page keeps every click and
// only selected words offer a comment, which goes at once. Edit is the one door: there a click on the page
// chooses a place, its words wait on the page, and Done takes them all to the agent. The page's own side of
// real clicks, drags and keys runs in Chrome (tests/e2e/artifact-export-feedback.test.ts).

import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test"
import type { ComponentProps } from "react"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { openLine } from "../helpers/sandboxPage.ts"

const rtl = await mountDom()
const { ArtifactPage } = await import("../../src/ui/artifact/ArtifactPage.tsx")
const { dropDraft, keepDraft, takeDraft } = await import("../../src/ui/quick-ask/store.ts")
type ArtifactPageMark = import("../../src/ui/artifact/ArtifactPage.tsx").ArtifactPageMark
type Draft = import("../../src/ui/agent-window/conversation/context-draft.ts").MessageDraft
type Result = import("../../src/ui/quick-ask/deliver.ts").QuickAskResult

beforeEach(() => dropDraft())
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const PAGE = "<html><body><button>Pay</button></body></html>"
let pages = 0

/** The viewer, an agent that takes what it is sent, and the page in the frame. */
function setup(more: Partial<ComponentProps<typeof ArtifactPage>> = {}) {
  pages += 1
  const file = `artifacts/checkout-${pages}.html`
  const marks: ArtifactPageMark[] = []
  // Closing the field lets its places go, as the App's own field does.
  const unmarked = mock(() => marks.at(-1)?.controls?.closed())
  const sent: Draft[] = []
  const answer: { now: Result } = { now: { status: "delivered", where: "conversation" } }
  const request = (mark: ArtifactPageMark) => ({
    kind: "artifact" as const,
    place: "Checkout",
    quote: mark.quote,
    at: { x: 0, y: 0 },
    context: async () => ({
      target: {
        kind: "artifact" as const,
        endpointScope: "http://127.0.0.1",
        project: "p",
        scope: "project" as const,
        id: "p",
        file,
      },
      title: "Checkout",
      page: file,
      revision: "r1",
      section: "Card form",
      quote: mark.quote,
    }),
  })
  const props = (html: string): ComponentProps<typeof ArtifactPage> => ({
    title: "Checkout",
    artifact: { file, pages: undefined, updated: 0, width: null } as never,
    html,
    back: { label: "Artifacts", onClick: () => {} },
    onOpenBrowser: () => {},
    fullScreen: false,
    onFullScreen: () => {},
    onMark: (mark) => marks.push(mark),
    onUnmark: unmarked,
    tell: {
      agentName: "Claude Code",
      listening: true,
      request,
      send: async (draft) => {
        sent.push(draft)
        return answer.now
      },
    },
    ...more,
  })
  const view = rtl.render(<ArtifactPage {...props(PAGE)} />)
  const frame = () => view.getByTestId("artifact-page-frame") as HTMLIFrameElement
  const told = openLine(frame())
  const say = (
    data: Record<string, unknown>,
    source: MessageEventSource | null = frame().contentWindow,
  ) =>
    rtl.act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "null",
          data: { type: "ql:artifact", ...data },
          source,
        }),
      )
    })
  const pins = () => told.findLast((m) => m.kind === "mode")?.pins as unknown[]
  return {
    ...{ view, marks, unmarked, told, say, sent, answer, pins, frame },
    revise: (html: string) => view.rerender(<ArtifactPage {...props(html)} />),
    edit: () => rtl.fireEvent.click(view.getByTestId("artifact-edit")),
    count: () => view.getByTestId("edit-count").textContent,
    done: () => rtl.fireEvent.click(view.getByTestId("edit-done")),
    /** What the open field does with the place that was chosen last. */
    field: () => {
      const { controls } = marks.at(-1) ?? {}
      if (!controls?.note) throw new Error("no comment is open")
      return { ...controls, note: controls.note }
    },
  }
}
const facts = (view: { queryByTestId: (id: string) => HTMLElement | null }) =>
  view.queryByTestId("task-facts")?.textContent ?? ""
const words = (text: string) => ({ text, files: [], variation: false })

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

test("a click on the page is a place only while it is edited, and only from the page itself", async () => {
  const { marks, told, say, edit } = setup()
  await say(element(1, "Button · Pay €29"))
  expect(marks).toEqual([])
  edit()
  await rtl.waitFor(() =>
    expect(told.at(-1)).toMatchObject({
      kind: "mode",
      mark: true,
      armed: false,
      select: true,
      edit: { on: true },
    }),
  )
  await say(element(1, "Button · Pay €29"), window)
  expect(marks).toEqual([])
  await say(element(1, "Button · Pay €29"))
  expect(marks.map(({ quote }) => quote)).toEqual(["Button · Pay €29"])
})

test("comments wait on the page, numbered, and Done sends them in one message", async () => {
  const { view, say, edit, field, count, done, sent, pins, revise } = setup()
  edit()
  expect(view.getByTestId("edit-done").textContent).toBe("Done")
  await say(element(1, "Button · Pay €29"))
  rtl.act(() => field().note.save(words("Make it green")))
  await say(element(4, "Field · Card number"))
  rtl.act(() => field().note.save(words("Show the brand")))
  expect(count()).toBe("2 comments")
  expect(view.getByTestId("edit-done").textContent).toBe("Done and send")
  expect(sent).toEqual([])
  await rtl.waitFor(() =>
    expect(pins()).toEqual([
      expect.objectContaining({ kind: "pending", num: 1, x: 10 }),
      expect.objectContaining({ kind: "pending", num: 2, x: 40 }),
    ]),
  )
  done()
  await rtl.waitFor(() => expect(facts(view)).toContain("Claude Code has it"))
  expect(sent).toHaveLength(1)
  expect(sent[0]?.text).toContain("1. Card form › Button · Pay €29\n   Make it green")
  expect(sent[0]?.text).toContain("2. Card form › Field · Card number\n   Show the brand")
  expect(view.queryByTestId("edit-done")).toBeNull()
  // The pins stay until the agent's revision lands, then show that it did.
  revise("<html><body><button>Pay €29 now</button></body></html>")
  await rtl.waitFor(() => expect(view.getByTestId("artifact-page-frame")).toBeTruthy())
})

test("words still in the open field are kept: by Done, and by the next place", async () => {
  const { say, edit, count, done, sent, view } = setup()
  edit()
  await say(element(1, "Button · Pay €29"))
  rtl.act(() => keepDraft("Make it green", []))
  // Done would send them, so it says so before anything was saved.
  expect(count()).toBe("1 comment")
  expect(view.getByTestId("edit-done").textContent).toBe("Done and send")
  await say(element(4, "Field · Card number"))
  expect(takeDraft()).toBeNull()
  rtl.act(() => keepDraft("Show the brand", []))
  expect(count()).toBe("2 comments")
  done()
  await rtl.waitFor(() => expect(sent).toHaveLength(1))
  expect(sent[0]?.text).toContain("Make it green")
  expect(sent[0]?.text).toContain("Show the brand")
})

test("what did not arrive stays on the page, and so does Edit", async () => {
  const { say, edit, field, count, done, sent, answer, view } = setup()
  answer.now = { status: "failed", reason: "The agent session changed." }
  edit()
  await say(element(1, "Button · Pay €29"))
  rtl.act(() => field().note.save(words("Make it green")))
  done()
  await rtl.waitFor(() => expect(sent).toHaveLength(1))
  await rtl.waitFor(() =>
    expect(view.getByTestId("edit-done").hasAttribute("disabled")).toBe(false),
  )
  expect(count()).toBe("1 comment")
  answer.now = { status: "delivered", where: "conversation" }
  done()
  await rtl.waitFor(() => expect(facts(view)).toContain("Claude Code has it"))
  expect(sent.at(-1)?.text).toBe("Make it green")
})

test("what waits in the App says so, and is not sent until the agent has it", async () => {
  for (const got of [true, false]) {
    const { promise, resolve } = Promise.withResolvers<boolean>()
    const { say, edit, field, done, answer, view } = setup()
    answer.now = { status: "queued", where: "conversation", received: promise }
    edit()
    await say(element(1, "Button · Pay €29"))
    rtl.act(() => field().note.save(words("Make it green")))
    done()
    await rtl.waitFor(() => expect(facts(view)).toContain("Claude Code reads it next"))
    expect(facts(view)).not.toContain("not sent")
    await rtl.act(async () => resolve(got))
    await rtl.waitFor(() => expect(facts(view)).toContain(got ? "Claude Code has it" : "not sent"))
    expect(facts(view)).not.toContain(got ? "not sent" : "Claude Code")
    rtl.cleanup()
  }
})

test("a comment opens again on its place, is changed, and is removed", async () => {
  const { say, edit, field, count } = setup()
  edit()
  await say(element(1, "Button · Pay €29"))
  rtl.act(() => field().note.save(words("Make it green")))
  await say(element(1, "Button · Pay €29"))
  expect(field().note.was?.text).toBe("Make it green")
  rtl.act(() => field().note.save(words("Make it blue")))
  expect(count()).toBe("1 comment")
  await say(element(1, "Button · Pay €29"))
  expect(field().note.was?.text).toBe("Make it blue")
  rtl.act(() => field().note.remove?.())
  expect(count()).toBe("")
})

test("Cancel asks once when there is something to lose, and then nothing is sent", async () => {
  const { say, edit, field, sent, view } = setup()
  edit()
  rtl.fireEvent.click(view.getByRole("button", { name: "Cancel" }))
  await rtl.waitFor(() => expect(view.queryByTestId("edit-done")).toBeNull())
  edit()
  await say(element(1, "Button · Pay €29"))
  rtl.act(() => field().note.save(words("Make it green")))
  rtl.fireEvent.click(view.getByRole("button", { name: "Cancel" }))
  expect((await view.findByText("Discard 1 comment?")).tagName).toBe("B")
  expect(view.getByTestId("edit-done")).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "Discard" }))
  await rtl.waitFor(() => expect(view.queryByTestId("edit-done")).toBeNull())
  expect(sent).toEqual([])
  expect(view.queryByText("not sent")).toBeNull()
})

test("leaving the page keeps its comments: the bar says so when it is opened again", async () => {
  const { say, edit, view, unmarked } = setup()
  edit()
  await say(element(1, "Button · Pay €29"))
  rtl.act(() => keepDraft("Make it green", []))
  view.unmount()
  expect(unmarked).toHaveBeenCalled()
  expect(takeDraft()).toBeNull()
  pages -= 1
  const again = setup()
  expect(again.view.getByTestId("task-facts").textContent).toContain("1 comment")
  rtl.fireEvent.click(again.view.getByRole("button", { name: /1 comment\s*not sent/ }))
  expect(again.count()).toBe("1 comment")
})

test("Shift-click adds numbered places, a path part widens one, × drops one, Escape lets them go", async () => {
  const { view, marks, unmarked, told, say, edit, pins } = setup()
  edit()
  const controls = () => marks.at(-1)?.controls
  const quotes = () => controls()?.places.map(({ quote }) => quote)
  await say(element(1, "Button · Pay €29"))
  const first = controls()?.id
  await rtl.waitFor(() =>
    expect(pins()).toEqual([expect.objectContaining({ kind: "select", num: 1, x: 10, y: 20 })]),
  )
  rtl.act(() => controls()?.add?.())
  expect(told.at(-1)).toMatchObject({ kind: "add" })
  await say(element(2, "Field · Card number", { add: true }))
  expect(quotes()).toEqual(["Button · Pay €29", "Field · Card number"])
  // One selection: an open field keeps its words while places are added.
  expect(controls()?.id).toBe(first)
  expect(view.getByTestId("artifact-feedback-hint").textContent).toContain("2 places")
  rtl.act(() => controls()?.widen?.(0))
  expect(told.at(-1)).toMatchObject({ kind: "widen", place: 2, depth: 0 })
  await say(element(2, "Card form", { replace: 2, path: ["Card form"] }))
  expect(quotes()).toEqual(["Button · Pay €29", "Card form"])
  rtl.act(() => controls()?.remove(0))
  expect(told).toContainEqual(expect.objectContaining({ kind: "drop", place: 1 }))
  expect(quotes()).toEqual(["Card form"])
  await say({ kind: "key", key: "Escape" })
  expect(unmarked).toHaveBeenCalledTimes(1)
  expect(told.some((m) => m.kind === "clear")).toBe(true)
  // The page is still being edited.
  expect(view.getByTestId("edit-done")).toBeTruthy()
})

const selected = {
  kind: "selection",
  quote: "Prices include VAT",
  x: 4,
  y: 8,
  boxes: [{ x: 4, y: 8, width: 120, height: 18 }],
}

test("outside Edit selected words offer a comment that goes at once", async () => {
  const { view, marks, say } = setup()
  await say(selected)
  const chip = await rtl.waitFor(() => view.getByTestId("artifact-feedback-chip"))
  expect(marks).toEqual([])
  rtl.fireEvent.click(chip)
  expect(marks.map(({ mark, quote }) => ({ mark, quote }))).toEqual([
    { mark: "text", quote: "Prices include VAT" },
  ])
  expect(marks[0]?.controls?.note).toBeUndefined()
  expect(view.queryByTestId("artifact-feedback-chip")).toBeNull()
  await say(selected)
  await rtl.waitFor(() => view.getByTestId("artifact-feedback-chip"))
  await say({ kind: "selection", quote: "" })
  expect(view.queryByTestId("artifact-feedback-chip")).toBeNull()
})

test("where nobody types the door is Comment; a read-only artifact has none and still has Share", () => {
  const { view } = setup()
  expect(view.getByRole("button", { name: "Comment" })).toBeTruthy()
  expect(view.queryByRole("button", { name: "Edit" })).toBeNull()
  rtl.cleanup()
  const read = setup({ readOnly: true })
  expect(read.view.queryByTestId("artifact-edit")).toBeNull()
  expect(read.view.getByTestId("share-trigger")).toBeTruthy()
})

test("a page that declares states shows one strip; a tab shows that state and survives the mode", async () => {
  const { view, told, say } = setup()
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
  const { view, say } = setup()
  await say({ kind: "layout", size: { width: 1280, height: 800 }, sections: [] })
  expect(view.queryByTestId("artifact-states")).toBeNull()
})
