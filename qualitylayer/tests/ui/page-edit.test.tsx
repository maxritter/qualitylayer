// Edit in the App: what the untrusted page may say, one change after another on its way to the source,
// Undo and Redo, Done telling the page's agent once, and the tools that stand for it in the bar.

import { afterAll, afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { toast } from "sonner"
import type { PageChange } from "../../src/core/artifact/page-changes.ts"
import { readEditSaid } from "../../src/ui/artifact/edit/frame-edit.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { usePageEditor } = await import("../../src/ui/artifact/edit/use-page-editor.ts")
const { EditActions } = await import("../../src/ui/artifact/edit/EditActions.tsx")
const { SpotTools } = await import("../../src/ui/artifact/edit/SpotTools.tsx")
type EditSent = import("../../src/ui/artifact/edit/use-told.ts").EditSent
type PageEditor = import("../../src/ui/artifact/edit/use-page-editor.ts").PageEditor

const realFetch = globalThis.fetch
const CHANGE: PageChange = { under: "Costs", before: "Pay per seat", after: "Pay per request" }
const UNITS = [{ id: "text-1", tag: "p", text: "Pay per seat", nth: 0, of: 1, parts: [] }]
type Sent = { url: string; method: string; op: Record<string, unknown> | null }
let sent: Sent[] = []
let answers: Record<string, unknown>[] = []

const state = (patch: Record<string, unknown> = {}) => ({
  ok: true,
  revision: "r1",
  locked: null,
  units: UNITS,
  canUndo: false,
  canRedo: false,
  changes: [],
  ...patch,
})

beforeEach(() => {
  sessionStorage.clear()
  sent = []
  answers = []
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const op = typeof init?.body === "string" ? JSON.parse(init.body) : null
    sent.push({ url, method: init?.method ?? "GET", op })
    const answer = answers.shift() ?? state()
    return Response.json(answer, { status: answer.ok === false ? 400 : 200 })
  }) as typeof fetch
})
afterEach(() => rtl.cleanup())
afterAll(() => {
  globalThis.fetch = realFetch
  unmountDom(rtl)
})

const chosen = {
  unit: "text-1",
  text: "Pay per seat",
  align: "left" as const,
  space: 0,
  spaceBy: "padding-top" as const,
  canAlign: true,
  canSpace: true,
}
const ops = () => sent.flatMap(({ op }) => (op === null ? [] : [op.kind]))

async function edit(
  deliver?: (changes: readonly PageChange[]) => Promise<EditSent | null>,
  can = true,
) {
  const onPage = mock()
  const told: Record<string, unknown>[] = []
  const shown = rtl.renderHook(
    ({ can: may }: { can: boolean }) => {
      const editor: PageEditor = usePageEditor({
        where: { scope: "task", id: "p~t" },
        file: "artifacts/page-plan.html",
        html: "<p>Pay per seat</p>",
        can: may,
        tell: (data) => {
          told.push(data)
          if (data.kind === "edit-keep") queueMicrotask(() => editor.onSaid({ kind: "edit-kept" }))
        },
        onPage,
        deliver,
      })
      return editor
    },
    { initialProps: { can } },
  )
  rtl.act(() => shown.result.current.start())
  await rtl.waitFor(() => expect(shown.result.current.frame?.units).toEqual(UNITS))
  return { shown, onPage, told, editor: () => shown.result.current }
}

test("only a chosen text and words of the page's own shape are read from it", () => {
  const { spaceBy, ...said } = chosen
  expect(readEditSaid({ kind: "edit-chosen", ...said, spaceBy })).toEqual({
    kind: "edit-chosen",
    chosen,
  })
  expect(readEditSaid({ kind: "edit-chosen", unit: null })).toEqual({
    kind: "edit-chosen",
    chosen: null,
  })
  const runs = ["Pay ", { part: 0, runs: ["per request"] }]
  expect(readEditSaid({ kind: "edit-text", unit: "text-1", was: "Pay per seat", runs })).toEqual({
    kind: "edit-text",
    unit: "text-1",
    was: "Pay per seat",
    runs,
  })
  // Markup, a made-up address, a foreign unit and an endless text never become a change.
  for (const wrong of [
    { kind: "edit-text", unit: "text-1", was: "x", runs: [{ html: "<img onerror=1>" }] },
    { kind: "edit-text", unit: "../../etc", was: "x", runs: ["y"] },
    { kind: "edit-text", unit: "text-1", was: "x", runs: "<b>y</b>" },
    { kind: "edit-text", unit: "text-1", was: "x".repeat(100_000), runs: ["y"] },
    { kind: "edit-chosen", ...said, align: "justify" },
    { kind: "edit-write", html: "<p>" },
  ])
    expect(readEditSaid(wrong)).toBeNull()
  // A property the page names itself is only ever one of the two.
  expect(readEditSaid({ kind: "edit-chosen", ...said, spaceBy: "position" })).toMatchObject({
    chosen: { spaceBy: "margin-top" },
  })
})

test("what is typed goes to the source and stays on the screen; Undo draws the page again", async () => {
  const { editor, onPage } = await edit()
  answers = [state({ revision: "r2", html: "<p>2</p>", canUndo: true, changes: [CHANGE] })]
  rtl.act(() =>
    editor().onSaid({
      kind: "edit-text",
      unit: "text-1",
      was: "Pay per seat",
      runs: ["Pay per request"],
    }),
  )
  await rtl.waitFor(() => expect(editor().changes).toBe(1))
  expect(onPage.mock.calls).toEqual([["<p>2</p>", { redraw: false }]])
  answers = [state({ revision: "r1", html: "<p>1</p>", canRedo: true })]
  rtl.act(() => editor().undo())
  await rtl.waitFor(() => expect(editor().canRedo).toBe(true))
  expect(onPage.mock.calls[1]).toEqual(["<p>1</p>", { redraw: true }])
  expect(ops()).toEqual(["text", "undo"])
})

test("Cancel asks for the page as it was when Edit was opened, once, and tells nobody", async () => {
  const deliver = mock(async () => null)
  const { editor, onPage } = await edit(deliver)
  const typed = (now: string) =>
    editor().onSaid({ kind: "edit-text", unit: "text-1", was: "Pay per seat", runs: [now] })
  const wrote = { wrote: true, canUndo: true, changes: [CHANGE] }
  answers = [
    state({ revision: "r2", html: "<p>2</p>", ...wrote }),
    state({ revision: "r1", html: "<p>1</p>", wrote: true, canRedo: true }),
    state({ revision: "r3", html: "<p>3</p>", ...wrote }),
    state({ revision: "r1", html: "<p>1</p>", wrote: true }),
  ]
  rtl.act(() => typed("Pay per request"))
  rtl.act(() => editor().undo())
  await rtl.waitFor(() => expect(ops()).toEqual(["text", "undo"]))
  rtl.act(() => typed("Pay per call"))
  await rtl.waitFor(() => expect(ops()).toHaveLength(3))
  rtl.act(() => editor().cancel())
  await rtl.waitFor(() => expect(editor().on).toBe(false))
  expect(ops()).toEqual(["text", "undo", "text", "back"])
  expect(onPage.mock.calls.at(-1)).toEqual(["<p>1</p>", { redraw: true }])
  expect(deliver).not.toHaveBeenCalled()
  // Every change of this time names it; the next time is another.
  const sessions = () => sent.flatMap(({ op }) => (op === null ? [] : [op.session]))
  expect(new Set(sessions()).size).toBe(1)
  const [first] = sessions()
  sent = []
  rtl.act(() => editor().start())
  await rtl.waitFor(() => expect(editor().frame?.units).toEqual(UNITS))
  rtl.act(() => editor().undo())
  await rtl.waitFor(() => expect(ops()).toEqual(["undo"]))
  expect(sessions()).not.toContain(first)
})

test("Cancel without a change asks for nothing; one that cannot be taken back is said", async () => {
  const { editor } = await edit()
  rtl.act(() => editor().cancel())
  await rtl.waitFor(() => expect(editor().on).toBe(false))
  expect(ops()).toEqual([])
  rtl.act(() => editor().start())
  await rtl.waitFor(() => expect(editor().frame?.units).toEqual(UNITS))
  answers = [
    state({ revision: "r2", html: "<p>2</p>", wrote: true, changes: [CHANGE] }),
    { ok: false, error: { message: "The page changed meanwhile. Your latest edits stay on it." } },
  ]
  rtl.act(() =>
    editor().onSaid({ kind: "edit-text", unit: "text-1", was: "Pay per seat", runs: ["x"] }),
  )
  await rtl.waitFor(() => expect(editor().changes).toBe(1))
  const said = spyOn(toast, "error")
  rtl.act(() => editor().cancel())
  await rtl.waitFor(() => expect(editor().on).toBe(false))
  expect(String(said.mock.calls.at(-1)?.[0])).toContain("The page changed meanwhile")
  said.mockRestore()
})

test("what is from before stays and is said; the question names only this window's edits", async () => {
  answers = [state({ changes: [CHANGE], before: 1 })]
  const { editor } = await edit()
  expect([editor().changes, editor().before]).toEqual([1, 1])
  answers = [state({ revision: "r2", wrote: true, changes: [CHANGE, CHANGE], before: 1 })]
  rtl.act(() => editor().undo())
  await rtl.waitFor(() => expect(editor().changes).toBe(2))
  const bar = rtl.render(<EditActions editor={editor()} comments={0} sends="nobody" />)
  rtl.fireEvent.click(bar.getByRole("button", { name: "Cancel" }))
  expect((await bar.findByRole("dialog")).textContent).toContain("Discard 1 edit?")
  answers = [state({ html: "<p>1</p>", wrote: true, changes: [CHANGE], before: 1 })]
  rtl.act(() => editor().cancel())
  await rtl.waitFor(() => expect(editor().on).toBe(false))
  expect(
    toast
      .getHistory()
      .some((each) => "title" in each && each.title === "1 edit from before stays on the page."),
  ).toBe(true)
})

test("loaded again, a window goes on with its edits until Edit is left; a new window does not", async () => {
  const first = await edit()
  answers = [state({ revision: "r2", wrote: true, changes: [CHANGE] })]
  rtl.act(() => first.editor().undo())
  await rtl.waitFor(() => expect(first.editor().changes).toBe(1))
  const mine = sent.at(-1)?.op?.session
  const named = () => new URL(sent.at(-1)?.url ?? "", "http://app").searchParams.get("session")
  // The page is gone without a goodbye, as when it is loaded again.
  sent = []
  const again = await edit()
  expect(named()).toBe(String(mine))
  answers = [state({ wrote: true })]
  rtl.act(() => again.editor().cancel())
  await rtl.waitFor(() => expect(again.editor().on).toBe(false))
  expect(sent.at(-1)?.op).toMatchObject({ kind: "back", session: mine })
  await edit()
  expect(named()).not.toBe(String(mine))
})

test("alignment and space go to the text that is chosen, on the page and in its source", async () => {
  const { editor, told } = await edit()
  rtl.act(() => editor().look("text-align", "center"))
  expect(ops()).toEqual([])
  rtl.act(() => editor().onSaid({ kind: "edit-chosen", chosen }))
  rtl.act(() => editor().look("padding-top", "24px"))
  const look = { unit: "text-1", property: "padding-top", value: "24px" }
  expect(told).toContainEqual({ kind: "edit-look", ...look })
  await rtl.waitFor(() => expect(ops()).toEqual(["style"]))
  expect(sent.at(-1)?.op).toMatchObject({ kind: "style", was: "Pay per seat", ...look })
})

test("a look chosen while the words are on their way is set on the words as they were kept", async () => {
  const { editor } = await edit()
  rtl.act(() => editor().onSaid({ kind: "edit-chosen", chosen }))
  const typed = [{ ...UNITS[0], text: "Pay per request" }]
  answers = [state({ revision: "r2", html: "<p>2</p>", units: typed, changes: [CHANGE] })]
  rtl.act(() => {
    editor().onSaid({ kind: "edit-text", unit: "text-1", was: "Pay per seat", runs: ["x"] })
    editor().look("text-align", "right")
  })
  await rtl.waitFor(() => expect(ops()).toEqual(["text", "style"]))
  expect(sent.at(-1)?.op).toMatchObject({ was: "Pay per request", value: "right" })
})

test("Done tells the agent what changed, once, and gives the page's tools back", async () => {
  const deliver = mock(async () => ({ words: "Sent to Claude Code" }))
  const { editor } = await edit(deliver)
  answers = [state({ revision: "r2", html: "<p>2</p>", changes: [CHANGE] }), state()]
  rtl.act(() =>
    editor().onSaid({ kind: "edit-text", unit: "text-1", was: "Pay per seat", runs: ["x"] }),
  )
  await rtl.waitFor(() => expect(editor().changes).toBe(1))
  await rtl.act(async () => expect(await editor().done()).toBe(true))
  expect(deliver.mock.calls).toEqual([[[CHANGE], false]] as never)
  expect(sent.at(-1)?.op).toMatchObject({ kind: "told", revision: "r2" })
  expect(editor().on).toBe(false)
  expect(editor().frame).toBeUndefined()
})

test("a message that waits: the edits count as told only once the agent has it", async () => {
  for (const got of [true, false]) {
    const { promise, resolve } = Promise.withResolvers<boolean>()
    const { editor } = await edit(async () => ({ received: promise }))
    answers = [state({ revision: "r2", html: "<p>2</p>", changes: [CHANGE] })]
    rtl.act(() =>
      editor().onSaid({ kind: "edit-text", unit: "text-1", was: "Pay per seat", runs: ["x"] }),
    )
    await rtl.waitFor(() => expect(editor().changes).toBe(1))
    await rtl.act(async () => expect(await editor().done()).toBe(true))
    expect(editor().on).toBe(false)
    expect(ops()).toEqual(["text"])
    const session = sent.at(-1)?.op?.session
    await rtl.act(async () => resolve(got))
    if (got) await rtl.waitFor(() => expect(ops()).toEqual(["text", "told"]))
    expect(ops()).toEqual(got ? ["text", "told"] : ["text"])
    if (got) expect(sent.at(-1)?.op).toMatchObject({ kind: "told", revision: "r2", session })
    rtl.cleanup()
    sent = []
  }
})

test("Edit stays open when the agent could not be told", async () => {
  const { editor } = await edit(async () => {
    throw new Error("The session is closed")
  })
  answers = [state({ revision: "r2", html: "<p>2</p>", changes: [CHANGE] })]
  rtl.act(() =>
    editor().onSaid({ kind: "edit-text", unit: "text-1", was: "Pay per seat", runs: ["x"] }),
  )
  await rtl.waitFor(() => expect(editor().changes).toBe(1))
  await rtl.act(async () => expect(await editor().done()).toBe(false))
  expect(editor().on).toBe(true)
  expect(ops()).toEqual(["text"])
})

test("a page decided meanwhile tells what was changed and ends Edit; a locked one never opens it", async () => {
  const deliver = mock(async () => null)
  const { shown, editor } = await edit(deliver)
  answers = [state({ revision: "r2", html: "<p>2</p>", changes: [CHANGE] })]
  rtl.act(() =>
    editor().onSaid({ kind: "edit-text", unit: "text-1", was: "Pay per seat", runs: ["x"] }),
  )
  await rtl.waitFor(() => expect(editor().changes).toBe(1))
  shown.rerender({ can: false })
  await rtl.waitFor(() => expect(editor().on).toBe(false))
  expect(deliver).toHaveBeenCalledTimes(1)

  answers = [state({ locked: "You approved this Plan, so its page is fixed." })]
  shown.rerender({ can: true })
  rtl.act(() => editor().start())
  await rtl.waitFor(() => expect(editor().on).toBe(false))
})

const still = (patch: Partial<PageEditor> = {}): PageEditor => ({
  on: true,
  view: "page",
  setView: mock(),
  chosen,
  canUndo: true,
  canRedo: false,
  changes: 0,
  before: 0,
  finishing: false,
  commentsOnly: false,
  start: mock(),
  undo: mock(),
  redo: mock(),
  look: mock(),
  done: mock(async () => true),
  rest: mock(async () => true),
  cancel: mock(),
  frame: undefined,
  onSaid: mock(),
  ...patch,
})

test("a page whose words are decided stays open for comments; another page leaves them there", async () => {
  answers = [state({ locked: "This design is fixed in the Plan.", units: [] })]
  let waiting = false
  const deliver = mock(async (_changes: readonly PageChange[], _comments: boolean) => null)
  const { result } = rtl.renderHook(() =>
    usePageEditor({
      where: { scope: "task", id: "p~t" },
      file: "artifacts/booking.html",
      html: "<p>Pay per seat</p>",
      can: true,
      tell: () => {},
      onPage: () => {},
      deliver,
      comments: { settle: () => true, waiting: () => waiting, discard: () => {} },
    }),
  )
  rtl.act(() => result.current.start())
  await rtl.waitFor(() => expect(result.current.commentsOnly).toBe(true))
  expect(result.current.on).toBe(true)
  expect(result.current.frame).toEqual({ units: [], at: "comments" })
  waiting = true
  await rtl.act(async () => void (await result.current.rest()))
  expect(result.current.on).toBe(false)
  expect(deliver).not.toHaveBeenCalled()
  // Opened again, Done sends them.
  answers = [state({ locked: "This design is fixed in the Plan.", units: [] })]
  rtl.act(() => result.current.start())
  await rtl.waitFor(() => expect(result.current.commentsOnly).toBe(true))
  await rtl.act(async () => void (await result.current.done()))
  expect(deliver).toHaveBeenCalledWith([], true)
})

test("opened for comments before the texts may be changed, Edit reads them as soon as they may", async () => {
  const shown = rtl.renderHook(
    ({ commentsOnly }: { commentsOnly: boolean }) =>
      usePageEditor({
        where: { scope: "task", id: "p~t" },
        file: "artifacts/page-plan.html",
        html: "<p>Pay per seat</p>",
        can: true,
        tell: () => {},
        onPage: () => {},
        commentsOnly,
      }),
    { initialProps: { commentsOnly: true } },
  )
  rtl.act(() => shown.result.current.start())
  expect(shown.result.current.frame?.units).toEqual([])
  shown.rerender({ commentsOnly: false })
  await rtl.waitFor(() => expect(shown.result.current.frame?.units).toEqual(UNITS))
})

test("Edit's own tools: every one is named, counts quietly, and Done says what it sends", () => {
  const editor = still()
  const view = rtl.render(<EditActions editor={editor} comments={0} sends="now" />)
  const tool = (name: string) => view.getByRole("button", { name }) as HTMLButtonElement
  expect(tool("Redo").disabled).toBe(true)
  rtl.fireEvent.click(tool("Undo"))
  expect(editor.undo).toHaveBeenCalledTimes(1)
  expect(view.getByTestId("edit-count").textContent).toBe("")
  // Nothing would be lost, so Cancel leaves at once.
  rtl.fireEvent.click(tool("Cancel"))
  expect(editor.cancel).toHaveBeenCalledTimes(1)
  expect(tool("Done")).toBeTruthy()

  view.rerender(<EditActions editor={still({ changes: 2 })} comments={1} sends="now" />)
  expect(view.getByTestId("edit-count").textContent).toBe("2 edits · 1 comment")
  expect(tool("Done and send")).toBeTruthy()
  view.rerender(<EditActions editor={still({ changes: 0 })} comments={1} sends="decision" />)
  expect(tool("Done")).toBeTruthy()
  expect(view.getByText("Comments go with your decision")).toBeTruthy()
})

test("Cancel asks once where something would be lost", async () => {
  const editor = still({ changes: 1 })
  const view = rtl.render(<EditActions editor={editor} comments={0} sends="now" />)
  rtl.fireEvent.click(view.getByRole("button", { name: "Cancel" }))
  rtl.fireEvent.click(await rtl.screen.findByRole("button", { name: "Keep editing" }))
  expect(editor.cancel).not.toHaveBeenCalled()
  rtl.fireEvent.click(view.getByRole("button", { name: "Cancel" }))
  rtl.fireEvent.click(await rtl.screen.findByRole("button", { name: "Discard" }))
  expect(editor.cancel).toHaveBeenCalledTimes(1)
})

test("beside a chosen text: its alignment, the space above by the style that moves it, and a comment", async () => {
  const box = { x: 0, y: 0, width: 100, height: 20 }
  const tell = mock()
  const editor = still({ chosen: { ...chosen, box } })
  const view = rtl.render(<SpotTools editor={editor} scale={1} tell={tell} />)
  // The test DOM has no layout to place them in, so they are there and not yet shown.
  rtl.fireEvent.click(view.getByLabelText("Alignment"))
  rtl.fireEvent.click(await view.findByRole("menuitemradio", { name: "Align right" }))
  expect(editor.look).toHaveBeenCalledWith("text-align", "right")
  rtl.fireEvent.click(view.getByLabelText("Space above"))
  rtl.fireEvent.click(await view.findByText("24 px above"))
  expect(editor.look).toHaveBeenCalledWith("padding-top", "24px")
  rtl.fireEvent.click(view.getByText("Tell the agent…"))
  expect(tell).toHaveBeenCalledTimes(1)
  view.rerender(<SpotTools editor={still({ chosen: null })} scale={1} tell={tell} />)
  expect(view.queryByTestId("spot-tools")).toBeNull()
})

test("texts read for an earlier version never replace those of a later one", async () => {
  const reads: ((texts: string) => void)[] = []
  globalThis.fetch = (() =>
    new Promise<Response>((resolve) =>
      reads.push((text) => resolve(Response.json(state({ units: [{ ...UNITS[0], text }] })))),
    )) as unknown as typeof fetch
  const hook = rtl.renderHook(
    ({ html }: { html: string }) =>
      usePageEditor({
        ...{ where: { scope: "task", id: "p~t" }, file: "artifacts/page-plan.html", html },
        ...{ can: true, tell: () => {}, onPage: () => {} },
      }),
    { initialProps: { html: "<p>1</p>" } },
  )
  rtl.act(() => hook.result.current.start())
  hook.rerender({ html: "<p>2</p>" })
  await rtl.waitFor(() => expect(reads).toHaveLength(2))
  await rtl.act(async () => reads[1]?.("second"))
  await rtl.act(async () => reads[0]?.("first"))
  expect(hook.result.current.frame?.units[0]?.text).toBe("second")
})
