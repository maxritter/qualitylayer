// Edit in the App: what the untrusted page may say, one change after another on its way to the source,
// Undo and Redo, Done telling the page's agent once, and the tools that stand for it in the bar.

import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test"
import type { PageChange } from "../../src/core/artifact/page-changes.ts"
import { readEditSaid } from "../../src/ui/artifact/edit/frame-edit.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { usePageEditor } = await import("../../src/ui/artifact/edit/use-page-editor.ts")
const { EditTools } = await import("../../src/ui/artifact/edit/EditTools.tsx")
type PageEditor = import("../../src/ui/artifact/edit/use-page-editor.ts").PageEditor

const realFetch = globalThis.fetch
const CHANGE: PageChange = { under: "Costs", before: "Pay per seat", after: "Pay per request" }
const UNITS = [{ id: "text-1", tag: "p", text: "Pay per seat", nth: 0, of: 1, parts: [] }]
type Sent = { method: string; op: Record<string, unknown> | null }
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
  sent = []
  answers = []
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    const op = typeof init?.body === "string" ? JSON.parse(init.body) : null
    sent.push({ method: init?.method ?? "GET", op })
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
  deliver?: (changes: readonly PageChange[]) => Promise<string | null>,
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
  expect(onPage.mock.calls).toEqual([["<p>2</p>", false]])
  answers = [state({ revision: "r1", html: "<p>1</p>", canRedo: true })]
  rtl.act(() => editor().undo())
  await rtl.waitFor(() => expect(editor().canRedo).toBe(true))
  expect(onPage.mock.calls[1]).toEqual(["<p>1</p>", true])
  expect(ops()).toEqual(["text", "undo"])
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
  expect(sent.at(-1)?.op).toEqual({ kind: "style", was: "Pay per seat", ...look })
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
  const deliver = mock(async () => "Sent to Claude Code")
  const { editor } = await edit(deliver)
  answers = [state({ revision: "r2", html: "<p>2</p>", changes: [CHANGE] }), state()]
  rtl.act(() =>
    editor().onSaid({ kind: "edit-text", unit: "text-1", was: "Pay per seat", runs: ["x"] }),
  )
  await rtl.waitFor(() => expect(editor().changes).toBe(1))
  await rtl.act(async () => expect(await editor().done()).toBe(true))
  expect(deliver.mock.calls).toEqual([[[CHANGE]]] as never)
  expect(sent.at(-1)?.op).toEqual({ kind: "told", revision: "r2" })
  expect(editor().on).toBe(false)
  expect(editor().frame).toBeUndefined()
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
  finishing: false,
  start: mock(),
  undo: mock(),
  redo: mock(),
  look: mock(),
  done: mock(async () => true),
  frame: undefined,
  onSaid: mock(),
  ...patch,
})

test("the tools: every one is named, says when it needs a text, and counts quietly", () => {
  const onSource = mock()
  const editor = still()
  const view = rtl.render(<EditTools editor={editor} variations={2} onSource={onSource} />)
  const tool = (name: string | RegExp) => view.getByRole("button", { name }) as HTMLButtonElement
  for (const button of view.getAllByRole("button")) {
    expect(button.getAttribute("aria-label") ?? button.textContent).toBeTruthy()
    expect(button.querySelector("svg")).toBeTruthy()
  }
  expect(tool("Redo").disabled).toBe(true)
  rtl.fireEvent.click(tool("Undo"))
  expect(editor.undo).toHaveBeenCalledTimes(1)
  expect(tool("Align left").getAttribute("aria-pressed")).toBe("true")
  rtl.fireEvent.click(tool("Align right"))
  expect(editor.look).toHaveBeenCalledWith("text-align", "right")
  rtl.fireEvent.click(view.getByTestId("edit-variations"))
  expect(editor.setView).toHaveBeenCalledWith("variations")
  rtl.fireEvent.click(view.getByTestId("edit-source"))
  expect(onSource).toHaveBeenCalledTimes(1)
  expect(view.getByTestId("edit-count").textContent).not.toMatch(/change/)

  view.rerender(
    <EditTools editor={still({ chosen: null, changes: 1 })} variations={0} onSource={undefined} />,
  )
  expect(tool("Align center").disabled).toBe(true)
  expect(tool("Align center").title).toBe("Click a text on the page first")
  expect(view.getByTestId("edit-count").textContent).toBe("1 change")

  view.rerender(
    <EditTools
      editor={still({ view: "variations", changes: 2 })}
      variations={2}
      onSource={onSource}
    />,
  )
  expect(view.getAllByRole("button").map((button) => button.textContent)).toEqual([
    "Variations 2",
    "Source and history",
    "Done",
  ])
  expect(view.getByTestId("edit-count").textContent).toBe("2 changes")
})

test("Space above uses the style that moves this text", async () => {
  const editor = still()
  const view = rtl.render(<EditTools editor={editor} variations={0} onSource={undefined} />)
  rtl.fireEvent.click(view.getByTestId("edit-space"))
  rtl.fireEvent.click(await view.findByText("24 px above"))
  expect(editor.look).toHaveBeenCalledWith("padding-top", "24px")
})
