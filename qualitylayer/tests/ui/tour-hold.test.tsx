// A stop holds the App's own state behind the card: sidebars, a tab, the Conversation or Terminal view.
// Each control is pressed only when the state is wrong, a bounded number of times.

import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { useState } from "react"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { holdTourDom, tourHost } = await import("../../src/ui/tour/dom.ts")
const { hold } = await import("../../src/ui/tour/stops.ts")
const { ViewSwitch } = await import("../../src/ui/agent-window/conversation/ViewSwitch.tsx")
afterEach(() => {
  rtl.cleanup()
  document.body.replaceChildren()
})
afterAll(() => unmountDom(rtl))

/** The pieces of the App the hold reads and presses: each control flips its own state, as the App's do. */
function App({
  start = {} as Partial<{ nav: boolean; rail: boolean; tab: string; view: string }>,
  compact = false,
  navLabel,
}: {
  start?: Partial<{ nav: boolean; rail: boolean; tab: string; view: string }>
  compact?: boolean
  navLabel?: string
}) {
  const [nav, setNav] = useState(start.nav ?? false)
  const [rail, setRail] = useState(start.rail ?? false)
  const [tab, setTab] = useState(start.tab ?? "files")
  const [view, setView] = useState(start.view ?? "Terminal")
  return (
    <div>
      <div data-testid="shell" data-nav={nav ? "open" : "closed"}>
        <button
          type="button"
          aria-label={navLabel ?? (compact ? "Menu" : "Show the task list")}
          onClick={() => setNav(true)}
        />
        <button type="button" aria-label="Hide the task list" onClick={() => setNav(false)} />
      </div>
      <div data-rail={rail ? "open" : "closed"}>
        <button type="button" data-testid="sidebar-button" onClick={() => setRail(!rail)} />
        {["terminal", "files"].map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`rs-tab-${id}`}
            aria-selected={tab === id}
            onClick={() => setTab(id)}
          />
        ))}
        {["Conversation", "Terminal"].map((name) => (
          // biome-ignore lint/a11y/useSemanticElements: the App's own switch is a radio group of buttons
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={view === name}
            onClick={() => setView(name)}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  )
}

function AgentTabs() {
  const [panel, setPanel] = useState("terminal")
  const [view, setView] = useState<"conversation" | "terminal">("conversation")
  return (
    <div data-rail="open" role="tablist">
      <ViewSwitch
        value={view}
        onChange={(next) => {
          setPanel("terminal")
          setView(next)
        }}
        conversationAvailable
        tabs
        active={panel === "terminal"}
      />
      <button
        type="button"
        role="tab"
        id="rs-tab-files"
        aria-selected={panel === "files"}
        onClick={() => setPanel("files")}
      >
        Files
      </button>
    </div>
  )
}

/** Everything has a box, so the hold sees it as shown. */
function boxes() {
  const original = Element.prototype.getBoundingClientRect
  Element.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 40, 20)
  return () => {
    Element.prototype.getBoundingClientRect = original
  }
}

describe("hold", () => {
  test("opens the existing compact Menu before using its Report action", () => {
    const restore = boxes()
    const view = rtl.render(<App compact />)
    rtl.act(() => hold({ nav: true })(tourHost()))
    expect(view.getByTestId("shell").getAttribute("data-nav")).toBe("open")
    restore()
  })
  test("expands the collapsed task rail once before using its Report action", () => {
    const restore = boxes()
    const view = rtl.render(<App navLabel="Expand the task list" />)
    let clicks = 0
    view
      .getByRole("button", { name: "Expand the task list" })
      .addEventListener("click", () => clicks++)
    try {
      const host = tourHost()
      rtl.act(() => hold({ nav: true })(host))
      expect(view.getByTestId("shell").getAttribute("data-nav")).toBe("open")
      rtl.act(() => hold({ nav: true })(host))
      expect(clicks).toBe(1)
    } finally {
      restore()
    }
  })
  const record = () => {
    const clicks: string[] = []
    const on = (event: Event) => {
      const el = event.target as HTMLElement
      clicks.push(
        el.getAttribute("aria-label") ?? (el.id || el.textContent || el.dataset.testid || "?"),
      )
    }
    document.addEventListener("click", on)
    return { clicks, off: () => document.removeEventListener("click", on) }
  }

  test("presses nothing when the App is already in the wanted state", () => {
    const restore = boxes()
    const seen = record()
    rtl.render(<App start={{ nav: false, rail: true, tab: "terminal", view: "Conversation" }} />)
    hold({ nav: false, rail: true, tab: "terminal", view: "Conversation" })(tourHost())
    expect(seen.clicks).toEqual([])
    seen.off()
    restore()
  })

  test("the Agent panel hold preserves either view of the actual two-tab switch", () => {
    const restore = boxes()
    const seen = record()
    try {
      const view = rtl.render(<AgentTabs />)
      const host = tourHost()
      const want = hold({ rail: true, tab: "terminal" })
      rtl.act(() => want(host))
      expect(seen.clicks).toEqual([])
      for (const name of ["Terminal", "Conversation"]) {
        rtl.fireEvent.click(view.getByRole("tab", { name }))
        rtl.act(() => want(host))
        expect(view.getByRole("tab", { name }).getAttribute("aria-selected")).toBe("true")
      }
      rtl.fireEvent.click(view.getByRole("tab", { name: "Files" }))
      rtl.act(() => want(host))
      expect(view.getByRole("tab", { name: "Terminal" }).getAttribute("aria-selected")).toBe("true")
      expect(view.getByRole("tab", { name: "Files" }).getAttribute("aria-selected")).toBe("false")
    } finally {
      seen.off()
      restore()
    }
  })

  test("presses one control for the part that is wrong, then the next as the page settles", () => {
    const restore = boxes()
    const seen = record()
    const view = rtl.render(<App start={{ nav: false, rail: false, tab: "terminal" }} />)
    const host = tourHost()
    const want = hold({ nav: true, rail: true, tab: "files", view: "Conversation" })
    for (let round = 0; round < 6; round++) rtl.act(() => want(host))
    expect(seen.clicks).toEqual([
      "Show the task list",
      "sidebar-button",
      "rs-tab-files",
      "Conversation",
    ])
    expect(view.container.querySelector("[data-nav=open]")).not.toBeNull()
    expect(view.container.querySelector("[data-rail=open]")).not.toBeNull()
    expect(view.container.querySelector("#rs-tab-files")?.getAttribute("aria-selected")).toBe(
      "true",
    )
    expect(view.getByRole("radio", { name: "Conversation" }).getAttribute("aria-checked")).toBe(
      "true",
    )
    seen.off()
    restore()
  })

  test("a closed rail asks for no tab, and an open task list is hidden with its own button", () => {
    const restore = boxes()
    const seen = record()
    const view = rtl.render(<App start={{ nav: true, rail: true, tab: "files" }} />)
    const host = tourHost()
    const want = hold({ nav: false, rail: false, tab: "files" })
    for (let round = 0; round < 4; round++) rtl.act(() => want(host))
    expect(seen.clicks).toEqual(["Hide the task list", "sidebar-button"])
    expect(view.container.querySelector("[data-rail=closed]")).not.toBeNull()
    seen.off()
    restore()
  })
})

describe("the host", () => {
  test("presses at most its limit, and only what is shown, optionally by its text", () => {
    const restore = boxes()
    let clicked = 0
    rtl.render(
      <>
        <button type="button" onClick={() => clicked++}>
          One
        </button>
        <button type="button" onClick={() => clicked++} style={{ visibility: "hidden" }}>
          Two
        </button>
      </>,
    )
    const host = tourHost(2)
    expect(host.has("button", "One")).toBe(true)
    expect(host.has("button", "Absent")).toBe(false)
    expect(host.press("button", "One")).toBe(true)
    expect(host.press("button", "One")).toBe(true)
    expect(host.press("button", "One")).toBe(false)
    expect(clicked).toBe(2)
    restore()
  })
})

describe("holdTourDom", () => {
  test("applies now and on every change for its window, then leaves the page alone", async () => {
    let applied = 0
    const stop = holdTourDom(() => void applied++, 60)
    expect(applied).toBe(1)
    document.body.append(document.createElement("i"))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(applied).toBe(2)
    await new Promise((resolve) => setTimeout(resolve, 80))
    const settled = applied
    document.body.append(document.createElement("i"))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(applied).toBe(settled)
    stop()
  })
})
