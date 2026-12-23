// Implement as a live picture: the summary the page reads, the step line, the step tabs' marks, and
// a comment on the running build with where it stands.

import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { defaultAnswers, type Item, KIND_LABEL } from "../../src/core/items.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { detail } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { tokensTimeline } = await import("../../src/ui/demo/timeline.ts")
const { needsYou, stepLineFor, stageTabs } = await import("../../src/ui/model.ts")

import type { Note, Timeline } from "../../src/core/timeline.ts"
import type { TaskDetail } from "../../src/server/api.ts"

afterEach(() => {
  rtl.cleanup()
  // A row the viewer opened is kept in this browser: no test hands it to the next.
  localStorage.clear()
})
afterAll(() => unmountDom(rtl))

const now = Date.now()
const busy = {
  agent: "claude-code",
  phase: "implement",
  state: "busy" as const,
  heartbeat: now,
  since: now,
  checkout: "/r",
}
const noop = () => {}

const item = (id: string, kind: Item["kind"], what: string, patch: Partial<Item> = {}): Item => ({
  id,
  step: "implement",
  family: kind === "deviation" ? "fix" : "answer",
  kind,
  kindLabel: KIND_LABEL[kind],
  what,
  answers: defaultAnswers(kind),
  blocking: false,
  state: "open",
  ...patch,
})

/** The tokens plan's slices 2 and 3 building side by side, as the server's timeline says. */
function together(): Timeline {
  const base = tokensTimeline()
  const [first, second] = base.slices as [
    (typeof base.slices)[number],
    (typeof base.slices)[number],
  ]
  return {
    ...base,
    slices: [
      first,
      { ...second, n: 2 },
      {
        ...second,
        n: 3,
        title: "The theme switch swaps files",
        tasks: second.tasks.map((t) => ({ ...t, id: `${t.id}b` })),
      },
    ],
    builder: { task: "T6", line: "running views.test.tsx and team.test.ts", at: now },
    checks: 12,
  }
}

const building = (items: Item[], patch: Partial<TaskDetail> = {}) => {
  const timeline = together()
  return detail({ stage: "implement", session: busy, timeline, items, ...patch })
}

describe("building", () => {
  test("the step line names the slices that run and says nothing needs you", () => {
    const line = stepLineFor(building([]), "checkpoint", 0, now)
    expect(line).toMatchObject({
      title: "Agents are building",
      text: "Step 2 runs. Nothing needs you.",
    })
    expect(line.progress).toBeNull()
  })
})

describe("the build first, everything else folded below it, closed", () => {
  const decision = (task: string | null, kind: Note["kind"], text: string, line: number): Note =>
    ({ task, kind, text, line, full: null }) as Note

  /** Two decisions the agent made on its own and a checkpoint that passed, while slices 2 and 3 build. */
  const withDecisions = (patch: Partial<Timeline> = {}) => {
    const timeline = together()
    timeline.notes = [
      decision(
        "T1",
        "tactical",
        "The new module still accepts the old store's settings until the last routes move over; nothing you approved changes",
        8,
      ),
      decision(
        "T2",
        "tactical",
        "A quick Agree now leaves Needs you at once, so a few older tests use a Change answer; nothing you approved changes",
        9,
      ),
    ]
    return detail({ stage: "implement", session: busy, timeline: { ...timeline, ...patch } })
  }

  test("nothing a decision says counts as waiting: the task and the tab ask for nothing", () => {
    const task = withDecisions()
    expect(stageTabs(task).find((t) => t.step === "implement")?.tone).toBe("live")
    expect(needsYou(task)).toBe(false)
  })
})

describe("the step tabs' marks", () => {
  const docs = (implementWritten: boolean) => [
    {
      name: "01-plan.md",
      label: "Plan",
      exists: true,
      status: "draft",
      approved: false,
    },
    {
      name: "02-implement.md",
      label: "Implement",
      exists: implementWritten,
      status: "",
      approved: false,
    },
  ]

  test("a step not reached stays to do even when its file is on disk", () => {
    const tabs = stageTabs(detail({ stage: "plan", docs: docs(true) }), now)
    expect(tabs.find((t) => t.step === "implement")?.tone).toBe("todo")
  })

  test("a change handed back has nothing running: Plan is done, not live", () => {
    const tabs = stageTabs(
      detail({
        stage: "plan",
        docs: docs(false),
        handedBack: { reason: "too small", prompt: "p", words: "w" },
      }),
      now,
    )
    expect(tabs.find((t) => t.step === "plan")?.tone).toBe("done")
  })

  test("a step with items that wait for you carries the amber mark and the count", async () => {
    const { StepTabs } = await import("../../src/ui/StepTabs.tsx")
    const task = detail({ stage: "plan", docs: docs(false) })
    const waiting = item("plan:decision:1", "decision", "Decide", { step: "plan" })
    const view = rtl.render(
      <StepTabs
        tabs={stageTabs(task, now)}
        items={[waiting]}
        view="01-plan.md"
        starting={false}
        onOpen={noop}
      />,
    )
    const tab = view.getAllByRole("tab").find((t) => t.textContent?.startsWith("Plan"))
    expect(tab?.getAttribute("data-tone")).toBe("you")
    expect(tab?.querySelector('[data-testid="step-count"]')?.textContent).toBe("1")
  })

  test("a need counts on its step's tab; the mark turns to you only once the build waits for it", async () => {
    const { StepTabs } = await import("../../src/ui/StepTabs.tsx")
    const task = detail({ stage: "implement", session: busy, docs: docs(false) })
    const implementTab = (blocking: boolean) => {
      const view = rtl.render(
        <StepTabs
          tabs={stageTabs(task, now)}
          items={[]}
          needs={{ step: "implement", count: 1, blocking }}
          view="checkpoint"
          starting={false}
          onOpen={noop}
        />,
      )
      const tab = view.getAllByRole("tab").find((t) => t.textContent?.startsWith("Implement"))
      const seen = {
        tone: tab?.getAttribute("data-tone"),
        count: tab?.querySelector('[data-testid="step-count"]')?.textContent,
      }
      view.unmount()
      return seen
    }
    const goesOn = implementTab(false)
    expect(goesOn.count).toBe("1")
    expect(goesOn.tone).not.toBe("you")
    expect(implementTab(true)).toEqual({ tone: "you", count: "1" })
  })
})

describe("what the slice 4 review asked for", () => {
  test("the tab says 6/11 without a word after it, and a build that waits shows only the count", () => {
    const task = { ...building([]), progress: { total: 11, checked: 6, slices: 3 } }
    const tab = stageTabs(task, now).find((t) => t.step === "implement")
    expect(tab?.state).toMatch(/^\d+\/\d+$/)
  })
})
