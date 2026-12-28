// Focused tests for v15 App UX fixes:
// - Uncapped terminal dock + Expand/Restore toggle (layout.tsx)
// - Top-bar amber "Needs you" beacon + click-to-jump popover (NeedsYouBeacon.tsx)
// - The one request beside the task's name (TaskAsk.tsx)
// - Confirmed-only OS notifications (2s debounce hold, dedup, click-focus routes, #277 archived)

import { afterAll, afterEach, describe, expect, test } from "bun:test"
import type { TaskAttention } from "../../src/interaction/contracts.ts"
import type { ForYouItem } from "../../src/ui/model.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { summary } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { TerminalLayoutProvider, terminalLayoutPreference, useTerminalLayout } = await import(
  "../../src/ui/agent-window/layout.tsx"
)
const { liveNoticesFor, liveNoticeOf, runLiveNoticeOf, windowTitle } = await import(
  "../../src/ui/live-notify.ts"
)
const { NOTICE_HOLD_MS, waitConfirmed, waitHoldWakeAt } = await import(
  "../../src/ui/live-notify-app.ts"
)
const { TaskAsk } = await import("../../src/ui/shell/TaskAsk.tsx")
const { NeedsYouBeacon } = await import("../../src/ui/shell/NeedsYouBeacon.tsx")
const { NeedsYouCountProvider } = await import("../../src/ui/shell/needs-you-count.tsx")

afterEach(() => {
  rtl.cleanup()
  window.localStorage.clear()
})
afterAll(() => unmountDom(rtl))

const Ask = ({
  attention,
  onAction,
  viewed = null,
}: {
  attention: TaskAttention | null
  onAction: (item: TaskAttention) => void
  viewed?: string | null
}) => (
  <TaskAsk
    asks={{ attention, onAction, waking: false, pendingApproval: null }}
    reads={{ viewed, stage: null, approving: false }}
    tabs={[]}
  />
)

describe("uncapped terminal dock and Expand/Restore toggle", () => {
  test("terminalLayoutPreference preserves widths beyond legacy 760px cap and enforces 320px floor", () => {
    expect(terminalLayoutPreference(JSON.stringify({ width: 980 }))).toEqual({ width: 980 })
    expect(terminalLayoutPreference(JSON.stringify({ width: 120 }))).toEqual({ width: 320 })
    expect(terminalLayoutPreference("not-json")).toEqual({ width: 520 })
  })

  test("toggleExpand expands terminal dock to viewport - 360px and restores prior width", () => {
    Object.defineProperty(window, "innerWidth", { value: 1440, configurable: true })

    function Probe() {
      const layout = useTerminalLayout()
      if (!layout) return null
      return (
        <div>
          <span data-testid="width">{layout.width}</span>
          <span data-testid="max-width">{layout.maxWidth}</span>
          <span data-testid="expanded">{String(layout.expanded)}</span>
          <button type="button" data-testid="toggle" onClick={layout.toggleExpand}>
            toggle
          </button>
        </div>
      )
    }

    const view = rtl.render(
      <TerminalLayoutProvider>
        <Probe />
      </TerminalLayoutProvider>,
    )
    expect(view.getByTestId("width").textContent).toBe("520")
    expect(view.getByTestId("max-width").textContent).toBe("1080")
    expect(view.getByTestId("expanded").textContent).toBe("false")

    rtl.fireEvent.click(view.getByTestId("toggle"))
    expect(view.getByTestId("width").textContent).toBe("1080")
    expect(view.getByTestId("expanded").textContent).toBe("true")

    rtl.fireEvent.click(view.getByTestId("toggle"))
    expect(view.getByTestId("width").textContent).toBe("520")
    expect(view.getByTestId("expanded").textContent).toBe("false")
  })
})

describe("top-bar amber Needs you beacon and inline Action Banner", () => {
  test("NeedsYouBeacon stays hidden when count is 0 and jumps on popover item click", () => {
    const empty = rtl.render(
      <NeedsYouCountProvider count={0} items={[]} questions={[]}>
        <NeedsYouBeacon />
      </NeedsYouCountProvider>,
    )
    expect(empty.queryByTestId("needs-you-beacon")).toBeNull()
    rtl.cleanup()

    const jumped: string[] = []
    const task = summary({ id: "repo~plan-ready", title: "Ship v15 Inbox", stage: "plan" })
    const item = {
      key: "repo~plan-ready:gate",
      title: "Ship v15 Inbox",
      since: Date.now() - 60_000,
      action: { label: "Approve plan", route: "#/task/repo~plan-ready/01-plan.md" },
      own: { task },
    } as unknown as ForYouItem

    const view = rtl.render(
      <NeedsYouCountProvider
        count={1}
        items={[item]}
        questions={[]}
        onJump={(picked) => jumped.push(picked.key)}
      >
        <NeedsYouBeacon />
      </NeedsYouCountProvider>,
    )
    const beacon = view.getByTestId("needs-you-beacon")
    expect(beacon.textContent).toContain("Needs you")
    expect(beacon.textContent).toContain("1")

    rtl.fireEvent.click(beacon)
    const row = view.getByTestId("needs-you-beacon-item")
    expect(row.textContent).toContain("Ship v15 Inbox")
    rtl.fireEvent.click(row)
    expect(jumped).toEqual(["repo~plan-ready:gate"])
  })

  test("an approval on its own page is not asked for twice, and a stopped agent asks in red", () => {
    const clicked: string[] = []
    const planApproval: TaskAttention = {
      kind: "plan-approval",
      summary: "Plan is ready for your approval",
      actionLabel: "Review Plan",
      since: 1_000,
      target: { surface: "step", step: "plan" },
    }
    const view = rtl.render(
      <Ask attention={planApproval} onAction={(a) => clicked.push(a.kind)} viewed="plan" />,
    )
    // Its Approve stands in the same row.
    expect(view.queryByTestId("task-ask")).toBeNull()
    rtl.cleanup()

    const stalled: TaskAttention = {
      kind: "session-stalled",
      summary: "Agent stopped before finishing",
      actionLabel: "Continue",
      since: 2_000,
      target: { surface: "terminal" },
    }
    const stalledView = rtl.render(
      <Ask attention={stalled} onAction={(a) => clicked.push(a.kind)} />,
    )
    expect(stalledView.getByTestId("task-ask").getAttribute("data-tone")).toBe("danger")
    rtl.fireEvent.click(stalledView.getByRole("button", { name: "Continue" }))
    expect(clicked).toEqual(["session-stalled"])
  })
})

describe("confirmed-only OS notifications (2s debounce hold, dedup, click-focus, #277)", () => {
  const NOW = 1_800_000_000_000

  test("enforces 2-second confirmation debounce hold before firing gate notifications", () => {
    expect(NOTICE_HOLD_MS).toBe(2_000)
    expect(waitConfirmed(NOW - 1_999, NOW)).toBe(false)
    expect(waitConfirmed(NOW - 2_000, NOW)).toBe(true)
    expect(waitHoldWakeAt(NOW - 500, NOW)).toBe(NOW + 1_500)
    expect(waitHoldWakeAt(NOW - 2_500, NOW)).toBeNull()

    const task = summary({
      id: "proj~gate-hold",
      title: "Gate hold test",
      stage: "plan",
      answers: "app",
      gate: {
        id: "g1",
        target: "01-plan.md",
        opened: NOW - 1_000,
        decision: "pending",
        settled: false,
      },
    })
    // Still inside 2s hold -> muted
    expect(liveNoticeOf(task, NOW)).toBeNull()
    // Confirmed after 2s -> fires with exact click-focus route
    const confirmed = liveNoticeOf(task, NOW + 1_000)
    expect(confirmed).not.toBeNull()
    expect(confirmed?.title).toBe("Gate hold test: Plan ready")
    expect(confirmed?.route).toContain("?focus=plan")
  })

  test("deduplicates repeated polls for the same confirmed notice", () => {
    const task = summary({
      id: "proj~dedup",
      title: "Dedup task",
      stage: "plan",
      answers: "app",
      gate: {
        id: "g2",
        target: "01-plan.md",
        opened: NOW - 5_000,
        decision: "pending",
        settled: false,
      },
    })
    const first = liveNoticesFor(new Set(), [task], NOW)
    expect(first.notices).toHaveLength(1)
    const second = liveNoticesFor(first.seen, [task], NOW + 1_000)
    expect(second.notices).toHaveLength(0)
  })

  test("runLiveNoticeOf holds permission prompts for 2s, focuses exact surface, and mutes archived tasks (#277)", () => {
    const baseRun = {
      id: "run-1",
      generation: 1,
      agent: "claude-code" as const,
      waitSince: new Date(NOW - 500).toISOString(),
      status: "running" as const,
      title: "Permission task",
      task: "proj~perm",
      purpose: { kind: "task" as const, task: "proj~perm" },
      terminalPrompt: "permission" as const,
      attention: "attention" as const,
    }
    expect(runLiveNoticeOf(baseRun, NOW)).toBeNull()
    const confirmed = runLiveNoticeOf(baseRun, NOW + 1_500)
    expect(confirmed?.title).toBe("Claude Code asks for permission")
    expect(confirmed?.route).toContain("?focus=terminal")

    // Archived task (#277) never emits OS notifications or dock badge counts.
    expect(
      runLiveNoticeOf(
        { ...baseRun, taskLifecycle: { stage: "implement", archived: true } },
        NOW + 5_000,
      ),
    ).toBeNull()
    const archivedTask = summary({
      id: "proj~archived",
      title: "Archived task",
      stage: "plan",
      archived: true,
      answers: "app",
      gate: {
        id: "g3",
        target: "01-plan.md",
        opened: NOW - 10_000,
        decision: "pending",
        settled: false,
      },
    })
    expect(liveNoticeOf(archivedTask, NOW)).toBeNull()
    expect(windowTitle([archivedTask], undefined, NOW).badge).toBe(0)
  })
})
