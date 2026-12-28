// A page the person changes by hand: their own version read back is no news, unless the page went back to
// it after somebody else's version or an earlier one was put back.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { mixedVersion, versionMark } from "../../src/core/stop/page-stamp.ts"
import type { ArtifactManager } from "../../src/ui/artifact/ArtifactManage.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { previewCache } = await import("../../src/ui/artifact/preview-cache.ts")
const { useDrawnPage } = await import("../../src/ui/steps/stop/use-drawn-page.ts")
const { useBlankPage } = await import("../../src/ui/steps/stop/use-blank-page.ts")
const { useArtifactEditor } = await import("../../src/ui/artifact/edit/use-artifact-editor.ts")

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
  rtl.cleanup()
})
afterAll(() => unmountDom(rtl))

/** A stop's page over a file whose reads are answered when the test says so. */
async function drawn(first: string, isReading = () => false, isWriting = isReading) {
  const reads: ((html: string) => void)[] = []
  const load = () => new Promise<string>((resolve) => reads.push(resolve))
  const hook = rtl.renderHook(
    ({ signal }: { signal: string }) =>
      useDrawnPage({
        host: { load },
        file: "page-plan.html",
        signal,
        isReading,
        isWriting,
      }),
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
  const type = (html: string, redraw = false) => rtl.act(() => page().adopt(html, { redraw }))
  const disk = async (html: string) => {
    moved()
    await answer(html)
    settle()
  }
  await answer(first)
  return { page, moved, answer, settle, type, disk, unmount: hook.unmount }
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

for (const saved of [true, false])
  test(`a page read before the change in it is ${saved ? "answered keeps the frame being typed in" : "refused takes its place then"}`, async () => {
    const { hook, editor, page } = await artifact([])
    const before = page().n
    let answer = (_: Response) => {}
    globalThis.fetch = (() =>
      new Promise<Response>((resolve) => {
        answer = resolve
      })) as unknown as typeof fetch
    await rtl.act(async () =>
      editor()?.onSaid({ kind: "edit-text", unit: "text-1", was: "first", runs: ["one"] }),
    )
    // The file is written and read again before the App hears that its change is in.
    hook.rerender({ html: "<p>one</p>" })
    expect(page()).toMatchObject({ html: "<p>first</p>", drawn: "<p>first</p>", n: before })
    const state = { locked: null, units: [], canUndo: true, canRedo: false, changes: [] }
    const said = saved
      ? { ok: true, revision: "one", html: "<p>one</p>", ...state }
      : { ok: false, error: { code: "x", message: "No" } }
    await rtl.act(async () => answer(Response.json(said, { status: saved ? 200 : 500 })))
    expect(page()).toMatchObject({
      html: "<p>one</p>",
      drawn: saved ? "<p>first</p>" : "<p>one</p>",
    })
    expect(page().n).toBe(before)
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

test("a page read behind a remembered one waits while the person reads on", async () => {
  const text = "remembered"
  const host = {
    load: async () => "news",
    cache: { read: () => ({ text }), write: () => {} },
  } as unknown as Parameters<typeof useDrawnPage>[0]["host"]
  const hook = rtl.renderHook(() =>
    useDrawnPage({
      ...{ host, file: "page-plan.html", signal: "0" },
      ...{ isReading: () => true },
    }),
  )
  await rtl.waitFor(() => expect(hook.result.current.newer?.html).toBe("news"))
  expect(hook.result.current).toMatchObject({ shown: { html: "remembered" }, next: null })
})

test("a change that is saved after the person left stands on the page they came back to", async () => {
  const left = await drawn("first")
  const { adopt } = left.page()
  left.unmount()
  const back = await drawn("first")
  rtl.act(() => adopt("mine", { redraw: false }))
  // It is read again, so whatever was saved last is what stands there.
  await back.answer("mine")
  back.settle()
  expect(back.page()).toMatchObject({ shown: { html: "mine" }, newer: null })
})

for (const writes of [false, true])
  test(`words saved after they came back ${writes ? "wait while they write again" : "stand there, also further down the page"}`, async () => {
    const left = await drawn("first")
    const { adopt } = left.page()
    left.unmount()
    const back = await drawn(
      "first",
      () => true,
      () => writes,
    )
    rtl.act(() => adopt("mine", { redraw: false }))
    await back.answer("mine")
    back.settle()
    expect(back.page()).toMatchObject({
      shown: { html: writes ? "first" : "mine" },
      newer: writes ? { html: "mine" } : null,
    })
    // Only that read was theirs: what an agent draws next waits as ever.
    back.moved()
    await back.answer("agent")
    expect(back.page().newer?.html).toBe("agent")
  })

test("a page whose change is on its way is read when it is opened again, not remembered", async () => {
  let disk = "first"
  const cache = previewCache({}, "me")
  const host = { load: (file: string) => cache.load(file, async () => disk), cache }
  const visit = async () => {
    const hook = rtl.renderHook(() =>
      useDrawnPage({ host, file: "page-plan.html", signal: "0", isReading: () => true }),
    )
    const start = hook.result.current.shown?.html
    await rtl.act(async () => {})
    return { start, page: () => hook.result.current, unmount: hook.unmount }
  }
  const one = await visit()
  one.page().changing()
  disk = "mine"
  one.unmount()
  const two = await visit()
  expect(two.start).toBeUndefined()
  expect(two.page()).toMatchObject({ shown: { html: "mine" }, newer: null })
})

test("a version still being laid out waits once the person begins to read or write", async () => {
  let reading = false
  const { page, moved, answer, settle } = await drawn("first", () => reading)
  moved()
  await answer("agent")
  reading = true
  settle()
  expect(page()).toMatchObject({ shown: { html: "first" }, next: null, newer: { html: "agent" } })
  rtl.act(() => page().showNewer())
  settle()
  expect(page()).toMatchObject({ shown: { html: "agent" }, newer: null })
})

test("what waits is never older than what the person wrote since", async () => {
  const { page, moved, answer, type } = await drawn("first", () => true)
  moved()
  await answer("agent")
  type("agent and mine")
  expect(page()).toMatchObject({
    shown: { html: "agent and mine", drawn: "first" },
    newer: { html: "agent and mine" },
  })
  moved()
  await answer("agent and mine")
  expect(page().newer?.html).toBe("agent and mine")
})

test("the page has settled once nothing is read, laid out or waiting", async () => {
  let reading = false
  const { page, moved, answer, settle } = await drawn("first", () => reading)
  expect(page().settled).toBe(true)
  moved()
  expect(page().settled).toBe(false)
  await answer("second")
  expect(page().settled).toBe(false)
  reading = true
  settle()
  expect(page()).toMatchObject({ settled: false, newer: { html: "second" } })
  rtl.act(() => page().showNewer())
  settle()
  expect(page()).toMatchObject({ settled: true, shown: { html: "second" } })
})

test("a change made on a version that never stood here does not count as seen", async () => {
  const version = (words: string, digit: string) => `${words}${versionMark(digit.repeat(64))}`
  const { page, moved, answer } = await drawn(version("old", "a"), () => true)
  // Somebody wrote b; the read of it is still on its way when the person's change of it is back.
  moved()
  const mine = version("new and mine", "c")
  rtl.act(() => page().adopt(mine, { redraw: false, from: "b".repeat(64) }))
  await answer(version("new", "b"))
  expect(page()).toMatchObject({ shown: { html: version("old", "a") }, newer: { html: mine } })
  // The next change of theirs is made on c: it is on this page once they looked at it.
  rtl.act(() => page().showNewer())
  rtl.act(() => page().promote(page().next?.n ?? -1))
  const next = version("new and mine twice", "d")
  rtl.act(() => page().adopt(next, { redraw: false, from: "c".repeat(64) }))
  expect(page()).toMatchObject({ shown: { html: next, drawn: mine }, newer: null })
})

test("words of the person on a version that lacks them are no version, until the page is drawn anew", async () => {
  const { page, moved, answer, settle } = await drawn("old", () => false)
  const seen: (string | undefined)[] = []
  const old = `old${versionMark("a".repeat(64))}`
  moved()
  await answer(old)
  settle()
  moved()
  // Made on the agent's version, which is still read: the frame shows old with their words in it.
  rtl.act(() =>
    page().adopt(`new and mine${versionMark("c".repeat(64))}`, {
      redraw: false,
      from: "b".repeat(64),
    }),
  )
  await answer("late")
  expect(page().shown).toMatchObject({ html: old, mixed: true })
  rtl.renderHook(() =>
    useBlankPage(
      page().shown,
      () => {},
      (version) => seen.push(version),
    ),
  )
  expect(seen).toEqual([mixedVersion("a".repeat(64))])
  // The agent takes everything back: the very page that was here still has to replace the frame.
  moved()
  await answer(old)
  expect(page().next?.html).toBe(old)
  settle()
  expect(page().shown?.mixed).toBeUndefined()
})

test("Undo is drawn, also when the version it goes back to is read first", async () => {
  const { page, moved, answer, settle } = await drawn("price", () => true)
  rtl.act(() => page().adopt("price revised", { redraw: false }))
  rtl.act(() => page().adopt("price", { redraw: true }))
  moved()
  await answer("price")
  settle()
  expect(page().shown).toMatchObject({ html: "price" })
  expect(page().shown?.drawn).toBeUndefined()
})

test("a save that comes back after the person left is never what a later visit starts from", async () => {
  let disk = "first"
  const cache = previewCache({}, "me")
  const visit = async () => {
    const hook = rtl.renderHook(() =>
      useDrawnPage({
        ...{ host: { load: (file) => cache.load(file, async () => disk), cache } },
        ...{ file: "page-plan.html", signal: "0", isReading: () => false },
      }),
    )
    const start = hook.result.current.shown?.html
    await rtl.act(async () => {})
    return { ...hook, start, page: () => hook.result.current }
  }
  const one = await visit()
  const late = one.page().adopt
  one.unmount()
  const two = await visit()
  disk = "saved 2"
  rtl.act(() => two.page().adopt("saved 2", { redraw: false }))
  rtl.act(() => late("saved 1", { redraw: false }))
  await rtl.act(async () => {})
  expect(two.page().shown?.html).toBe("saved 2")
  two.unmount()
  // Also when nobody has the page open.
  rtl.act(() => late("saved 1", { redraw: false }))
  const three = await visit()
  expect(three.start).toBeUndefined()
  expect(three.page().shown?.html).toBe("saved 2")
})
