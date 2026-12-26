import { afterAll, afterEach, expect, test } from "bun:test"
import type { ComponentProps } from "react"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
// Loaded after the DOM exists: the card's dialog does not open if its library was read before it.
const { readBridge } = await import("../../src/ui/artifact/ArtifactPageFrame.tsx")
const { ArtifactPage } = await import("../../src/ui/artifact/ArtifactPage.tsx")
const { ArtifactPreview } = await import("../../src/ui/artifact/ArtifactPreview.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

async function canvasFixture(section?: string) {
  const previous = globalThis.ResizeObserver
  const callbacks = new Set<() => void>()
  class Observer {
    constructor(private read: () => void) {
      callbacks.add(read)
    }
    observe() {}
    unobserve() {}
    disconnect() {
      callbacks.delete(this.read)
    }
  }
  globalThis.ResizeObserver = Observer as unknown as typeof ResizeObserver
  const props: ComponentProps<typeof ArtifactPage> = {
    title: "Long artifact",
    artifact: null,
    html: "<html><body>Owned long-page fixture</body></html>",
    back: { label: "Plan", onClick: () => {} },
    onOpenBrowser: () => {},
    fullScreen: false,
    onFullScreen: () => {},
    ...(section ? { section } : {}),
  }
  const view = rtl.render(<ArtifactPage {...props} />)
  const canvas = await view.findByTestId("artifact-canvas")
  const iframe = view.getByTestId("artifact-page-frame") as HTMLIFrameElement
  let room = 934
  Object.defineProperties(canvas, {
    clientWidth: { configurable: true, get: () => room },
    clientHeight: { configurable: true, value: 566 },
    scrollHeight: {
      configurable: true,
      get: () =>
        Math.ceil(
          Number.parseFloat(canvas.querySelector<HTMLElement>(".dg-stage")?.style.height ?? "0"),
        ) + 48,
    },
  })
  const move = (options: ScrollToOptions) => {
    canvas.scrollTop = Math.max(
      0,
      Math.min(options.top ?? canvas.scrollTop, canvas.scrollHeight - canvas.clientHeight),
    )
    canvas.scrollLeft = Math.max(0, options.left ?? canvas.scrollLeft)
  }
  canvas.scrollTo = move as typeof canvas.scrollTo
  canvas.scrollBy = ((options: ScrollToOptions) =>
    move({
      top: canvas.scrollTop + (options.top ?? 0),
      left: canvas.scrollLeft + (options.left ?? 0),
    })) as typeof canvas.scrollBy
  const measure = async (width: number) => {
    room = width
    await rtl.act(async () => {
      for (const read of callbacks) read()
    })
  }
  const say = async (data: object) => {
    await rtl.act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", { origin: "null", source: iframe.contentWindow, data }),
      )
    })
  }
  await measure(room)
  await say({
    type: "ql:artifact",
    kind: "layout",
    size: { width: 2600, height: 6000 },
    sections: [
      { id: "finish", label: "Final control", top: 5700, left: 2200, width: 100, height: 44 },
    ],
  })
  const scale = () => Number(canvas.dataset.scale)
  const targetInView = () => {
    const top = 24 + 5700 * scale() - canvas.scrollTop
    expect(top).toBeGreaterThanOrEqual(0)
    expect(top + 44 * scale()).toBeLessThanOrEqual(canvas.clientHeight)
  }
  return {
    view,
    canvas,
    props,
    measure,
    say,
    scale,
    targetInView,
    anchor: () => say({ type: "ql:artifact", kind: "anchor", x: 2200, y: 5700 }),
    dispose() {
      view.unmount()
      globalThis.ResizeObserver = previous
    },
  }
}

test("an explicit fragment remains visible through closing-sidebar Fit changes and window resizing", async () => {
  const f = await canvasFixture()
  try {
    await f.anchor()
    await f.measure(1024)
    rtl.fireEvent.scroll(f.canvas)
    f.targetInView()
    await f.measure(1224)
    f.targetInView()
    await f.measure(1024)
    f.targetInView()
  } finally {
    f.dispose()
  }
})

for (const input of ["wheel", "frame pan", "zoom", "source change"] as const)
  test(`${input} takes precedence over the earlier fragment on later Fit changes`, async () => {
    const f = await canvasFixture()
    try {
      await f.anchor()
      await f.measure(1024)
      if (input === "frame pan") {
        await f.say({ type: "ql:artifact", kind: "scroll", x: 0, y: -400, unit: 0 })
      } else {
        if (input === "zoom") {
          rtl.fireEvent.click(f.view.getByRole("button", { name: "Zoom in" }))
          rtl.fireEvent.click(f.view.getByTestId("artifact-zoom"))
        }
        if (input === "source change") {
          f.view.rerender(
            <ArtifactPage {...f.props} html="<html><body>Replacement page</body></html>" />,
          )
        }
        f.canvas.scrollTop = 300
        if (input === "wheel") rtl.fireEvent.wheel(f.canvas, { deltaY: -400 })
      }
      const wanted = (f.canvas.scrollTop - 24) / f.scale()
      await f.measure(1224)
      expect((f.canvas.scrollTop - 24) / f.scale()).toBeCloseTo(wanted, 4)
    } finally {
      f.dispose()
    }
  })

test("a focused section keeps its exact target through automatic Fit changes", async () => {
  const f = await canvasFixture("finish")
  try {
    await f.measure(1024)
    await f.measure(1224)
    f.targetInView()
  } finally {
    f.dispose()
  }
})

test("artifact scroll messages retain finite bounded deltas and known units only", () => {
  expect(readBridge({ type: "ql:artifact", kind: "scroll", x: -120.5, y: 640, unit: 0 })).toEqual({
    kind: "scroll",
    scroll: { x: -120.5, y: 640, unit: 0 },
  })
  for (const bad of [
    { x: Infinity },
    { y: NaN },
    { x: 4097 },
    { y: -4097 },
    { unit: "pixels" },
    { unit: 9 },
  ])
    expect(
      readBridge({ type: "ql:artifact", kind: "scroll", x: 0, y: 1, unit: 0, ...bad }),
    ).toBeNull()
  expect(readBridge({ type: "other", kind: "scroll", x: 0, y: 1, unit: 0 })).toBeNull()
})

test("the card opens at its section and its body scrolls through the whole page", async () => {
  const section = { id: "menu", label: "Menu open", top: 1200, left: 40, width: 1000, height: 320 }
  const later = { id: "agent", label: "Agent tab", top: 2000, left: 40, width: 1000, height: 300 }
  const view = rtl.render(
    <ArtifactPreview
      path="artifacts/settings.html#menu"
      load={async () => "<title>Page</title>"}
    />,
  )
  const frame = (await view.findByTestId("artifact-page-frame")) as HTMLIFrameElement
  rtl.act(() =>
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: "null",
        source: frame.contentWindow,
        data: {
          type: "ql:artifact",
          kind: "layout",
          size: { width: 1280, height: 2400 },
          sections: [section, later],
        },
      }),
    ),
  )
  rtl.fireEvent.click(view.getByRole("button", { name: "Open in card" }))
  const body = await view.findByTestId("artifact-preview-body")
  const page = view.getByTestId("artifact-preview-page")
  // The body is the card's scroller, and the page in it is whole: the old card cut it at the section.
  expect(body.style.overflowY).toBe("auto")
  expect(Number.parseFloat(page.style.height)).toBeGreaterThanOrEqual(later.top + later.height)
  // It opens a little above the referenced section...
  expect(body.scrollTop).toBe(16 + section.top - 12)
  // ...and scrolling on to a later section stays where the person put it.
  body.scrollTop = 16 + later.top - 12
  rtl.fireEvent.scroll(body)
  expect(body.scrollTop).toBe(16 + later.top - 12)
  rtl.fireEvent.click(view.getByRole("button", { name: "Close fullscreen" }))
  await rtl.waitFor(() => expect(view.queryByTestId("artifact-preview-overlay")).toBeNull())
})

test("a card for a whole page opens at its top and carries Open full size with its icon", async () => {
  const open = () => {}
  const view = rtl.render(
    <ArtifactPreview
      path="artifacts/settings.html"
      onOpen={open}
      load={async () => "<title>Page</title>"}
    />,
  )
  await view.findByTestId("artifact-page-frame")
  await rtl.waitFor(() =>
    expect((view.getByRole("button", { name: "Open in card" }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  )
  rtl.fireEvent.click(view.getByRole("button", { name: "Open in card" }))
  const body = await view.findByTestId("artifact-preview-body")
  expect(body.scrollTop).toBe(0)
  const full = rtl.within(await view.findByTestId("artifact-preview-overlay")).getByRole("button", {
    name: "Open full size",
  })
  expect(full.querySelector("svg")).not.toBeNull()
  rtl.fireEvent.click(full)
  await rtl.waitFor(() => expect(view.queryByTestId("artifact-preview-overlay")).toBeNull())
})
