// A page the person changes by hand: their own version read back is no news, unless the page went back to
// it after somebody else's version or an earlier one was put back.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { ArtifactManager } from "../../src/ui/artifact/ArtifactManage.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { useDrawnPage } = await import("../../src/ui/steps/stop/use-drawn-page.ts")
const { useArtifactEditor } = await import("../../src/ui/artifact/edit/use-artifact-editor.ts")

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
  rtl.cleanup()
})
afterAll(() => unmountDom(rtl))

/** A stop's page over a file whose reads are answered when the test says so. */
async function drawn(first: string) {
  const reads: ((html: string) => void)[] = []
  const load = () => new Promise<string>((resolve) => reads.push(resolve))
  const hook = rtl.renderHook(
    ({ signal }: { signal: string }) =>
      useDrawnPage({ host: { load }, file: "page-plan.html", signal, isReading: () => false }),
    { initialProps: { signal: "0" } },
  )
  const page = () => hook.result.current
  let signal = 0
  /** The page's revision moved: it is read again. The answer comes with `answer`. */
  const moved = () => {
    signal += 1
    hook.rerender({ signal: String(signal) })
  }
  const answer = (html: string) => rtl.act(async () => reads.shift()?.(html))
  /** What was laid out behind takes its place, as the frame does it. */
  const settle = () => rtl.act(() => page().promote(page().next?.n ?? -1))
  const type = (html: string, redraw = false) => rtl.act(() => page().adopt(html, redraw))
  const disk = async (html: string) => {
    moved()
    await answer(html)
    settle()
  }
  await answer(first)
  return { page, moved, answer, settle, type, disk }
}

test("a stop's page goes back to the person's version when the agent takes its own back", async () => {
  const { page, type, disk } = await drawn("first")
  type("mine")
  await disk("mine")
  await disk("agent")
  expect(page().shown?.html).toBe("agent")
  await disk("mine")
  expect(page().shown?.html).toBe("mine")
})

test("a stop's page shows an earlier version of the person's own once it is put back", async () => {
  const { page, type, disk } = await drawn("first")
  type("one")
  type("two")
  await disk("two")
  await disk("one")
  expect(page().shown?.html).toBe("one")
})

test("a read that was on its way while the person typed on changes nothing", async () => {
  const { page, moved, answer, type } = await drawn("first")
  type("one")
  moved()
  type("two")
  await answer("one")
  expect(page()).toMatchObject({ shown: { html: "two" }, next: null, newer: null })
})

test("Undo is drawn once, also when its version is read before it is laid out", async () => {
  const { page, moved, answer, settle, type } = await drawn("first")
  type("one")
  type("first", true)
  const drawing = page().next?.n
  moved()
  await answer("first")
  expect(page().next?.n).toBe(drawing)
  settle()
  expect(page().shown?.html).toBe("first")
})

/** An artifact in its viewer with Edit open; every text typed is answered with the next page. */
async function artifact(answers: string[]) {
  const units = [{ id: "text-1", tag: "p", text: "first", nth: 0, of: 1, parts: [] }]
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    const html = init?.method === "POST" ? answers.shift() : undefined
    const state = { locked: null, units, canUndo: false, canRedo: false, changes: [] }
    return Response.json({ ok: true, revision: html ?? "first", html, ...state })
  }) as typeof fetch
  const manager = {
    where: { scope: "project", id: "p" },
    file: "shop/index.html",
    onChanged: mock(),
  } as unknown as ArtifactManager
  const tellRef = { current: null }
  const hook = rtl.renderHook(
    ({ html, failed = false }: { html: string | null; failed?: boolean }) =>
      useArtifactEditor({ manager, html, failed, can: html !== null || !failed, tellRef }),
    { initialProps: { html: "<p>first</p>" } as { html: string | null; failed?: boolean } },
  )
  const editor = () => hook.result.current.editor
  const page = () => hook.result.current.page
  rtl.act(() => editor()?.start())
  await rtl.waitFor(() => expect(editor()?.frame?.units).toEqual(units))
  const type = async (words: string) => {
    rtl.act(() =>
      editor()?.onSaid({ kind: "edit-text", unit: "text-1", was: "first", runs: [words] }),
    )
    await rtl.waitFor(() => expect(page().html).toBe(`<p>${words}</p>`))
  }
  return { hook, editor, page, type }
}

test("an artifact shows an earlier version of the person's own once it is put back", async () => {
  const { hook, page, type } = await artifact(["<p>one</p>", "<p>two</p>"])
  await type("one")
  await type("two")
  // The read of the first change arrives after the second one was typed.
  hook.rerender({ html: "<p>one</p>" })
  expect(page().html).toBe("<p>two</p>")
  hook.rerender({ html: "<p>two</p>" })
  expect(page()).toMatchObject({ html: "<p>two</p>", drawn: "<p>first</p>" })
  hook.rerender({ html: "<p>one</p>" })
  expect(page()).toMatchObject({ html: "<p>one</p>", drawn: "<p>one</p>" })
})

test("the page as it was before the person typed is loaded anew when it is put back", async () => {
  const { hook, page, type } = await artifact(["<p>one</p>"])
  await type("one")
  hook.rerender({ html: "<p>one</p>" })
  const before = page().n
  hook.rerender({ html: "<p>first</p>" })
  expect(page()).toMatchObject({ html: "<p>first</p>", drawn: "<p>first</p>" })
  expect(page().n).toBe(before + 1)
})

test("Edit stays open while the page is read again, and ends when it cannot be read", async () => {
  const { hook, editor, page, type } = await artifact(["<p>one</p>", "<p>two</p>"])
  hook.rerender({ html: null })
  expect(editor()?.on).toBe(true)
  hook.rerender({ html: "<p>first</p>" })
  await type("one")
  // A Library artifact has no page between its saved change and the read of it.
  hook.rerender({ html: null })
  expect(editor()?.on).toBe(true)
  expect(page()).toMatchObject({ html: "<p>one</p>", drawn: "<p>first</p>" })
  await type("two")
  hook.rerender({ html: "<p>two</p>" })
  expect(page()).toMatchObject({ html: "<p>two</p>", drawn: "<p>first</p>" })
  hook.rerender({ html: null, failed: true })
  expect(page().html).toBeNull()
  await rtl.waitFor(() => expect(editor()?.on ?? false).toBe(false))
})
