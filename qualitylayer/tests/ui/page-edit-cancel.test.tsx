// Cancel in Edit from the App's side, over a page that is really changed: both ways a count of changes was
// wrong about how far the page is from where Edit was opened.

import { afterAll, afterEach, beforeEach, expect, test } from "bun:test"
import { demoPageEdit } from "../../src/ui/demo/page-edit.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { usePageEditor } = await import("../../src/ui/artifact/edit/use-page-editor.ts")
type PageEditor = import("../../src/ui/artifact/edit/use-page-editor.ts").PageEditor

const realFetch = globalThis.fetch
const PAGE = "<!doctype html><html><body><h1>Bill</h1><p>Pay per seat</p></body></html>"
let shown = PAGE
beforeEach(() => {
  sessionStorage.clear()
  shown = PAGE
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const said = typeof init?.body === "string" ? JSON.parse(init.body) : {}
    const answer = await demoPageEdit(new URL(url, "http://app").pathname, async () => said, {
      artifactPage: async () => PAGE,
    })
    return Response.json({ ok: true, ...answer })
  }) as typeof fetch
})
afterEach(() => rtl.cleanup())
afterAll(() => {
  globalThis.fetch = realFetch
  unmountDom(rtl)
})

async function editor(file: string) {
  const { result, rerender } = rtl.renderHook(() => {
    const at: PageEditor = usePageEditor({
      where: { scope: "task", id: "p~t" },
      file,
      html: shown,
      can: true,
      tell: (data) => {
        if (data.kind === "edit-keep") queueMicrotask(() => at.onSaid({ kind: "edit-kept" }))
      },
      onPage: (html) => {
        shown = html
      },
    })
    return at
  })
  const now = () => result.current
  const units = () => now().frame?.units ?? []
  const settled = async (has: () => boolean) => {
    await rtl.waitFor(() => expect(has()).toBe(true))
    rerender()
  }
  const last = () => units().at(-1)
  return {
    now,
    open: async () => {
      rtl.act(() => now().start())
      await settled(() => units().length > 0)
    },
    type: async (words: string) => {
      const { id = "", text = "" } = last() ?? {}
      rtl.act(() => now().onSaid({ kind: "edit-text", unit: id, was: text, runs: [words] }))
      await settled(() => shown.includes(words))
    },
    centre: async () => {
      const { id = "", text = "" } = last() ?? {}
      const look = {
        align: "left",
        space: 0,
        spaceBy: "margin-top",
        canAlign: true,
        canSpace: true,
      }
      rtl.act(() =>
        now().onSaid({ kind: "edit-chosen", chosen: { unit: id, text, ...look } as never }),
      )
      rtl.act(() => now().look("text-align", "center"))
      await settled(() => shown.includes("center"))
    },
    leave: async (how: "done" | "cancel") => {
      await rtl.act(async () => void (await now()[how]()))
      await settled(() => !now().on)
    },
  }
}

test("undone, then something else typed: Cancel brings back what was saved before", async () => {
  const page = await editor("artifacts/undone.html")
  await page.open()
  await page.type("Pay per request")
  await page.leave("done")
  const before = shown
  await page.open()
  rtl.act(() => page.now().undo())
  await rtl.waitFor(() => expect(shown).toBe(PAGE))
  await page.type("Pay per call")
  await page.leave("cancel")
  expect(shown).toBe(before)
})

test("the look it has already, chosen again: Cancel leaves it", async () => {
  const page = await editor("artifacts/centred.html")
  await page.open()
  await page.centre()
  await page.leave("done")
  const before = shown
  await page.open()
  await page.centre()
  await page.leave("cancel")
  expect(before).toContain("center")
  expect(shown).toBe(before)
})

test("until the page's changes are read, Cancel and Done wait", async () => {
  const answer = globalThis.fetch
  let read = () => {}
  const waits = new Promise<void>((resolve) => {
    read = resolve
  })
  globalThis.fetch = (async (...asked: Parameters<typeof fetch>) => {
    await waits
    return answer(...asked)
  }) as typeof fetch
  const page = await editor("slow.html")
  rtl.act(() => page.now().start())
  expect(page.now().finishing).toBe(true)
  read()
  await rtl.waitFor(() => expect(page.now().finishing).toBe(false))
  expect(page.now().frame?.units.length).toBeGreaterThan(0)
})
