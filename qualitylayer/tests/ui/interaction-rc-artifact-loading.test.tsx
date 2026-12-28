import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { Artifact } from "../../src/core/artifact/format.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { answerPageEdit } from "../helpers/page-edit-answer.ts"
import { stepPageApi } from "../helpers/stepPageApi.ts"
import { SLUG } from "../helpers/stepPageFixture.ts"

const rtl = await mountDom()
const { App } = await import("../../src/ui/App.tsx")
const { publishTurn, resetTurnProjection } = await import("../../src/ui/turn/projection.ts")
const { ArtifactHostProvider, ArtifactPreview } = await import(
  "../../src/ui/artifact/ArtifactPreview.tsx"
)
const { previewCache } = await import("../../src/ui/artifact/preview-cache.ts")
const restoreFetch = answerPageEdit()
afterEach(() => {
  rtl.cleanup()
  resetTurnProjection()
  localStorage.clear()
  window.history.replaceState(null, "", "/")
})

test("the initial turn snapshot keeps an artifact's quick field and its words", async () => {
  const world = stepPageApi("plan")
  const id = `proj~${SLUG}`
  window.history.replaceState(null, "", `/#/task/${id}/artifacts%2Fbuilder-editor.html`)
  const view = rtl.render(<App api={world.api} events={false} />)
  const frame = (await view.findByTestId("artifact-page-frame")) as HTMLIFrameElement
  await rtl.waitFor(() => expect(frame.getAttribute("srcdoc")).toBeTruthy())
  rtl.fireEvent.click(await view.findByTestId("artifact-edit"))
  await view.findByTestId("edit-done")
  rtl.act(() =>
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: "null",
        source: frame.contentWindow,
        data: {
          type: "ql:artifact",
          kind: "mark",
          mark: "spot",
          x: 180,
          y: 120,
          section: "The button",
          quote: "The button",
          boxes: [],
        },
      }),
    ),
  )
  const editor = (await view.findByLabelText("Your comment")) as HTMLTextAreaElement
  const popover = view.getByTestId("quick-ask")
  rtl.fireEvent.change(editor, { target: { value: "Keep the task name here" } })
  rtl.act(() =>
    publishTurn(id, {
      batch: null,
      questions: [],
      answered: [],
      links: [],
      items: [],
      agreements: [],
      receipts: [],
    }),
  )
  expect(view.getByTestId("quick-ask")).toBe(popover)
  expect(view.getByLabelText("Your comment")).toBe(editor)
  expect(editor.value).toBe("Keep the task name here")
})
afterAll(() => {
  restoreFetch()
  return unmountDom(rtl)
})

test("a page's artifact opens before the artifact list finishes loading", async () => {
  const world = stepPageApi("plan")
  const api = {
    ...world.api,
    taskArtifacts: () => new Promise<Awaited<ReturnType<typeof world.api.taskArtifacts>>>(() => {}),
  }
  window.history.replaceState(null, "", `/#/task/proj~${SLUG}/01-plan.md`)
  const view = rtl.render(<App api={api} events={false} />)
  const slot = await view.findByTestId("artifact-preview")
  await rtl.waitFor(() => expect(slot.querySelector("iframe")?.getAttribute("srcdoc")).toBeTruthy())
  await rtl.waitFor(() =>
    expect(
      (view.getByRole("button", { name: /^Open .+ in card$/ }) as HTMLButtonElement).disabled,
    ).toBe(false),
  )
  rtl.fireEvent.click(view.getByRole("button", { name: /^Open .+ in card$/ }))
  const card = await view.findByTestId("artifact-preview-overlay")
  rtl.fireEvent.click(rtl.within(card).getByRole("button", { name: "Open full size" }))
  await rtl.waitFor(() => expect(window.location.hash).toContain("artifacts%2Fbuilder-editor.html"))
  expect(await view.findByTestId("artifact-page")).toBeTruthy()
})

test("coming back from full size puts the Plan where it was scrolled", async () => {
  const world = stepPageApi("plan")
  window.history.replaceState(null, "", `/#/task/proj~${SLUG}/01-plan.md`)
  const view = rtl.render(<App api={world.api} events={false} />)
  await view.findByTestId("artifact-preview")
  const scroller = () => document.querySelector<HTMLElement>("[data-scroll-root]")
  const kept = () =>
    Array.from({ length: localStorage.length }, (_, i) =>
      localStorage.getItem(localStorage.key(i) ?? ""),
    ).join("")
  const page = scroller()
  if (page === null) throw new Error("the Plan has no scroll root")
  page.scrollTop = 640
  rtl.fireEvent.scroll(page)
  await rtl.waitFor(() => expect(kept()).toContain("640"))
  await rtl.waitFor(() =>
    expect(
      (view.getByRole("button", { name: /^Open .+ in card$/ }) as HTMLButtonElement).disabled,
    ).toBe(false),
  )
  rtl.fireEvent.click(view.getByRole("button", { name: /^Open .+ in card$/ }))
  const card = await view.findByTestId("artifact-preview-overlay")
  rtl.fireEvent.click(rtl.within(card).getByRole("button", { name: "Open full size" }))
  await view.findByTestId("artifact-page")
  // The artifact is a short page: whatever the browser did with the scroll there, the Plan is back at 640.
  const there = scroller()
  if (there !== null) there.scrollTop = 0
  rtl.fireEvent.click(view.getByRole("button", { name: "Back to the Plan" }))
  await view.findAllByTestId("artifact-preview")
  await rtl.waitFor(() => expect(scroller()?.scrollTop).toBe(640))
})

// A Plan with ten embedded sections. happy-dom lays nothing out and never scrolls, so the window is
// 768 px high, the column 680 px wide and each embed 400 px apart: the first four are within one
// screen of the window (the reach is one more window), the other six are not.
const EMBEDS = 10
const files = Array.from({ length: EMBEDS }, (_, i) => `artifacts/p${i}.html`)
const SECTION = { id: "menu", label: "Menu open", top: 100, left: 0, width: 1000, height: 400 }
const owned = (file: string): Artifact =>
  ({
    file,
    name: file,
    scope: "task",
    title: file,
    purpose: "",
    changed: null,
    updated: 5_000,
    sections: [],
    width: null,
    thumb: null,
    comments: 0,
  }) as Artifact

function plan() {
  type Read = (entries: { isIntersecting: boolean; target: Element }[]) => void
  type Watch = { el: Element; options: IntersectionObserverInit | undefined; read: Read }
  const watching: Watch[] = []
  class Watcher {
    constructor(
      private read: Read,
      private options?: IntersectionObserverInit,
    ) {}
    observe(el: Element) {
      watching.push({ el, options: this.options, read: this.read })
    }
    unobserve() {}
    disconnect() {
      for (let i = watching.length - 1; i >= 0; i--)
        if (watching[i]?.read === this.read) watching.splice(i, 1)
    }
    takeRecords() {
      return []
    }
  }
  const was = {
    observer: globalThis.IntersectionObserver,
    box: Element.prototype.getBoundingClientRect,
    width: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth"),
  }
  const setObserver = (value: unknown) => {
    for (const target of [globalThis, window] as { IntersectionObserver?: unknown }[])
      target.IntersectionObserver = value
  }
  setObserver(Watcher)
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const at = Array.from(document.querySelectorAll(".dg-prv")).indexOf(this)
    const top = (at < 0 ? 0 : at) * 400
    return { top, bottom: top + 380, left: 0, right: 680, width: 680, height: 380 } as DOMRect
  }
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains("dg-prv-view") ? 680 : 0
    },
  })
  return {
    /** The observer reports the embed as in or out of the window's reach. */
    scrollTo(index: number, near: boolean) {
      const embed = document.querySelectorAll(".dg-prv")[index]
      const watch = watching.find((w) => w.el === embed)
      if (!(embed && watch)) throw new Error(`embed ${index} is not watched`)
      rtl.act(() => watch.read([{ isIntersecting: near, target: embed }]))
    },
    options: () => watching.map((w) => w.options),
    restore() {
      setObserver(was.observer)
      Element.prototype.getBoundingClientRect = was.box
      if (was.width) Object.defineProperty(HTMLElement.prototype, "clientWidth", was.width)
      else Reflect.deleteProperty(HTMLElement.prototype, "clientWidth")
    },
  }
}

const frames = () => Array.from(document.querySelectorAll<HTMLIFrameElement>("iframe"))
const shots = () => Array.from(document.querySelectorAll<HTMLElement>(".dg-prv .shot"))
const heights = () => shots().map((shot) => shot.style.height)
/** Each mounted frame says where its section is, as a page does once it has drawn. */
function drawn() {
  for (const frame of frames())
    rtl.act(() =>
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "null",
          source: frame.contentWindow,
          data: {
            type: "ql:artifact",
            kind: "layout",
            size: { width: 1440, height: 2400 },
            sections: [SECTION],
          },
        }),
      ),
    )
}

function embeds(host: {
  cache?: ReturnType<typeof previewCache>
  version?: number
  /** The artifacts' update time, and their dependency revision. */
  updated?: number
  revision?: string
  fetch: (file: string) => Promise<string>
}) {
  const cache = host.cache
  return (
    <ArtifactHostProvider
      value={{
        artifacts: files.map((file) => ({
          ...owned(file),
          ...(host.updated ? { updated: host.updated } : {}),
          ...(host.revision ? { revision: host.revision } : {}),
        })),
        identity: "task:me",
        version: host.version ?? 0,
        ...(cache ? { cache } : {}),
        load: (file) => (cache ? cache.load(file, () => host.fetch(file)) : host.fetch(file)),
        open: mock(),
      }}
    >
      {files.map((file) => (
        <ArtifactPreview key={file} path={`${file}#menu`} />
      ))}
    </ArtifactHostProvider>
  )
}

test("a Plan with ten embeds reads and draws only those near the viewport, each box at its height", async () => {
  const world = plan()
  try {
    const fetch = mock(async (file: string) => `<title>${file}</title>`)
    const view = rtl.render(embeds({ fetch }))
    await rtl.waitFor(() => expect(frames()).toHaveLength(4))
    // Nothing off-screen is read or drawn; every box holds a placeholder at the 2:1 height of an
    // average section, capped, until its page has said where its section is.
    expect(fetch).toHaveBeenCalledTimes(4)
    expect(view.container.querySelectorAll(".dg-prv-wait")).toHaveLength(EMBEDS)
    expect(heights()).toEqual(Array(EMBEDS).fill("320px"))
    // The observer looks one window beyond the scroller on both sides.
    expect(world.options().every((o) => o?.rootMargin === "100% 0px")).toBe(true)
    // Scrolling down brings the sixth near: it reads and draws, the others stay as they were.
    world.scrollTo(5, true)
    await rtl.waitFor(() => expect(frames()).toHaveLength(5))
    expect(fetch).toHaveBeenCalledTimes(5)
    expect(heights()).toEqual(Array(EMBEDS).fill("320px"))
    // One that is left far behind drops its frame and keeps its box.
    world.scrollTo(0, false)
    expect(frames()).toHaveLength(4)
    expect(shots()[0]?.style.height).toBe("320px")
    expect(fetch).toHaveBeenCalledTimes(5)
  } finally {
    world.restore()
  }
})

test("a section whose size is known keeps its height when its page loads, and again on return", async () => {
  const world = plan()
  try {
    const cache = previewCache({}, "task:me")
    const fetch = mock(async (file: string) => `<title>${file}</title>`)
    // Known from an earlier visit: 1000 x 400 in a 680 px column is 0.68, 272 px high.
    for (const file of files)
      cache.layout(file, "", { width: 1440, height: 2400, parts: [SECTION] })
    const view = rtl.render(embeds({ cache, fetch }))
    const reserved = heights()
    expect(reserved).toEqual(Array(EMBEDS).fill("272px"))
    await rtl.waitFor(() => expect(frames()).toHaveLength(4))
    drawn()
    expect(heights()).toEqual(reserved)
    // Only the four near ones were read.
    expect(fetch).toHaveBeenCalledTimes(4)
    expect(view.container.querySelectorAll(".dg-prv-wait")).toHaveLength(EMBEDS - 4)

    // Scrolling one away and back within the mount, at the same version: its page comes from the
    // cache, its frame returns, nothing is asked again and nothing moves.
    world.scrollTo(0, false)
    expect(frames()).toHaveLength(3)
    world.scrollTo(0, true)
    await rtl.waitFor(() => expect(frames()).toHaveLength(4))
    expect(fetch).toHaveBeenCalledTimes(4)
    expect(heights()).toEqual(reserved)

    // Back from full size the Plan is drawn again at the same boxes, and each near page is asked for
    // again: the person's access is checked at every mount.
    view.unmount()
    const back = rtl.render(embeds({ cache, fetch }))
    expect(heights()).toEqual(reserved)
    await rtl.waitFor(() => expect(frames()).toHaveLength(4))
    await rtl.waitFor(() => expect(fetch).toHaveBeenCalledTimes(8))

    // A task version that does not touch the artifacts reads nothing; an artifact edited, or only its
    // dependencies (a new revision at the same update time), reads the near ones again, and only them.
    back.rerender(embeds({ cache, fetch, version: 1 }))
    expect(fetch).toHaveBeenCalledTimes(8)
    back.rerender(embeds({ cache, fetch, revision: "second-dependency-stamp" }))
    await rtl.waitFor(() => expect(fetch).toHaveBeenCalledTimes(12))
    back.rerender(embeds({ cache, fetch, revision: "second-dependency-stamp", updated: 9_000 }))
    await rtl.waitFor(() => expect(fetch).toHaveBeenCalledTimes(16))
    expect(heights()).toEqual(reserved)
  } finally {
    world.restore()
  }
})
