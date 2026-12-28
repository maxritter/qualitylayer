// Done returns to Home and then celebrates once, from Start your first task (else the sidebar's New task).

import { afterAll, afterEach, describe, expect, spyOn, test } from "bun:test"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { useTourEnding } = await import("../../src/ui/tour/ending.ts")
const {
  markTourEnding,
  pauseTour,
  pausedTour,
  pausedTourLength,
  clearPausedTour,
  takeTourEnding,
  acknowledgeTourRevision,
  TOUR_CONTENT_REVISION,
} = await import("../../src/ui/tour/session.ts")

afterEach(() => {
  rtl.cleanup()
  sessionStorage.clear()
  localStorage.clear()
  document.body.querySelectorAll(".q-fx").forEach((layer) => {
    layer.remove()
  })
  delete document.documentElement.dataset.motion
})
afterAll(() => unmountDom(rtl))

function Home({ ready, start = true }: { ready: boolean; start?: boolean }) {
  useTourEnding(ready)
  return (
    <div>
      {start ? (
        <button type="button" data-testid="first-start">
          Start your first task
        </button>
      ) : null}
      <button type="button" data-testid="new-task-button">
        New task
      </button>
    </div>
  )
}

const layer = () => document.querySelector<HTMLElement>(".q-fx")

describe("the ending", () => {
  test("waits for Home, plays once and does not return on the next visit", async () => {
    document.documentElement.dataset.motion = "gentle"
    markTourEnding()
    const view = rtl.render(<Home ready={false} />)
    await new Promise((resolve) => setTimeout(resolve, 350))
    expect(layer()).toBeNull()
    view.rerender(<Home ready />)
    await rtl.waitFor(() => expect(layer()).not.toBeNull())
    expect(layer()?.dataset.mode).toBe("gentle")
    expect(takeTourEnding()).toBe(false)
  })

  test("nothing plays without a Done", async () => {
    rtl.render(<Home ready />)
    await new Promise((resolve) => setTimeout(resolve, 350))
    expect(layer()).toBeNull()
  })

  test("Full draws the confetti from the same place, even where the system asks for less", async () => {
    // happy-dom has no canvas; a context that draws nothing stands in.
    const noop = () => {}
    spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ({
      setTransform: noop,
      clearRect: noop,
      save: noop,
      restore: noop,
      translate: noop,
      rotate: noop,
      scale: noop,
      beginPath: noop,
      arc: noop,
      fill: noop,
      fillRect: noop,
    })) as never)
    document.documentElement.dataset.motion = "full"
    markTourEnding()
    rtl.render(<Home ready />)
    await rtl.waitFor(() => expect(layer()).not.toBeNull())
    expect(layer()?.dataset.mode).toBe("full")
  })
})

describe("a paused tour", () => {
  test("keeps its stop and total, and only a real stop inside the tour counts", () => {
    expect(pausedTour()).toBeNull()
    pauseTour(4, 17, "plan")
    expect(pausedTour()).toEqual({ at: 4, total: 17 })
    expect(pausedTourLength()).toBe("full")
    pauseTour(0, 12)
    expect(pausedTour()).toBeNull()
    pauseTour(12, 12)
    expect(pausedTour()).toBeNull()
    pauseTour(5, 12)
    clearPausedTour()
    expect(pausedTour()).toBeNull()
    sessionStorage.setItem("ql-tour-paused-v1", "{broken")
    expect(pausedTour()).toBeNull()
  })

  test("a paused tour of another length continues at the stop it names", () => {
    pauseTour(14, 16, "settings")
    expect(pausedTour()).toEqual({ at: 15, total: 17 })
  })

  test("a paused Short tour continues as the Short tour, at its stop", () => {
    expect(pausedTourLength()).toBe("short")
    pauseTour(7, 12, "verify")
    expect(pausedTour()).toEqual({ at: 7, total: 12 })
    expect(pausedTourLength()).toBe("short")
  })

  test("seeing the tour notes its content revision outside the App's own preferences", () => {
    expect(localStorage.getItem("ql-tour-content-revision-v1")).toBeNull()
    acknowledgeTourRevision()
    expect(localStorage.getItem("ql-tour-content-revision-v1")).toBe(TOUR_CONTENT_REVISION)
    expect(Object.keys(localStorage).every((key) => !key.startsWith("qualitylayer-"))).toBe(true)
  })
})
