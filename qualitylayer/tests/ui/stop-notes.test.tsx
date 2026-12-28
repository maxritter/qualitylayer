// Comments made while the page of a stop is edited, where they wait for the decision: Cancel keeps none that
// was still open, Done waits until each one is stored, and a file is never dropped on the way.

import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test"
import type {
  ContextualRequest,
  MessageDraft,
} from "../../src/ui/agent-window/conversation/context-draft.ts"
import type { ArtifactMark } from "../../src/ui/artifact/ArtifactPageFrame.tsx"
import type { QuickAskResult } from "../../src/ui/quick-ask/deliver.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { answerPageEdit } from "../helpers/page-edit-answer.ts"

const rtl = await mountDom()
const { usePageEditor } = await import("../../src/ui/artifact/edit/use-page-editor.ts")
const { useStopNotes } = await import("../../src/ui/steps/stop/use-stop-notes.ts")
const { QuickAskHost } = await import("../../src/ui/quick-ask/QuickAsk.tsx")
const quick = await import("../../src/ui/quick-ask/store.ts")

let restore = () => {}
beforeEach(() => {
  restore = answerPageEdit()
})
afterEach(() => {
  rtl.act(() => {
    quick.dropDraft()
    quick.closeQuickAsk()
  })
  rtl.cleanup()
  restore()
})
afterAll(() => unmountDom(rtl))

const mark = {
  mark: "element",
  x: 10,
  y: 20,
  width: 90,
  height: 30,
  quote: "Pay",
  boxes: [],
} as unknown as ArtifactMark
const words = (text: string, files: File[] = []) => ({ text, files, variation: false })
const request = (): ContextualRequest => ({
  target: { kind: "task", endpointScope: "http://127.0.0.1:4100", project: "p", task: "p~t" },
  title: "Usage-based billing",
  page: "03-plan.md",
  revision: "sha256:abc",
  section: "summary",
  quote: "Usage lines are priced by tier and rounded to the cent.",
  place: "Plan › Summary",
  mark: "passage",
})
let pages = 0

/** The editor of a stop's page with its comments, as DrawnPage puts them together. */
async function editing(keep: (text: string, at: ArtifactMark) => Promise<void>) {
  pages += 1
  const page = `task:p~t:page-${pages}`
  const { result } = rtl.renderHook(() => {
    const notes = useStopNotes({ page, keep, edit: async () => null })
    const editor = usePageEditor({
      where: { scope: "task", id: "p~t" },
      file: "artifacts/page-verify.html",
      html: "<p>Pay</p>",
      can: true,
      tell: (data) => {
        if (data.kind === "edit-keep") queueMicrotask(() => editor.onSaid({ kind: "edit-kept" }))
      },
      onPage: () => {},
      deliver: notes.deliver,
      comments: notes.comments,
    })
    return { notes, editor }
  })
  rtl.act(() => result.current.editor.start())
  await rtl.waitFor(() => expect(result.current.editor.frame).toBeDefined())
  return result
}

test("Cancel lets the open comment go: nothing of it is stored", async () => {
  const keep = mock(async () => {})
  const at = await editing(keep)
  rtl.act(() => {
    at.current.notes.field(mark, [mark])
    quick.keepDraft("Never mind this", [])
  })
  rtl.act(() => at.current.editor.cancel())
  await rtl.waitFor(() => expect(at.current.editor.on).toBe(false))
  expect(keep).not.toHaveBeenCalled()
  expect(at.current.notes.count).toBe(0)
})

test("Done stays open until the comment is stored", async () => {
  let stored = () => {}
  const keep = mock(
    () =>
      new Promise<void>((resolve) => {
        stored = resolve
      }),
  )
  const at = await editing(keep)
  rtl.act(() => {
    at.current.notes.field(mark, [mark])
    quick.keepDraft("Say who approved it", [])
  })
  let ended: boolean | undefined
  rtl.act(() => void at.current.editor.done().then((said) => (ended = said)))
  await rtl.waitFor(() => expect(keep).toHaveBeenCalledWith("Say who approved it", mark))
  await rtl.act(async () => void (await new Promise((later) => setTimeout(later, 30))))
  expect(ended).toBeUndefined()
  expect(at.current.editor.on).toBe(true)
  await rtl.act(async () => stored())
  await rtl.waitFor(() => expect(ended).toBe(true))
  expect(at.current.editor.on).toBe(false)
  expect(at.current.notes.count).toBe(0)
})

test("a comment that could not be stored keeps Edit open with it, and Done tries again", async () => {
  let works = false
  const keep = mock(async () => {
    if (!works) throw new Error("The App is offline")
  })
  const at = await editing(keep)
  rtl.act(() => at.current.notes.field(mark, [mark]).save(words("Say who approved it")))
  await rtl.waitFor(() => expect(at.current.notes.count).toBe(1))
  await rtl.act(async () => expect(await at.current.editor.done()).toBe(false))
  expect(at.current.editor.on).toBe(true)
  // It opens again on its place, with its words.
  let field = at.current.notes.field(mark, [mark])
  rtl.act(() => {
    field = at.current.notes.field(mark, [mark])
  })
  expect(field.was?.text).toBe("Say who approved it")
  works = true
  await rtl.act(async () => expect(await at.current.editor.done()).toBe(true))
  expect(keep).toHaveBeenLastCalledWith("Say who approved it", mark)
  expect(at.current.notes.count).toBe(0)
})

test("Done never drops a file: it stays open and leaves the words and the file in the field", async () => {
  const keep = mock(async () => {})
  const at = await editing(keep)
  const file = new File(["x"], "invoice.png", { type: "image/png" })
  rtl.act(() => {
    at.current.notes.field(mark, [mark])
    quick.keepDraft("Like this", [file])
  })
  await rtl.act(async () => expect(await at.current.editor.done()).toBe(false))
  expect(at.current.editor.on).toBe(true)
  expect(keep).not.toHaveBeenCalled()
  expect(quick.takeDraft()?.files).toEqual([file])
})

test("a comment that waits offers no file; Ask now does, and sends it at once", async () => {
  const now = mock(
    async (_draft: MessageDraft): Promise<QuickAskResult> =>
      ({
        status: "delivered",
        where: "conversation",
      }) as QuickAskResult,
  )
  const save = mock()
  const view = rtl.render(<QuickAskHost task="p~t" agentName="Claude Code" />)
  rtl.act(() =>
    quick.openQuickAsk({
      kind: "artifact",
      place: "Pay",
      quote: "Pay",
      at: { x: 10, y: 10 },
      context: async () => request(),
      note: { save, wordsOnly: true },
      now,
    }),
  )
  expect(view.queryByRole("button", { name: "Attach files" })).toBeNull()
  rtl.fireEvent.click(view.getByRole("radio", { name: "Ask now" }))
  expect(view.getByRole("button", { name: "Attach files" })).toBeTruthy()
  const file = new File(["x"], "invoice.png", { type: "image/png" })
  const picker = document.querySelector('input[type="file"]') as HTMLInputElement
  rtl.fireEvent.change(picker, { target: { files: [file] } })
  rtl.fireEvent.change(view.getByRole("textbox"), { target: { value: "Like this" } })
  rtl.fireEvent.click(view.getByRole("button", { name: /^Send to/ }))
  await rtl.waitFor(() => expect(now).toHaveBeenCalledTimes(1))
  expect(now.mock.calls[0]?.[0]).toMatchObject({ text: "Like this", files: [file] })
  expect(save).not.toHaveBeenCalled()
})

test("tried again and still on its way: Done waits for that one save and makes no second", async () => {
  let answer = () => {}
  let works = false
  const keep = mock(async () => {
    if (!works) throw new Error("The App is offline")
    await new Promise<void>((resolve) => {
      answer = resolve
    })
  })
  const at = await editing(keep)
  rtl.act(() => at.current.notes.field(mark, [mark]).save(words("Say who approved it")))
  await rtl.waitFor(() => expect(keep).toHaveBeenCalledTimes(1))
  await rtl.act(async () => {})
  expect(at.current.notes.count).toBe(1)
  works = true
  let again = at.current.notes.field(mark, [mark])
  rtl.act(() => {
    again = at.current.notes.field(mark, [mark])
  })
  expect(again.was?.text).toBe("Say who approved it")
  rtl.act(() => again.save(words("Say who approved it, and when")))
  let ended: boolean | undefined
  rtl.act(() => void at.current.editor.done().then((said) => (ended = said)))
  await rtl.act(async () => void (await new Promise((later) => setTimeout(later, 30))))
  expect([ended, keep.mock.calls.length, at.current.notes.count]).toEqual([undefined, 2, 1])
  await rtl.act(async () => answer())
  await rtl.waitFor(() => expect(ended).toBe(true))
  expect(keep).toHaveBeenCalledTimes(2)
  expect(at.current.notes.count).toBe(0)
})

test("the Plan's comments are its own until the planner has them", async () => {
  const { editTold } = await import("../../src/ui/steps/stop/edit-told.ts")
  const { useQuickAskReceiver } = await import("../../src/ui/quick-ask/deliver.ts")
  for (const got of [true, false]) {
    const { promise, resolve } = Promise.withResolvers<boolean>()
    const drafts: MessageDraft[] = []
    const { result } = rtl.renderHook(() => {
      useQuickAskReceiver("p~t", true, async (draft) => {
        drafts.push(draft)
        return { status: "queued", where: "conversation", received: promise }
      })
      return useStopNotes({
        page: `task:p~t:plan-${got}`,
        keep: undefined,
        edit: editTold({
          ...{ task: "p~t", file: "artifacts/page-plan.html", plan: true, open: true },
          ...{ waits: false, ask: { task: "p~t", mark: (() => {}) as never } },
          ...{ api: undefined, reload: undefined },
        }),
      })
    })
    rtl.act(() => result.current.field(mark, [mark]).save(words("Say who approved it")))
    let sent: Awaited<ReturnType<NonNullable<typeof result.current.deliver>>> | undefined
    await rtl.act(async () => {
      sent = await result.current.deliver?.([], true)
    })
    expect(drafts.map(({ recorded }) => recorded)).toEqual([true])
    expect(sent?.received).toBeDefined()
    expect([result.current.queued, result.current.count]).toEqual([true, 1])
    await rtl.act(async () => resolve(got))
    expect([result.current.queued, result.current.count]).toEqual([false, got ? 0 : 1])
    rtl.cleanup()
  }
})
