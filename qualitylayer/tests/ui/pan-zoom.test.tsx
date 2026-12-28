// The fullscreen diagram's pan and zoom: the arithmetic (fit and centre, drag, zoom around a point, the
// range, the reach), then the viewport's events (drag, wheel, keys) on a stand-in drawing of known size.

import { afterAll, describe, expect, test } from "bun:test"
import { useState } from "react"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const math = await import("../../src/ui/reader/pan-zoom.ts")
const { PanZoomViewport, usePanZoom } = await import("../../src/ui/reader/PanZoomViewport.tsx")
afterAll(() => unmountDom(rtl))

const room = { width: 1000, height: 600 }
const content = { width: 1200, height: 300 }

describe("the view arithmetic", () => {
  test("a drawing too wide to read when fitted keeps its size and shows its beginning", () => {
    const room = { width: 600, height: 300 }
    const wide = { width: 2400, height: 200 }
    expect(math.fitView(room, wide, 1).scale).toBeLessThan(0.25)
    expect(math.fitView(room, wide, 1, 0.85)).toEqual({ scale: 0.85, x: math.FIT_PADDING, y: 65 })
    // The part in focus stands in the middle, and the end of the drawing leaves no empty edge.
    const at = (focusX: number) => math.fitView(room, { ...wide, focusX }, 1, 0.85).x
    expect(at(1200)).toBe(300 - 1200 * 0.85)
    expect(at(2400)).toBe(600 - 2400 * 0.85 - math.FIT_PADDING)
    expect(at(10)).toBe(math.FIT_PADDING)
    // One that fits is centred as before.
    const small = { width: 300, height: 200 }
    expect(math.fitView(room, small, 1, 0.85)).toEqual(math.fitView(room, small, 1))
  })

  test("fits the whole drawing with its padding and centres it", () => {
    const view = math.fitView(room, content)
    // 952 px of room across 1200 is the smaller scale (the height has 552 for 300).
    expect(view.scale).toBeCloseTo(952 / 1200, 6)
    expect(view.x + (content.width * view.scale) / 2).toBeCloseTo(room.width / 2, 6)
    expect(view.y + (content.height * view.scale) / 2).toBeCloseTo(room.height / 2, 6)
    expect(math.zoomLevel(view, room, content)).toBeCloseTo(1, 6)
  })

  test("a tall drawing is fitted by its height", () => {
    const view = math.fitView(room, { width: 200, height: 1104 })
    expect(view.scale).toBeCloseTo(0.5, 6)
  })

  test("a drag moves the drawing with the pointer", () => {
    const view = math.fitView(room, content)
    const moved = math.moveBy(view, -30, 20, room, content)
    expect(moved.x).toBeCloseTo(view.x - 30, 6)
    expect(moved.y).toBeCloseTo(view.y + 20, 6)
    expect(moved.scale).toBe(view.scale)
  })

  test("the drawing cannot be dragged out of reach", () => {
    const view = math.fitView(room, content)
    const far = math.moveBy(view, -100_000, 100_000, room, content)
    const width = content.width * view.scale
    // Some of it stays inside on each axis: at the left edge, MIN_VISIBLE px of its right end.
    expect(far.x).toBeCloseTo(math.MIN_VISIBLE - width, 6)
    expect(far.y).toBeCloseTo(room.height - math.MIN_VISIBLE, 6)
    const back = math.moveBy(far, 100_000, -100_000, room, content)
    expect(back.x).toBeCloseTo(room.width - math.MIN_VISIBLE, 6)
  })

  test("a zoom keeps the point under the pointer where it was", () => {
    const view = math.fitView(room, content)
    const at = { x: 700, y: 250 }
    // The point of the drawing under `at`, before and after.
    const under = (v: { scale: number; x: number; y: number }) => ({
      x: (at.x - v.x) / v.scale,
      y: (at.y - v.y) / v.scale,
    })
    const before = under(view)
    for (const factor of [1.25, 0.8, 2, 0.5]) {
      const after = under(math.zoomInBounds(view, view.scale * factor, at, { room, content }))
      expect(after.x).toBeCloseTo(before.x, 6)
      expect(after.y).toBeCloseTo(before.y, 6)
    }
  })

  test("a zoom around the centre of a fitted view keeps it centred", () => {
    const view = math.fitView(room, content)
    const zoomed = math.zoomInBounds(view, view.scale * math.ZOOM_STEP, math.centreOf(room), {
      room,
      content,
    })
    const width = content.width * zoomed.scale
    const height = content.height * zoomed.scale
    expect(zoomed.x + width / 2).toBeCloseTo(room.width / 2, 6)
    expect(zoomed.y + height / 2).toBeCloseTo(room.height / 2, 6)
    expect(math.zoomLevel(zoomed, room, content)).toBeCloseTo(1.25, 6)
  })

  test("the zoom stays between a quarter and four times the fitted view", () => {
    const view = math.fitView(room, content)
    const centre = math.centreOf(room)
    const most = math.zoomInBounds(view, view.scale * 1000, centre, { room, content })
    const least = math.zoomInBounds(view, view.scale * 0.0001, centre, { room, content })
    expect(math.zoomLevel(most, room, content)).toBeCloseTo(math.ZOOM_MAX, 6)
    expect(math.zoomLevel(least, room, content)).toBeCloseTo(math.ZOOM_MIN, 6)
  })

  test("a wheel zooms in scrolling up and out scrolling down, a notch by about one step", () => {
    const notch = { deltaX: 0, deltaY: 100, deltaMode: 0 }
    expect(math.wheelFactor({ ...notch, deltaY: -100 })).toBeGreaterThan(1)
    expect(math.wheelFactor(notch)).toBeLessThan(1)
    expect(math.wheelFactor({ ...notch, deltaY: -100 })).toBeCloseTo(math.ZOOM_STEP, 1)
    // A trackpad's small deltas are smooth, a line-mode wheel (Firefox) is a notch too.
    expect(math.wheelFactor({ ...notch, deltaY: -2 })).toBeCloseTo(1.025, 3)
    expect(math.wheelFactor({ ...notch, deltaY: -3, deltaMode: 1 })).toBeCloseTo(
      math.wheelFactor({ ...notch, deltaY: -100 }),
      6,
    )
    // Shift sends the travel sideways in some systems; it still zooms.
    expect(math.wheelFactor({ deltaX: -100, deltaY: 0, deltaMode: 0 })).toBeGreaterThan(1)
  })

  test("the arrow keys move the view the way they point, Shift farther; other keys are not theirs", () => {
    expect(math.keyTravel("ArrowRight", false)).toEqual({ x: -math.KEY_STEP, y: 0 })
    expect(math.keyTravel("ArrowLeft", false)).toEqual({ x: math.KEY_STEP, y: 0 })
    expect(math.keyTravel("ArrowDown", false)).toEqual({ x: 0, y: -math.KEY_STEP })
    expect(math.keyTravel("ArrowUp", true)).toEqual({ x: 0, y: math.KEY_STEP * 4 })
    expect(math.keyTravel("a", false)).toBeNull()
  })
})

// A drawing of 1200 x 300 px in a viewport of 1000 x 600: the one the arithmetic above fits.
function Stand({ children }: { children?: never }) {
  const pan = usePanZoom()
  const [key] = useState("one")
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the dialog's key handler, as FullscreenDialog gives it
    <div onKeyDown={pan.onKeyDown} data-testid="dialog">
      <button type="button" onClick={pan.zoomIn}>
        in
      </button>
      <button type="button" onClick={pan.zoomOut}>
        out
      </button>
      <button type="button" onClick={pan.fit}>
        fit
      </button>
      <output data-testid="percent">{pan.percent}</output>
      <PanZoomViewport
        pan={pan}
        measure={() => content}
        contentKey={key}
        label="Diagram"
        testId="viewport"
      >
        {children ?? <svg data-testid="drawing" width="1200" height="300" />}
      </PanZoomViewport>
    </div>
  )
}

function layout(): () => void {
  const sizes = Object.getOwnPropertyDescriptors(HTMLElement.prototype)
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains("q-panzoom") ? room.width : 0
    },
  })
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains("q-panzoom") ? room.height : 0
    },
  })
  return () => {
    for (const name of ["clientWidth", "clientHeight"]) {
      const was = sizes[name]
      if (was === undefined) Reflect.deleteProperty(HTMLElement.prototype, name)
      else Object.defineProperty(HTMLElement.prototype, name, was)
    }
  }
}

/**
 * A wheel event with its position. happy-dom's WheelEvent drops the position and the Ctrl key, so the
 * event is a plain one that carries them; false means the page's own scroll or zoom was prevented.
 */
function wheel(
  target: Element,
  init: { clientX: number; clientY: number; deltaY: number; ctrlKey?: boolean },
): boolean {
  const event = new window.Event("wheel", { bubbles: true, cancelable: true })
  Object.assign(event, { deltaX: 0, deltaMode: 0, ctrlKey: false, ...init })
  let notPrevented = true
  rtl.act(() => {
    notPrevented = target.dispatchEvent(event)
  })
  return notPrevented
}

function placed(view: ReturnType<typeof rtl.render>) {
  const layer = view.getByTestId("viewport").querySelector(".q-panzoom-layer") as HTMLElement
  const match = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(
    layer.style.transform,
  )
  if (match === null) return null
  return { x: Number(match[1]), y: Number(match[2]), scale: Number(match[3]) }
}

describe("the viewport", () => {
  test("opens fitted and centred, then a drag pans it and Fit brings it back", () => {
    const restore = layout()
    try {
      const view = rtl.render(<Stand />)
      const fitted = placed(view)
      expect(fitted).not.toBeNull()
      const want = math.fitView(room, content)
      expect(fitted?.scale).toBeCloseTo(want.scale, 3)
      expect(fitted?.x).toBeCloseTo(want.x, 2)
      expect(fitted?.y).toBeCloseTo(want.y, 2)
      expect(view.getByTestId("percent").textContent).toBe("100")

      const viewport = view.getByTestId("viewport")
      const down = { pointerId: 1, isPrimary: true, pointerType: "mouse", button: 0 }
      rtl.fireEvent.pointerDown(viewport, { ...down, clientX: 400, clientY: 300 })
      // Under the threshold is a click, not a drag.
      rtl.fireEvent.pointerMove(viewport, { ...down, clientX: 401, clientY: 300 })
      expect(placed(view)?.x).toBeCloseTo(want.x, 2)
      rtl.fireEvent.pointerMove(viewport, { ...down, clientX: 360, clientY: 330 })
      expect(viewport.dataset.panning).toBe("true")
      expect(placed(view)?.x).toBeCloseTo(want.x - 40, 2)
      expect(placed(view)?.y).toBeCloseTo(want.y + 30, 2)
      rtl.fireEvent.pointerUp(viewport, { ...down, clientX: 360, clientY: 330 })
      expect(viewport.dataset.panning).toBeUndefined()
      // The click that ends a drag does not reach what lay under the pointer.
      let clicked = 0
      view.getByTestId("drawing").addEventListener("click", () => clicked++)
      rtl.fireEvent.click(view.getByTestId("drawing"))
      expect(clicked).toBe(0)

      rtl.fireEvent.click(view.getByRole("button", { name: "fit" }))
      expect(placed(view)?.x).toBeCloseTo(want.x, 2)
      expect(placed(view)?.y).toBeCloseTo(want.y, 2)
      view.unmount()
    } finally {
      restore()
    }
  })

  test("only the primary button drags", () => {
    const restore = layout()
    try {
      const view = rtl.render(<Stand />)
      const want = math.fitView(room, content)
      const viewport = view.getByTestId("viewport")
      const right = { pointerId: 1, isPrimary: true, pointerType: "mouse", button: 2 }
      rtl.fireEvent.pointerDown(viewport, { ...right, clientX: 400, clientY: 300 })
      rtl.fireEvent.pointerMove(viewport, { ...right, clientX: 300, clientY: 300 })
      expect(placed(view)?.x).toBeCloseTo(want.x, 2)
      view.unmount()
    } finally {
      restore()
    }
  })

  test("the wheel zooms around the pointer and the page does not scroll", () => {
    const restore = layout()
    try {
      const view = rtl.render(<Stand />)
      const viewport = view.getByTestId("viewport")
      const before = placed(view)
      if (before === null) throw new Error("not laid out")
      // The viewport sits at the page's origin in happy-dom: client and viewport coordinates agree.
      const at = { clientX: 700, clientY: 250 }
      const under = (v: { x: number; y: number; scale: number }) => ({
        x: (at.clientX - v.x) / v.scale,
        y: (at.clientY - v.y) / v.scale,
      })
      const pointed = under(before)
      const notPrevented = wheel(viewport, { ...at, deltaY: -100 })
      expect(notPrevented).toBe(false)
      const after = placed(view)
      expect(after?.scale).toBeGreaterThan(before.scale)
      expect(under(after ?? before).x).toBeCloseTo(pointed.x, 1)
      expect(under(after ?? before).y).toBeCloseTo(pointed.y, 1)
      expect(Number(view.getByTestId("percent").textContent)).toBeGreaterThan(100)
      // Scrolling down zooms back out; a pinch (Ctrl held) zooms the same way.
      wheel(viewport, { ...at, deltaY: 100 })
      expect(placed(view)?.scale).toBeCloseTo(before.scale, 3)
      wheel(viewport, { ...at, deltaY: -4, ctrlKey: true })
      expect(placed(view)?.scale).toBeGreaterThan(before.scale)
      view.unmount()
    } finally {
      restore()
    }
  })

  test("the arrow keys pan, + − zoom around the centre, 0 fits; chords are left to the browser", () => {
    const restore = layout()
    try {
      const view = rtl.render(<Stand />)
      const dialog = view.getByTestId("dialog")
      const want = math.fitView(room, content)
      rtl.fireEvent.keyDown(dialog, { key: "ArrowRight" })
      expect(placed(view)?.x).toBeCloseTo(want.x - math.KEY_STEP, 2)
      rtl.fireEvent.keyDown(dialog, { key: "ArrowDown", shiftKey: true })
      expect(placed(view)?.y).toBeCloseTo(want.y - math.KEY_STEP * 4, 2)
      rtl.fireEvent.keyDown(dialog, { key: "0" })
      expect(placed(view)?.x).toBeCloseTo(want.x, 2)
      expect(placed(view)?.y).toBeCloseTo(want.y, 2)

      rtl.fireEvent.keyDown(dialog, { key: "+" })
      const zoomed = placed(view)
      expect(zoomed?.scale).toBeCloseTo(want.scale * math.ZOOM_STEP, 3)
      expect((zoomed?.x ?? 0) + (content.width * (zoomed?.scale ?? 0)) / 2).toBeCloseTo(
        room.width / 2,
        1,
      )
      rtl.fireEvent.keyDown(dialog, { key: "−" })
      expect(placed(view)?.scale).toBeCloseTo(want.scale, 3)

      rtl.fireEvent.keyDown(dialog, { key: "ArrowRight", metaKey: true })
      expect(placed(view)?.x).toBeCloseTo(want.x, 2)
      view.unmount()
    } finally {
      restore()
    }
  })

  test("a zoom button keeps the view centred", () => {
    const restore = layout()
    try {
      const view = rtl.render(<Stand />)
      const want = math.fitView(room, content)
      rtl.fireEvent.click(view.getByRole("button", { name: "in" }))
      rtl.fireEvent.click(view.getByRole("button", { name: "in" }))
      expect(view.getByTestId("percent").textContent).toBe("156")
      const zoomed = placed(view)
      expect(zoomed?.scale).toBeCloseTo(want.scale * math.ZOOM_STEP ** 2, 3)
      expect((zoomed?.y ?? 0) + (content.height * (zoomed?.scale ?? 0)) / 2).toBeCloseTo(
        room.height / 2,
        1,
      )
      view.unmount()
    } finally {
      restore()
    }
  })
})
