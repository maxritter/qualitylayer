import { afterAll, afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test"
import { MapIcon } from "lucide-react"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { Tour } = await import("../../src/ui/tour/Tour.tsx")
const { STOPS, TOUR_STOPS, tourStops, placeCard, stopAt, stopInLength } = await import(
  "../../src/ui/tour/stops.ts"
)
type Stop = (typeof TOUR_STOPS)[number]
const stop = (id: string, label: string, patch: Partial<Stop> = {}): Stop => ({
  id,
  place: "home",
  label,
  icon: MapIcon,
  sel: "#tour-target",
  text: `${label} part.`,
  ...patch,
})
const stops = [stop("a", "First example"), stop("b", "Second example"), stop("c", "Third example")]
let rect: ReturnType<typeof spyOn>
beforeEach(() => {
  delete document.documentElement.dataset.motion
  rect = spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
    this: Element,
  ) {
    if (this.id.startsWith("tour-target"))
      return new DOMRect(this.id.endsWith("late") ? 400 : 100, 100, 100, 100)
    if (this.classList.contains("q-tour-tip")) return new DOMRect(0, 0, 340, 180)
    return new DOMRect()
  })
})
afterEach(() => {
  rtl.cleanup()
  rect.mockRestore()
})
afterAll(() => unmountDom(rtl))

const heading = (view: ReturnType<Rtl["render"]>, name: string) =>
  view.findByRole("heading", { name })
const click = (view: ReturnType<Rtl["render"]>, name: string) =>
  rtl.fireEvent.click(view.getByRole("button", { name }))
const ready = (view: ReturnType<Rtl["render"]>) =>
  rtl.waitFor(() => expect(view.getByTestId("tour").getAttribute("aria-busy")).toBe("false"))

describe("the stops", () => {
  test("the tour covers the Board, planned work, Chat, artifacts, Settings and Usage", () => {
    expect(TOUR_STOPS.map((s) => s.label)).toEqual([
      "Needs you",
      "New task",
      "Board",
      "Questions",
      "Plan",
      "Start the build",
      "Conversation and Terminal",
      "Files",
      "Report",
      "Verify",
      "Approve the change",
      "Chat",
      "Artifacts",
      "Open an artifact",
      "Settings",
      "Usage",
    ])
    expect(tourStops()).toBe(TOUR_STOPS)
    expect(new Set(STOPS.map((s) => s.id)).size).toBe(STOPS.length)
    for (const s of STOPS) {
      expect(typeof s.icon).toBe("object")
      expect(s.sel.length).toBeGreaterThan(0)
    }
    // The person's two approvals carry the person icon.
    expect(STOPS.filter((s) => s.you).map((s) => s.label)).toEqual(["Plan", "Approve the change"])
    // Approval leads to the launch choice, and the launch to the Conversation.
    const at = (place: string) => TOUR_STOPS.findIndex((s) => s.place === place)
    expect(at("build")).toBe(at("plan") + 1)
    expect(at("conversation")).toBe(at("build") + 1)
    expect(at("files")).toBe(at("conversation") + 1)
    // Home's Needs you opens the tour; the Board, where ideas wait, comes before the first task.
    expect(TOUR_STOPS[0]?.place).toBe("home")
    expect(at("board")).toBe(at("new-task") + 1)
    expect(stopAt("verify")).toBe(9)
  })

  test("Short plays the main moments in the full tour's order", () => {
    const short = tourStops("short")
    expect(short.map((s) => s.label)).toEqual([
      "Needs you",
      "New task",
      "Board",
      "Questions",
      "Plan",
      "Start the build",
      "Conversation and Terminal",
      "Verify",
      "Approve the change",
      "Chat",
      "Artifacts",
    ])
    // Switching keeps the stop, else the closest stop before it.
    const full = tourStops("full")
    expect(
      stopInLength(
        full,
        full.findIndex((s) => s.id === "verify"),
        short,
      ),
    ).toBe(7)
    expect(
      stopInLength(
        full,
        full.findIndex((s) => s.id === "files"),
        short,
      ),
    ).toBe(6)
    expect(stopInLength(short, 4, full)).toBe(full.findIndex((s) => s.id === "plan"))
    expect(stopInLength(full, full.length - 1, short)).toBe(short.length - 1)
  })

  test("one sentence per stop, as designed", () => {
    expect(STOPS.map((s) => s.text)).toEqual([
      "Anything that needs you shows up here first, so you can step away while agents work.",
      "The + starts a Task to plan a feature or fix, run by Standard or a factory you pick, or a free-form Chat.",
      "Rank ideas and feedback, start each as a task, and follow it until it ships.",
      "For a planned change, answer your agent's first few questions right here.",
      "Read the Plan as one page your agent drew. Click a spot to comment on it, then approve.",
      "Choose the lead, its helpers and workspace, then start the build.",
      "Read the agent's conversation, or switch to Terminal to see the same session.",
      "The Plan, artifacts, reviews and changed files of this task are all here.",
      "Preview your bug or idea as a public GitHub issue before you send it.",
      "Checks, security scans and independent reviewers go through the change. Open a row to see what it found.",
      "See the result and how each point was proven, switch to Code for the change, then approve or open a pull request.",
      "Work in full-screen Chat, follow the agent's task list, or convert it to a task when you want a planned change.",
      "Keep reusable designs and documents in the Artifacts library, grouped by project.",
      "Open an artifact at full size, change its page, and click a spot to ask your agent about it.",
      "Turn agents on, check their sign-in and pick models; Machines and Memory live here too.",
      "See how much of each agent's plan is used and when its limits reset.",
    ])
    for (const s of STOPS) expect(s.text.split(/\s+/).length).toBeLessThanOrEqual(25)
  })

  test("the ring frames the whole unit: the Agent sidebar for the agent stops, the card or part for the rest", () => {
    const sel = (id: string) => STOPS.find((s) => s.id === id)?.sel
    for (const id of ["session", "files"]) expect(sel(id)).toBe("[data-testid=right-sidebar]")
    expect(sel("questions")).toBe("[data-testid=focus-card]")
    // Review's code comes first; Needs you is ringed alone, not with Running.
    expect(sel("review")).toBe("[data-testid=step-gist]")
    expect(sel("status")).toBe("[data-testid=needs-you]")
    expect(sel("report")).toBe("[data-testid=feedback-sheet]")
    // The Board's four columns, the agents on this computer, and the plan limits.
    expect(sel("board")).toBe(".bb-columns")
    expect(sel("settings")).toBe("[data-testid=agent-health]")
    expect(sel("usage")).toBe("[data-testid=plan-limits]")
    // Verify's list: the checks and reviewers with where each stands.
    expect(sel("verify")).toBe("[data-testid=stage-list]")
    const plan = STOPS.find((s) => s.id === "plan")
    expect([plan?.sel, plan?.also]).toEqual(["[data-testid=step-gist]", ".ir-header-decisions"])
  })

  test("the card goes below, above, right, then left of the ring; left first beside the launch dialog", () => {
    const card = { w: 328, h: 178 }
    const W = 1440
    const H = 848
    // Below.
    expect(placeCard({ x: 100, y: 60, w: 300, h: 100 }, W, H, card)).toEqual({
      left: 100,
      top: 174,
    })
    // Above when there is no room below.
    expect(placeCard({ x: 100, y: 500, w: 300, h: 340 }, W, H, card)).toEqual({
      left: 100,
      top: 308,
    })
    // Right when the ring is tall: New task, with the card on its right.
    const form = placeCard({ x: 242, y: 42, w: 612, h: 750 }, W, H, card)
    expect(form.left).toBe(242 + 612 + 14)
    // Left first for the launch dialog, 14 px from it.
    const modal = { x: 646, y: 64, w: 640, h: 590 }
    const beside = placeCard(modal, W, H, card, "left")
    expect(modal.x - (beside.left + card.w)).toBe(14)
    // Right first for Review, whose page keeps 384 px free there, even though the card would fit below.
    const review = placeCard({ x: 6, y: 101, w: 1056, h: 383 }, W, H, card, "right")
    expect(review.left).toBe(6 + 1056 + 14)
    expect(review.left + card.w).toBeLessThanOrEqual(W - 12)
    // No free side: the card takes the roomiest side and overlaps only the unit's edge, never its top.
    const whole = { x: 6, y: 6, w: W - 12, h: H - 12 }
    const over = placeCard(whole, W, H, card)
    expect(over.left).toBeGreaterThanOrEqual(12)
    expect(over.left + card.w).toBeLessThanOrEqual(W - 12)
    expect(over.top).toBeGreaterThan(whole.y)
    expect(over.top + card.h).toBeLessThanOrEqual(H - 12)
    for (const ring of [form, over]) {
      expect(ring.left).toBeGreaterThanOrEqual(12)
      expect(ring.top).toBeGreaterThanOrEqual(12)
    }
  })

  test("each card asks first for the side that covers nothing it explains", () => {
    expect(STOPS.filter((s) => s.card).map((s) => [s.id, s.card])).toEqual([
      ["new", "right"],
      ["board", "inside"],
      ["plan", "end"],
      ["build", "left"],
      ["report", "right"],
      ["review", "right"],
      ["chat", "end"],
      ["artifact-viewer", "end"],
      ["settings", "right"],
      ["usage", "right"],
    ])
  })

  test("end puts the card under the ring's right end; inside, in its lower right corner", () => {
    const card = { w: 328, h: 200 }
    const W = 1440
    const H = 848
    // The Plan's header across the page: under Approve Plan, right-aligned with the ring.
    const plan = { x: 74, y: 6, w: 1323, h: 155 }
    expect(placeCard(plan, W, H, card, "end")).toEqual({ left: 74 + 1323 - 328, top: 6 + 155 + 14 })
    // No room under it: over its right end.
    const low = { x: 74, y: 600, w: 1323, h: 200 }
    expect(placeCard(low, W, H, card, "end")).toEqual({
      left: 74 + 1323 - 328,
      top: 600 - 14 - 200,
    })
    // The Board's columns fill the page: the card sits 12 px inside their lower right corner.
    const board = { x: 252, y: 198, w: 1168, h: 646 }
    const inside = placeCard(board, W, H, card, "inside")
    expect(inside.left + card.w).toBe(board.x + board.w - 12)
    expect(inside.top + card.h).toBe(board.y + board.h - 12)
  })
})

describe("tour controls", () => {
  test("each card has Next, Skip tour and one dot per stop, without section jumps or Pause", async () => {
    const view = rtl.render(
      <>
        <div id="tour-target" />
        <Tour stops={[...stops]} onEnd={() => {}} />
      </>,
    )
    await heading(view, "First example")
    expect(view.getByRole("button", { name: "Skip tour" })).toBeTruthy()
    const dots = view.getByRole("navigation", { name: "Stop 1 of 3" })
    expect([...dots.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual([
      "Go to First example",
      "Go to Second example",
      "Go to Third example",
    ])
    expect(dots.querySelector("[aria-current=step]")?.getAttribute("aria-label")).toBe(
      "Go to First example",
    )
    expect(view.queryByRole("button", { name: /^Skip to / })).toBeNull()
    expect(view.queryByRole("button", { name: /Pause|End the tour/ })).toBeNull()
    await ready(view)
    click(view, "Next")
    await heading(view, "Second example")
    await ready(view)
    click(view, "Next")
    await heading(view, "Third example")
    await ready(view)
    expect(view.getByRole("button", { name: "Done" })).toBeTruthy()
  })

  test("with a length, the card offers Short and Full, each with its icon, and counts the stops", async () => {
    const asked: string[] = []
    const view = rtl.render(
      <>
        <div id="tour-target" />
        <Tour stops={[...stops]} onEnd={() => {}} length="short" onLength={(l) => asked.push(l)} />
      </>,
    )
    await heading(view, "First example")
    await ready(view)
    const group = view.getByRole("radiogroup", { name: "Tour length" })
    const short = rtl.within(group).getByRole("radio", { name: "Short" })
    const full = rtl.within(group).getByRole("radio", { name: "Full" })
    expect(short.getAttribute("aria-checked")).toBe("true")
    expect(full.getAttribute("aria-checked")).toBe("false")
    for (const option of [short, full]) expect(option.querySelector("svg")).not.toBeNull()
    expect(view.getByTestId("tour-length").textContent).toContain("1 of 3")
    // The length's count stands in for the stop dots.
    expect(view.queryByRole("navigation", { name: /^Stop / })).toBeNull()
    rtl.fireEvent.click(full)
    await rtl.waitFor(() => expect(asked).toEqual(["full"]))
  })

  test("a stop with the person's approval says You approve", async () => {
    const view = rtl.render(
      <>
        <div id="tour-target" />
        <Tour stops={[stop("p", "Plan", { you: true })]} onEnd={() => {}} />
      </>,
    )
    await heading(view, "Plan")
    expect(view.getByText("You approve")).toBeTruthy()
  })

  test("Next fades the words first, then the page changes; the ring stays one element and the words re-enter", async () => {
    const view = rtl.render(
      <>
        <div id="tour-target" />
        <div id="tour-target-late" />
        <Tour
          stops={[stops[0] as Stop, { ...(stops[1] as Stop), sel: "#tour-target-late" }]}
          onEnd={() => {}}
        />
      </>,
    )
    await heading(view, "First example")
    await ready(view)
    const ring = view.container.querySelector(".q-tour-ring") as HTMLElement
    const body = view.container.querySelector(".q-tour-body")
    expect(ring.style.left).toBe("94px")
    click(view, "Next")
    // The words leave first; the page underneath has not changed yet.
    expect(view.getByTestId("tour").getAttribute("data-phase")).toBe("swap")
    expect(view.getByRole("heading").textContent).toBe("First example")
    await heading(view, "Second example")
    await ready(view)
    expect(view.container.querySelector(".q-tour-ring")).toBe(ring)
    expect(ring.style.left).toBe("394px")
    expect(view.container.querySelector(".q-tour-body")).not.toBe(body)
    expect(view.getByTestId("tour").getAttribute("data-phase")).toBe("rest")
  })

  test("Back, ← and → move between stops; the dots jump straight to one", async () => {
    const view = rtl.render(
      <>
        <div id="tour-target" />
        <Tour stops={[...stops]} onEnd={() => {}} />
      </>,
    )
    await heading(view, "First example")
    await ready(view)
    rtl.fireEvent.keyDown(window, { key: "ArrowRight" })
    await heading(view, "Second example")
    await ready(view)
    rtl.fireEvent.keyDown(window, { key: "ArrowLeft" })
    await heading(view, "First example")
    await ready(view)
    click(view, "Go to Third example")
    await heading(view, "Third example")
    await ready(view)
    expect(view.getByRole("navigation", { name: "Stop 3 of 3" })).toBeTruthy()
    click(view, "Back")
    await heading(view, "Second example")
  })

  test("Done fades the whole tour, then ends it", async () => {
    const end = mock((_how: unknown) => {})
    const view = rtl.render(
      <>
        <div id="tour-target" />
        <Tour stops={[stops[0] as Stop]} onEnd={end} />
      </>,
    )
    await heading(view, "First example")
    await ready(view)
    click(view, "Done")
    expect(view.getByTestId("tour").getAttribute("data-phase")).toBe("out")
    expect(end).not.toHaveBeenCalled()
    await rtl.waitFor(() => expect(end).toHaveBeenCalledWith({ how: "done", at: 0 }))
    expect(end).toHaveBeenCalledTimes(1)
  })

  test("Skip tour ends without keeping the stop; Escape ends and keeps it for Continue", async () => {
    const end = mock((_how: unknown) => {})
    const view = rtl.render(
      <>
        <div id="tour-target" />
        <Tour stops={[...stops]} at={1} onEnd={end} />
      </>,
    )
    await heading(view, "Second example")
    await ready(view)
    click(view, "Skip tour")
    await rtl.waitFor(() => expect(end).toHaveBeenCalledWith({ how: "skip", at: 1 }))
    rtl.cleanup()
    end.mockClear()
    const again = rtl.render(
      <>
        <div id="tour-target" />
        <Tour stops={[...stops]} at={2} onEnd={end} />
      </>,
    )
    await heading(again, "Third example")
    await ready(again)
    rtl.fireEvent.keyDown(window, { key: "Escape" })
    await rtl.waitFor(() => expect(end).toHaveBeenCalledWith({ how: "pause", at: 2 }))
    expect(end).toHaveBeenCalledTimes(1)
  })

  test("Enter and Space retain native Back and Skip button actions", async () => {
    const end = mock((_how: unknown) => {})
    const view = rtl.render(
      <>
        <div id="tour-target" />
        <Tour stops={[...stops]} onEnd={end} />
      </>,
    )
    await ready(view)
    click(view, "Next")
    await heading(view, "Second example")
    await ready(view)
    const back = view.getByRole("button", { name: "Back" })
    back.focus()
    expect(rtl.fireEvent.keyDown(back, { key: "Enter" })).toBe(true)
    click(view, "Back")
    await heading(view, "First example")
    await ready(view)
    const close = view.getByRole("button", { name: "Skip tour" })
    close.focus()
    expect(rtl.fireEvent.keyDown(close, { key: " " })).toBe(true)
    rtl.fireEvent.click(close)
    await rtl.waitFor(() => expect(end).toHaveBeenCalledTimes(1))
  })

  test("editable arrows and Enter remain available to the real underlying controls", async () => {
    const view = rtl.render(
      <>
        <div id="tour-target">
          <textarea aria-label="Draft" />
          <div contentEditable data-testid="editable-example" />
        </div>
        <Tour stops={[...stops]} onEnd={() => {}} />
      </>,
    )
    await ready(view)
    for (const control of [
      view.getByRole("textbox", { name: "Draft" }),
      view.getByTestId("editable-example"),
    ]) {
      control.focus()
      for (const key of ["ArrowRight", "ArrowLeft", "Enter"])
        expect(rtl.fireEvent.keyDown(control, { key })).toBe(true)
      expect(view.getByRole("heading").textContent).toBe("First example")
    }
  })

  test("Escape from a focused composer exits the tour before its React interrupt handler", async () => {
    const end = mock((_how: unknown) => {})
    const interrupt = mock(() => {})
    const view = rtl.render(
      <>
        <div id="tour-target">
          <textarea aria-label="Agent composer" onKeyDown={interrupt} />
        </div>
        <Tour stops={[...stops]} onEnd={end} />
      </>,
    )
    await ready(view)
    const composer = view.getByRole("textbox", { name: "Agent composer" })
    composer.focus()
    expect(rtl.fireEvent.keyDown(composer, { key: "Escape" })).toBe(false)
    await rtl.waitFor(() => expect(end).toHaveBeenCalledTimes(1))
    expect(interrupt).not.toHaveBeenCalled()
  })

  test("missing targets keep the count truthful and offer return instead of disappearing", async () => {
    const end = mock((_how: unknown) => {})
    const view = rtl.render(
      <Tour stops={[stop("x", "Loading example", { sel: "#absent" })]} onEnd={end} />,
    )
    expect((await heading(view, "Loading example")).textContent).toBe("Loading example")
    expect(view.getByRole("navigation", { name: "Stop 1 of 1" })).toBeTruthy()
    expect(view.getByRole("status").textContent).toContain("Opening")
    expect((view.getByRole("button", { name: "Done" }) as HTMLButtonElement).disabled).toBe(true)
    expect(view.getByRole("button", { name: "Skip tour" })).toBeTruthy()
    rtl.fireEvent.keyDown(window, { key: "Escape" })
    await rtl.waitFor(() => expect(end).toHaveBeenCalledTimes(1))
  })

  test("Next keeps the previous disclosure inert until its new target exists, then paints matching copy and ring", async () => {
    const view = rtl.render(
      <>
        <div id="tour-target" />
        <Tour
          stops={[stops[0] as Stop, { ...(stops[1] as Stop), sel: "#tour-target-late" }]}
          onEnd={() => {}}
        />
      </>,
    )
    await ready(view)
    const next = view.getByRole("button", { name: "Next" }) as HTMLButtonElement
    rtl.fireEvent.click(next)
    expect(next.disabled).toBe(true)
    expect(view.getByTestId("tour").getAttribute("aria-busy")).toBe("true")
    // The new target is not there yet: the old copy stays and nothing is clickable.
    await new Promise((resolve) => setTimeout(resolve, 220))
    expect(view.getByRole("heading").textContent).toBe("First example")
    const target = document.createElement("div")
    target.id = "tour-target-late"
    view.container.append(target)
    await heading(view, "Second example")
    await ready(view)
    expect((view.container.querySelector(".q-tour-ring") as HTMLElement).style.left).toBe("394px")
    expect((view.getByRole("button", { name: "Done" }) as HTMLButtonElement).disabled).toBe(false)
    expect(document.activeElement).toBe(view.getByRole("button", { name: "Done" }))
  })

  test("a shared document selector cannot advance the card while the previous workflow step is still active", async () => {
    const view = rtl.render(
      <>
        <nav className="ir-inline-steps">
          <button type="button" aria-current="step">
            Plan
          </button>
        </nav>
        <div id="tour-target" />
        <Tour
          stops={[stops[0] as Stop, stop("v", "Verify example", { place: "verify" })]}
          onEnd={() => {}}
        />
      </>,
    )
    await ready(view)
    click(view, "Next")
    await new Promise((resolve) => setTimeout(resolve, 220))
    expect(view.getByRole("heading").textContent).toBe("First example")
    expect(view.queryByRole("heading", { name: "Verify example" })).toBeNull()
    view.getByRole("button", { name: "Plan" }).textContent = "Verify"
    await heading(view, "Verify example")
    await ready(view)
    expect((view.getByRole("button", { name: "Done" }) as HTMLButtonElement).disabled).toBe(false)
  })
})

describe("a stop's state behind the card", () => {
  test("enter sets the App's state when the stop opens and again as the page changes; leave restores it", async () => {
    const calls: string[] = []
    const view = rtl.render(
      <>
        <div id="tour-target" />
        <Tour
          stops={[
            stop("a", "First example", {
              enter: () => void calls.push("enter"),
              leave: () => void calls.push("leave"),
            }),
            stop("b", "Second example"),
          ]}
          onEnd={() => {}}
        />
      </>,
    )
    await heading(view, "First example")
    await rtl.waitFor(() => expect(calls).toContain("enter"))
    // The App resets its sidebars on a change of route: the state is set again after it.
    view.container.append(document.createElement("i"))
    await rtl.waitFor(() => expect(calls.filter((c) => c === "enter").length).toBeGreaterThan(1))
    expect(calls).not.toContain("leave")
    await ready(view)
    click(view, "Next")
    await heading(view, "Second example")
    expect(calls.at(-1)).toBe("leave")
    expect(calls.filter((c) => c === "leave")).toHaveLength(1)
  })

  test("ending the tour restores the state of the stop it ended on", async () => {
    const leave = mock(() => {})
    const view = rtl.render(
      <>
        <div id="tour-target" />
        <Tour stops={[stop("a", "Only example", { enter: () => {}, leave })]} onEnd={() => {}} />
      </>,
    )
    await heading(view, "Only example")
    await ready(view)
    click(view, "Done")
    await rtl.waitFor(() => expect(leave).toHaveBeenCalledTimes(1))
  })
})

describe("above a modal dialog", () => {
  test("the card stays reachable when a dialog behind it hides everything else", async () => {
    const view = rtl.render(
      <>
        <div id="tour-target" />
        <Tour stops={[...stops]} onEnd={() => {}} />
      </>,
    )
    await ready(view)
    const tour = view.getByTestId("tour")
    tour.setAttribute("aria-hidden", "true")
    tour.setAttribute("inert", "")
    await rtl.waitFor(() =>
      expect(tour.hasAttribute("aria-hidden") || tour.hasAttribute("inert")).toBe(false),
    )
    expect(view.getByRole("button", { name: "Next" })).toBeTruthy()
  })
})

describe("Next keeps the focus", () => {
  test("it takes the focus back 80 ms after a dialog behind the card focused its own field", async () => {
    // A plain wrapper, not a spy: Testing Library takes a mock setTimeout for fake timers.
    const later: (() => void)[] = []
    const real = window.setTimeout
    window.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
      if (ms === 80) later.push(fn)
      return real.call(window, fn, ms, ...rest)
    }) as never
    const view = rtl.render(
      <>
        <div id="tour-target">
          <input aria-label="Dialog field" />
        </div>
        <Tour stops={[...stops]} onEnd={() => {}} />
      </>,
    )
    await ready(view)
    const next = view.getByRole("button", { name: "Next" })
    // Its first focus lands once the stop is placed; a plain wait, since waitFor prints whole DOM trees.
    await new Promise((resolve) => real.call(window, resolve, 300))
    expect(document.activeElement === next).toBe(true)
    expect(later.length).toBeGreaterThan(0)
    // The dialog opens and focuses its own field; the card's button is no longer the focus.
    view.getByRole("textbox", { name: "Dialog field" }).focus()
    expect(document.activeElement === next).toBe(false)
    // 80 ms after the stop opened, Next takes the focus back.
    later.at(-1)?.()
    expect(document.activeElement === next).toBe(true)
    window.setTimeout = real
  })
})

describe("gentle motion", () => {})

describe("the new-task place", () => {
  test("opens the card through the + menu: the + first, then Task, never twice", async () => {
    const { NewMenu } = await import("../../src/ui/sidebar/NewMenu.tsx")
    const { openNewTaskCard } = await import("../../src/ui/tour/new-task-step.ts")
    const { useState } = await import("react")
    const picked: string[] = []
    function Scene() {
      const [card, setCard] = useState(false)
      return (
        <>
          <NewMenu
            onPick={(_anchor, kind) => {
              picked.push(kind)
              setCard(true)
            }}
          />
          {card ? <div data-testid="new-task" /> : null}
        </>
      )
    }
    const view = rtl.render(<Scene />)
    // The tour acts once per element, as its own `activate` does.
    const asked = new WeakSet<HTMLElement>()
    const activate = (element: HTMLElement | null) => {
      if (!element || asked.has(element)) return
      asked.add(element)
      element.click()
    }
    expect(openNewTaskCard(activate)).toBe(false)
    await view.findByRole("menuitem", { name: /Task/ })
    expect(picked).toEqual([])
    expect(openNewTaskCard(activate)).toBe(false)
    await view.findByTestId("new-task")
    expect(picked).toEqual(["task"])
    expect(openNewTaskCard(activate)).toBe(true)
    expect(picked).toEqual(["task"])
  })
})
