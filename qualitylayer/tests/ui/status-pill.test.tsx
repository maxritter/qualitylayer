// The live status in the DOM: the pill before Cost in the header, its panel with the last sign of
// life and the three signals, the header pinned to one line on scroll, the sidebar rows, and the
// build's need card that never takes a key.

import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import type { LiveSignals } from "../../src/core/live/liveness.ts"
import type { Need } from "../../src/core/need/need.ts"
import type { LiveReport, TaskDetail } from "../../src/server/api.ts"
import type { Api } from "../../src/ui/api.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { detail, summary } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { TaskView } = await import("../../src/ui/TaskView.tsx")
const { NeedCard } = await import("../../src/ui/status/NeedCard.tsx")
const { Sidebar } = await import("../../src/ui/Sidebar.tsx")

afterEach(() => {
  rtl.cleanup()
  mock.restore()
  localStorage.clear()
})
afterAll(() => unmountDom(rtl))

const NOW = Date.now()
const MIN = 60_000
const signals = (patch: Partial<LiveSignals> = {}): LiveSignals => ({
  agent: "codex",
  session: "s",
  hook: { at: NOW - 40_000, event: "PreToolUse", words: "bun test started" },
  tool: { at: NOW - 40_000, words: "Running bun test tests/builder/state" },
  transcript: NOW - 3_000,
  cli: { at: NOW - 60_000, command: "next" },
  question: null,
  process: "alive",
  end: null,
  agents: [
    { id: "a1", words: "Slice 3 · staging test worker", started: NOW - 6 * MIN, stopped: null },
  ],
  ...patch,
})
const live = (patch: Partial<LiveReport> = {}): LiveReport => ({
  signals: signals(),
  progress: {
    slices: 5,
    activeSlices: [2],
    slice: { n: 2, at: 2 },
    task: { id: "T5", at: 2, of: 3 },
    done: 3,
    total: 12,
    underWay: 0,
    words: { place: "step 2 of 5 · task 2 of 3 (T5)" },
  },
  needs: [],
  refusal: null,
  question: null,
  ...patch,
})
const building = (patch: Partial<TaskDetail> = {}) =>
  detail({
    stage: "implement",
    session: {
      agent: "codex",
      phase: "implement",
      state: "busy",
      heartbeat: NOW,
      since: NOW - 14 * MIN,
      checkout: "/repo",
    },
    live: live(),
    ...patch,
  })

const api = {
  doc: async () => ({ name: "x", markdown: "# x", validation: { valid: true, errors: [] } }),
  changes: async () => null,
  cost: async () => {
    throw new Error("x")
  },
  needSet: mock(async (_id: string, _for: string, note: string) => ({ note }) as never),
} as unknown as Api & { needSet: ReturnType<typeof mock> }

const render = (task: TaskDetail, doc = "checkpoint") =>
  rtl.render(
    <TaskView
      task={task}
      doc={doc}
      version={1}
      theme="qualitylayer"
      api={api}
      go={() => {}}
      reload={() => {}}
      onCopy={() => {}}
      railOpen={false}
      onRail={() => {}}
    />,
  )

describe("the pill", () => {
  test("never shows the same status twice: no step line under the tabs", () => {
    const view = render(building())
    expect(view.queryByTestId("step-line")).toBeNull()
    expect(view.getAllByTestId("status-pill")).toHaveLength(1)
  })
})

describe("the header pinned on scroll", () => {
  test("shrinks to one line on the way down and opens again on the way up", async () => {
    const view = render(building())
    const scroller = view.getByTestId("task-scroll")
    Object.defineProperty(scroller, "scrollHeight", { value: 4000, configurable: true })
    Object.defineProperty(scroller, "clientHeight", { value: 600, configurable: true })
    const head = view.getByTestId("task-head")
    expect(head.dataset.pinned).toBe("false")
    const scrollTo = async (top: number) => {
      scroller.scrollTop = top
      await rtl.act(async () => {
        scroller.dispatchEvent(new Event("scroll"))
        await new Promise((done) => setTimeout(done, 300))
      })
    }
    await scrollTo(400)
    expect(head.dataset.pinned).toBe("true")
    expect(head.className).toContain("pinned")
    expect(view.getByTestId("step-tabs-row").hidden).toBe(true)
    // The pill stays in the pinned line.
    expect(rtl.within(head).getByTestId("status-pill")).toBeTruthy()
    await scrollTo(300)
    expect(head.dataset.pinned).toBe("false")
    expect(view.getByTestId("step-tabs-row").hidden).toBe(false)
  })
})

const need = (patch: Partial<Need> = {}): Need => ({
  for: "T14",
  what: "A Stripe test key for slice 4",
  why: "Slice 4 charges a test card in Stripe's test mode. Codex has no Stripe account and cannot make one.",
  kind: "secret",
  check: "STRIPE_TEST_SECRET_KEY",
  steps: [
    "In Stripe's dashboard, copy the test secret key.",
    "Add it to `.env.local` in this worktree.",
  ],
  place: ".env.local",
  ignored: true,
  state: "open",
  opened: NOW - 9 * MIN,
  waiting: null,
  set: null,
  reopened: null,
  resolved: null,
  told: false,
  ...patch,
})

describe("the need card", () => {
  test("what, why, two steps, Don't paste the key, and Done refuses a key in the note", async () => {
    const onSet = mock(async (_note: string) => true)
    const view = rtl.render(
      <NeedCard
        need={need()}
        agent="Codex"
        taskTitle="Charge a test card"
        last={false}
        onSet={onSet}
      />,
    )
    const card = view.getByTestId("need-card")
    expect(card.textContent).toContain("A Stripe test key for slice 4")
    expect(card.textContent).toContain("T14 · a secret")
    expect(card.textContent).toContain("Codex keeps building")
    expect(card.querySelectorAll("ol li")).toHaveLength(2)
    expect(card.textContent).toContain("Don't paste the key here")
    expect(card.textContent).toContain("The rest of the build goes on")
    const note = view.getByTestId("need-note") as HTMLInputElement
    rtl.fireEvent.change(note, { target: { value: "sk_test_51HqLyjGswQhJ2u4fakefakefake" } })
    expect(view.getByTestId("need-key").textContent).toContain(
      "That looks like a key. Put it in .env.local instead",
    )
    expect((view.getByTestId("need-done") as HTMLButtonElement).disabled).toBe(true)
    rtl.fireEvent.submit(note.closest("form") as HTMLFormElement)
    expect(onSet).not.toHaveBeenCalled()
    rtl.fireEvent.change(note, { target: { value: "In .env.local, the test-mode key" } })
    expect(view.queryByTestId("need-key")).toBeNull()
    rtl.fireEvent.click(view.getByTestId("need-done"))
    await rtl.waitFor(() => expect(onSet).toHaveBeenCalledWith("In .env.local, the test-mode key"))
  })

  test("once nothing else is left the card says the build waits; reopened, it says what was not found", () => {
    const waits = rtl.render(
      <NeedCard
        need={need({ waiting: NOW - 9 * MIN })}
        agent="Codex"
        taskTitle={null}
        last
        onSet={async () => true}
      />,
    )
    expect(waits.getByTestId("need-waiting").textContent).toContain("The build waits for this")
    expect(waits.getByTestId("need-card").textContent).toContain("Codex waits")
    expect(waits.getByTestId("need-card").textContent).toContain("Then Verify starts")
    waits.unmount()
    const reopened = rtl.render(
      <NeedCard
        need={need({ reopened: { at: NOW, why: "STRIPE_TEST_SECRET_KEY is not in .env.local" } })}
        agent="Codex"
        taskTitle={null}
        last={false}
        onSet={async () => true}
      />,
    )
    expect(reopened.getByTestId("need-reopened").textContent).toContain("Codex did not find it")
  })
})

describe("the sidebar rows", () => {
  test("the same states in miniature; stopped and your move sort into Needs you", () => {
    // Needs you and Running are the status grouping's lists.
    localStorage.setItem("qualitylayer-group-by", "status")
    const task = (id: string, title: string, patch: Partial<TaskDetail>) =>
      summary({ id, title, stage: "implement", session: building().session, ...patch })
    const view = rtl.render(
      <Sidebar
        tasks={[
          task("a", "Builder", { live: live() }),
          task("b", "Feedback sheet", {
            live: live({
              signals: signals({
                process: "gone",
                end: { at: NOW - MIN, kind: "session-end" },
                hook: { at: NOW - MIN, event: "SessionEnd", words: "" },
                transcript: NOW - MIN,
                tool: null,
              }),
            }),
          }),
          task("c", "Shared worker", {
            stage: "plan",
            live: live({
              progress: null,
              refusal: { lead: "Plan refused", words: "x", count: 1, at: NOW, since: NOW },
            }),
          }),
          task("d", "Stripe", { live: live({ needs: [need()] }) }),
        ]}
        projects={[]}
        filter={{ need: "", agent: "", project: "" }}
        onFilter={() => {}}
        route={{ view: "home" }}
        go={() => {}}
        theme="dark"
        onToggleTheme={() => {}}
        onOpenSearch={() => {}}
        identity={null}
        onHide={() => {}}
      />,
    )
    const you = rtl.within(view.getByTestId("group-you")).getAllByTestId("task-item")
    const running = rtl.within(view.getByTestId("group-running")).getAllByTestId("task-item")
    expect(you.map((r) => r.querySelector(".sub")?.textContent)).toEqual([
      "Session ended · continue with QL",
      "Stripe test key · build goes on",
    ])
    expect(running.map((r) => r.querySelector(".sub")?.textContent)).toEqual([
      "Building step 2 of 5 · 1 agent",
      "Plan refused · being fixed",
    ])
    expect(running[1]?.querySelector(".sub")?.className).toContain("red")
    expect(you[0]?.querySelector(".q-m-halt")).not.toBeNull()
  })
})
