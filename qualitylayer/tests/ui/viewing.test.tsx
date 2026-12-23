import { afterAll, afterEach, expect, spyOn, test } from "bun:test"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { ViewingProvider } = await import("../../src/ui/viewing.tsx")
const { DocReader } = await import("../../src/ui/reader/DocReader.tsx")
const { api: liveApi } = await import("../../src/ui/api.ts")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

/**
 * The five-second coalescing timer of the viewing report, held instead of waited for: other timers
 * run as they are. `flush` runs what is held, as the clock would have after five seconds.
 */
function holdFiveSecondTimers() {
  const held = new Map<number, () => void>()
  let sequence = -1
  const nativeSet = globalThis.setTimeout
  const nativeClear = globalThis.clearTimeout
  const set = spyOn(globalThis, "setTimeout").mockImplementation(((
    callback: () => void,
    delay?: number,
    ...args: unknown[]
  ) => {
    if (delay !== 5_000) return nativeSet(callback, delay, ...args)
    const id = sequence--
    held.set(id, callback)
    return id
  }) as typeof setTimeout)
  const clear = spyOn(globalThis, "clearTimeout").mockImplementation(((id: number) => {
    if (!held.delete(id)) nativeClear(id)
  }) as typeof clearTimeout)
  return {
    held,
    flush: () =>
      rtl.act(async () => {
        for (const callback of held.values()) callback()
        held.clear()
      }),
    restore: () => {
      set.mockRestore()
      clear.mockRestore()
    },
  }
}

/** Retries a check until it holds: Testing Library's waitFor takes a spied setTimeout for fake timers. */
async function until(check: () => void) {
  const deadline = Date.now() + 20_000
  for (;;) {
    try {
      check()
      return
    } catch (error) {
      if (Date.now() > deadline) throw error
    }
    await rtl.act(async () => {
      await Bun.sleep(10)
    })
  }
}

test("navigation coalesces for five seconds, drops unbound context, and clears on tab close", async () => {
  const calls: { location: unknown; closing: boolean }[] = []
  const clock = holdFiveSecondTimers()
  const api = {
    ...liveApi,
    viewing: async (_task: string, location: unknown, closing = false) => {
      calls.push({ location, closing })
    },
  }
  const render = (section: string, eligible = true) => (
    <ViewingProvider
      api={api}
      task="project~task"
      location={{ doc: "03-plan.md", section }}
      eligible={eligible}
    >
      <p>Document stays usable</p>
    </ViewingProvider>
  )
  const view = rtl.render(render("first"))
  try {
    view.rerender(render("second"))
    expect(calls).toEqual([])
    expect(clock.held.size).toBe(1)
    await clock.flush()
    expect(calls).toEqual([{ location: { doc: "03-plan.md", section: "second" }, closing: false }])
    view.rerender(render("third", false))
    await rtl.act(async () => {})
    expect(clock.held.size).toBe(0)
    expect(calls.at(-1)?.location).toEqual({ clear: true })
    await rtl.act(async () => {
      window.dispatchEvent(new Event("pagehide"))
    })
    expect(calls.at(-1)).toEqual({ location: { clear: true }, closing: true })
    expect(view.getByText("Document stays usable")).toBeDefined()
  } finally {
    view.unmount()
    clock.restore()
  }
})

test("reader navigation reports real sections and leaving clears even after a failed write", async () => {
  const calls: unknown[] = []
  const api = {
    ...liveApi,
    viewing: async (_task: string, location: unknown) => {
      calls.push(location)
      if (calls.length === 1) throw new Error("offline")
    },
  }
  const render = (at: string) => (
    <ViewingProvider api={api} task="project~task" location={{ doc: "03-plan.md" }}>
      <DocReader
        markdown={"## First choice\n\nThe first.\n\n## Engineering decisions\n\nThe second."}
        theme="light"
        loadArtifact={async () => ""}
        at={at}
      />
    </ViewingProvider>
  )
  const clock = holdFiveSecondTimers()
  try {
    const view = rtl.render(render("first-choice"))
    // The report waits for the coalescing window; the first write fails, the next reports go on.
    await until(() => expect(clock.held.size).toBe(1))
    await clock.flush()
    await until(() => expect(calls).toContainEqual({ doc: "03-plan.md", section: "first-choice" }))
    view.rerender(render("engineering-decisions"))
    await until(() => expect(clock.held.size).toBe(1))
    await clock.flush()
    await until(() =>
      expect(calls).toContainEqual({ doc: "03-plan.md", section: "engineering-decisions" }),
    )
    expect(view.getByText("The second.")).toBeDefined()
    view.unmount()
    await until(() => expect(calls.at(-1)).toEqual({ clear: true }))
  } finally {
    clock.restore()
  }
}, 20_000)
