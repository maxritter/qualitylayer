import { afterAll, afterEach, expect, test } from "bun:test"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { useScrollMemory } = await import("../../src/ui/hooks.ts")
const { taskPageOf } = await import("../../src/ui/app-layout-helpers.ts")
const { PREF, storeScroll, storedScroll } = await import("../../src/ui/prefs.ts")
afterEach(() => {
  rtl.cleanup()
  localStorage.removeItem(PREF.scroll)
})
afterAll(() => unmountDom(rtl))
function clock() {
  const native = {
    set: globalThis.setTimeout,
    clear: globalThis.clearTimeout,
    frame: globalThis.requestAnimationFrame,
    cancel: globalThis.cancelAnimationFrame,
  }
  let sequence = -1
  const timers = new Map<number, { at: number; run: () => void }>(),
    frames = new Map<number, FrameRequestCallback>()
  globalThis.setTimeout = ((run: () => void, at = 0) => {
    const id = sequence--
    timers.set(id, { at, run })
    return id
  }) as typeof setTimeout
  globalThis.clearTimeout = ((id: number) => {
    timers.delete(id)
  }) as typeof clearTimeout
  globalThis.requestAnimationFrame = (run) => {
    const id = sequence--
    frames.set(id, run)
    return id
  }
  globalThis.cancelAnimationFrame = (id) => {
    frames.delete(id)
  }
  return {
    delays: () => [...timers.values()].map((timer) => timer.at),
    tick(at: number) {
      rtl.act(() => {
        for (const [id, timer] of [...timers].sort((a, b) => a[1].at - b[1].at))
          if (timer.at <= at && timers.delete(id)) timer.run()
      })
    },
    flush() {
      rtl.act(() => {
        for (const [id, run] of [...frames]) if (frames.delete(id)) run(0)
      })
    },
    restore() {
      globalThis.setTimeout = native.set
      globalThis.clearTimeout = native.clear
      globalThis.requestAnimationFrame = native.frame
      globalThis.cancelAnimationFrame = native.cancel
    },
  }
}
function Probe({ route }: { route: string }) {
  useScrollMemory(route, true)
  return <div key={route} data-scroll-root data-testid="scroll-root" />
}
test("the next task starts at its top in the scroller it takes over, unless the address names a place", () => {
  const Page = ({ route, fromTop }: { route: string; fromTop: boolean }) => {
    useScrollMemory(route, true, "", fromTop)
    return <div data-scroll-root data-testid="scroll-root" />
  }
  const view = rtl.render(<Page route="#/task/r~a" fromTop />)
  const root = view.getByTestId("scroll-root")
  root.scrollTop = 700
  view.rerender(<Page route="#/task/r~b" fromTop />)
  expect(root.scrollTop).toBe(0)
  root.scrollTop = 300
  view.rerender(<Page route="#/task/r~b/01-plan.md/risk" fromTop={false} />)
  expect(root.scrollTop).toBe(300)
})
test("a stage that is read by name keeps its place while another one starts", () => {
  const task = { view: "task", id: "r~t", doc: null } as const
  expect(taskPageOf(task, "compare")).toEqual(["compare", true])
  expect(taskPageOf({ ...task, stageId: "compare" }, "verify")).toEqual(["", true])
  expect(taskPageOf({ ...task, doc: "01-plan.md", at: "risk" }, "verify")).toEqual(["", false])
  expect(taskPageOf({ view: "board" }, null)).toEqual(["", false])
})
function Task({ stage }: { stage: string }) {
  useScrollMemory("#/task/r~t", true, stage, true)
  return <div data-scroll-root data-testid="scroll-root" />
}
test("a task's next step starts at its top, and the step before it keeps its place", () => {
  const time = clock()
  const view = rtl.render(<Task stage="plan" />)
  try {
    const root = view.getByTestId("scroll-root")
    shift(root, 900)
    time.flush()
    view.rerender(<Task stage="verify" />)
    expect(root.scrollTop).toBe(0)
    shift(root, 40)
    time.flush()
    view.unmount()
    const again = rtl.render(<Task stage="verify" />)
    time.tick(0)
    expect(again.getByTestId("scroll-root").scrollTop).toBe(40)
    again.unmount()
    const plan = rtl.render(<Task stage="plan" />)
    time.tick(0)
    expect(plan.getByTestId("scroll-root").scrollTop).toBe(900)
  } finally {
    time.restore()
  }
})
function shift(root: HTMLElement, top: number) {
  root.scrollTop = top
  rtl.fireEvent.scroll(root)
}
test("an early restore match survives later automatic layout scroll within the existing retry window", () => {
  storeScroll("plan", 1273)
  const time = clock(),
    view = rtl.render(<Probe route="plan" />),
    root = view.getByTestId("scroll-root")
  try {
    expect(time.delays()).toEqual([0, 100, 300, 700, 1500, 3000])
    time.tick(0)
    expect(root.scrollTop).toBe(1273)
    shift(root, 0)
    time.flush()
    expect(storedScroll("plan")).toBe(1273)
    time.tick(300)
    expect(root.scrollTop).toBe(1273)
    shift(root, 1344)
    time.flush()
    time.tick(700)
    expect(root.scrollTop).toBe(1273)
    shift(root, 800)
    time.flush()
    time.tick(3000)
    expect(root.scrollTop).toBe(1273)
  } finally {
    view.unmount()
    time.restore()
  }
})
for (const event of ["wheel", "pointerdown", "keydown", "touchstart"])
  test(`real ${event} takeover wins over remaining restoration attempts`, () => {
    storeScroll("plan", 1273)
    const time = clock(),
      view = rtl.render(<Probe route="plan" />),
      root = view.getByTestId("scroll-root")
    try {
      time.tick(0)
      rtl.fireEvent(root, new Event(event, { bubbles: true }))
      shift(root, 400)
      time.flush()
      time.tick(3000)
      expect(root.scrollTop).toBe(400)
      expect(storedScroll("plan")).toBe(400)
    } finally {
      view.unmount()
      time.restore()
    }
  })
test("route changes cancel old restoration and pending saves without corrupting either saved position", () => {
  storeScroll("plan", 1273)
  storeScroll("research", 800)
  const time = clock(),
    view = rtl.render(<Probe route="plan" />)
  try {
    time.tick(0)
    shift(view.getByTestId("scroll-root"), 300)
    view.rerender(<Probe route="research" />)
    time.flush()
    time.tick(0)
    const root = view.getByTestId("scroll-root")
    expect(root.scrollTop).toBe(800)
    shift(root, 0)
    time.flush()
    time.tick(3000)
    expect(root.scrollTop).toBe(800)
    expect(storedScroll("plan")).toBe(1273)
    expect(storedScroll("research")).toBe(800)
  } finally {
    view.unmount()
    time.restore()
  }
})
test("a page with no saved position keeps normal scroll saving and schedules no restore attempts", () => {
  const time = clock(),
    view = rtl.render(<Probe route="fresh" />),
    root = view.getByTestId("scroll-root")
  try {
    expect(time.delays()).toEqual([])
    shift(root, 240)
    time.flush()
    expect(storedScroll("fresh")).toBe(240)
  } finally {
    view.unmount()
    time.restore()
  }
})

test("the existing deadline releases restoration and normal saving resumes", () => {
  storeScroll("plan", 1273)
  const time = clock(),
    view = rtl.render(<Probe route="plan" />),
    root = view.getByTestId("scroll-root")
  try {
    time.tick(3000)
    expect(root.scrollTop).toBe(1273)
    expect(time.delays()).toEqual([])
    shift(root, 240)
    time.flush()
    expect(storedScroll("plan")).toBe(240)
  } finally {
    view.unmount()
    time.restore()
  }
})
