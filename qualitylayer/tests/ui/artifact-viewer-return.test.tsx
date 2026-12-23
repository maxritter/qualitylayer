// The viewer keeps its measurements and theme right when the App changes around it: the design canvas
// takes the page's place and gives it back, and the App applies its theme after the page is drawn.

import { afterAll, afterEach, expect, test } from "bun:test"
import { useRef } from "react"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { useArtifactTheme, useCanvasMeasurements } = await import(
  "../../src/ui/artifact/artifact-page-hooks.ts"
)
afterEach(() => {
  rtl.cleanup()
  document.documentElement.classList.remove("dark")
})
afterAll(() => unmountDom(rtl))

const watched = new Set<Element>()
class Watcher {
  constructor(private readonly changed: () => void) {}
  observe(el: Element) {
    watched.add(el)
    this.changed()
  }
  disconnect() {
    watched.clear()
  }
}

function Viewer({ inCanvas }: { inCanvas: boolean }) {
  const canvas = useRef<HTMLElement | null>(null)
  const toolbar = useRef<HTMLDivElement | null>(null)
  const { room } = useCanvasMeasurements({
    canvas,
    toolbar,
    overview: false,
    inCanvas,
    toolbarHost: null,
    fullScreen: false,
  })
  return (
    <>
      <div ref={toolbar} />
      {inCanvas ? <p>canvas</p> : <section ref={canvas} data-testid="page" />}
      <output>{room}</output>
    </>
  )
}

test("leaving the design canvas measures the page's new element, so Fit fits again", () => {
  const real = globalThis.ResizeObserver
  globalThis.ResizeObserver = Watcher as unknown as typeof ResizeObserver
  const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth")
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get() {
      return (this as HTMLElement).isConnected ? 1208 : 0
    },
  })
  try {
    const view = rtl.render(<Viewer inCanvas={false} />)
    view.rerender(<Viewer inCanvas />)
    expect(view.container.querySelector("output")?.textContent).toBe("1208")
    view.rerender(<Viewer inCanvas={false} />)
    expect(watched.has(view.getByTestId("page"))).toBe(true)
  } finally {
    globalThis.ResizeObserver = real
    if (width) Object.defineProperty(HTMLElement.prototype, "clientWidth", width)
    else Reflect.deleteProperty(HTMLElement.prototype, "clientWidth")
  }
})

function Theme() {
  const [theme, pick] = useArtifactTheme()
  return (
    <button type="button" onClick={() => pick("light")}>
      {theme}
    </button>
  )
}

test("an artifact opened by a link follows the App's theme when it arrives, until one is picked", async () => {
  const view = rtl.render(<Theme />)
  expect(view.getByRole("button").textContent).toBe("light")
  document.documentElement.classList.add("dark")
  await rtl.waitFor(() => expect(view.getByRole("button").textContent).toBe("dark"))
  rtl.fireEvent.click(view.getByRole("button"))
  expect(view.getByRole("button").textContent).toBe("light")
})
