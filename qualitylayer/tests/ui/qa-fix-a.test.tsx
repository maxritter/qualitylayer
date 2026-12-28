// The QA fix round, lane A: what the whole-App pass found on the step pages, the shell, the keys
// and the rules the pictures cannot show (empty states, live updates, narrow windows, themes).

import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { type Item, KIND_LABEL, orderItems } from "../../src/core/items.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { detail, pendingGate } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { TaskView } = await import("../../src/ui/TaskView.tsx")
const { StepActions } = await import("../../src/ui/StepActions.tsx")
const { StepLine } = await import("../../src/ui/kit/StepLine.tsx")
const { NeedsYou } = await import("../../src/ui/kit/NeedsYou.tsx")
const { FUTURE_LINE } = await import("../../src/ui/steps/StepQuiet.tsx")
const { diagramKind, endLifelines } = await import("../../src/ui/reader/MermaidBlock.tsx")
const { defaultDoc, stageTabs, stepLineFor } = await import("../../src/ui/model.ts")
const { tokensTimeline } = await import("../../src/ui/demo/timeline.ts")

import type { Api } from "../../src/ui/api.ts"

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const NOW = Date.now()
const session = (state: "busy" | "waiting" = "busy", minutes = 0) => ({
  agent: "claude-code",
  phase: "implement",
  state,
  heartbeat: NOW - minutes * 60_000,
  since: NOW - 3_600_000,
  checkout: "/repo",
})
const docs = detail().docs.map((d) => ({ ...d, exists: true }))

const api = {
  doc: async (_id: string, name: string) => ({
    name,
    markdown: `# ${name}\n\nText.`,
    validation: { valid: true, errors: [] },
  }),
  putComments: async () => [],
  artifact: async () => "",
  evidence: async () => ({ name: "x", kind: "text", text: "" }),
  changes: async () => ({
    base: "a",
    head: "b",
    files: [],
    commits: [],
    uncommitted: [],
    diff: "",
  }),
  fileDiff: async () => "",
  cost: async () => {
    throw new Error("no transcripts")
  },
} as unknown as Api

function page(task: ReturnType<typeof detail>, doc: string | null, go = mock((_r: unknown) => {})) {
  const view = rtl.render(
    <TaskView
      task={task}
      doc={doc}
      version={1}
      theme="qualitylayer"
      api={api}
      go={go}
      reload={() => {}}
      onCopy={() => {}}
      railOpen={false}
      onRail={() => {}}
    />,
  )
  return { view, go }
}

const checked = {
  groups: [],
  total: 6,
  passed: 6,
  failed: 0,
  user: [],
  minutes: { checks: 1, checking: 1 },
  now: [],
  rounds: 1,
  agents: 1,
  stale: [],
} as never

function item(id: string, kind: Item["kind"], patch: Partial<Item> = {}): Item {
  return {
    id,
    step: "verify",
    family: "decide",
    kind,
    kindLabel: KIND_LABEL[kind],
    what: `What ${id} says`,
    answers: { options: ["agree", "change"] },
    blocking: false,
    state: "open",
    ...patch,
  }
}

describe("Verify passed turns the Verify page to the person and it agrees with itself (must-fix 1)", () => {
  const passed = (patch: Record<string, unknown> = {}) =>
    detail({
      stage: "verify",
      verifyMode: "yours",
      session: session("waiting"),
      docs,
      timeline: tokensTimeline(),
      checklist: checked,
      items: [item("r1", "confirm"), item("r2", "found")],
      ...patch,
    })

  test("the task opens on Verify, its review, with no line repeating the status", () => {
    expect(defaultDoc(passed())).toBe("verify")
    const { view } = page(passed(), null)
    // The way on is the step's own action; no line under the tabs repeats the status.
    expect(view.queryByTestId("step-line")).toBeNull()
  })

  test("a review the person asked changes of, or one with the gate open, still opens on Verify", () => {
    expect(defaultDoc(passed({ gate: pendingGate("final") }))).toBe("verify")
    expect(
      defaultDoc(
        passed({
          changesRequested: {
            round: 1,
            notes: [{ id: "n", text: "x", state: "open" }],
          },
        } as never),
      ),
    ).toBe("verify")
  })

  test("the Verify step line of an agent that waits does not say it is writing the description", () => {
    const line = stepLineFor(passed(), "verify", 0, NOW)
    expect(line.title).not.toContain("writing")
    expect(line.title).toBe("Waits for your review")
    expect(line.text).toContain("2 items need you")
    expect(line.tone).toBe("you")
  })
})

describe("the approved Plan hands off to Implement", () => {
  test("the page opens on the Plan, where the build starts, once the Plan is approved", () => {
    const approved = detail({
      stage: "implement",
      action: "implement",
      session: session("waiting"),
      docs,
    })
    expect(defaultDoc(approved)).toBe("01-plan.md")
  })
})

describe("a step not reached opens to one sentence (rule 7b)", () => {
  // The Plan is being written: the build and its checks are ahead.
  const early = () => detail({ stage: "plan", session: session("waiting") })

  test("each step ahead says what will happen there, as the tab's description too", () => {
    const tabs = stageTabs(early(), NOW)
    for (const label of ["Implement", "Verify"]) {
      const tab = tabs.find((t) => t.label === label)
      expect(tab?.enabled).toBe(false)
      expect(tab?.sentence).not.toBe("")
      expect(tab?.title).toContain("Not reached yet.")
      expect(tab?.title).toContain(tab?.sentence ?? "never")
    }
  })

  test("a click on the tab opens the page, and the page says the sentence", () => {
    const go = mock((_r: unknown) => {})
    const { view } = page(early(), "01-plan.md", go)
    const tab = view.getByRole("button", { name: /^Verify/ })
    expect((tab as HTMLButtonElement).disabled).toBe(false)
    rtl.fireEvent.click(tab)
    expect(go).toHaveBeenLastCalledWith({
      view: "task",
      id: "proj~2026-09-18-add-version-flag",
      doc: "verify",
    })
    view.unmount()
    // A step not reached draws the quiet line: its name, what happens there and who writes it.
    for (const [doc, step, back] of [
      ["implement", "implement", "Plan"],
      ["verify", "verify", "Implement"],
    ] as const) {
      const on = page(early(), doc).view
      const quiet = on.getByTestId("step-quiet")
      expect(quiet.getAttribute("data-kind")).toBe("future")
      expect(quiet.textContent).toContain(FUTURE_LINE[step])
      expect(quiet.textContent).toContain(`Back to ${back}`)
      expect(on.queryByTestId("step-line")).toBeNull()
      on.unmount()
    }
  })

  test("← and → move across every step, the reached or not", () => {
    const { view } = page(early(), "01-plan.md")
    const steps = rtl.within(view.getByRole("navigation", { name: "The task’s steps" }))
    const step = (name: string) => steps.getByRole("button", { name: new RegExp(`^${name}`) })
    step("Plan").focus()
    rtl.fireEvent.keyDown(step("Plan"), { key: "ArrowRight" })
    expect(document.activeElement).toBe(step("Implement"))
    rtl.fireEvent.keyDown(step("Implement"), { key: "End" })
    expect(document.activeElement).toBe(step("Verify"))
    rtl.fireEvent.keyDown(step("Verify"), { key: "Home" })
    expect(document.activeElement).toBe(step("Plan"))
  })
})

describe("a gate whose task has no list says there is nothing to look at (must-fix 3)", () => {
  test("Plan, with no items at all", () => {
    const { view } = page(
      detail({
        stage: "plan",
        action: "review",
        gate: { ...pendingGate("01-plan.md"), id: "g", targets: ["01-plan.md"] },
        session: session("waiting"),
        docs,
      } as never),
      "01-plan.md",
    )
    expect(view.getByTestId("needs-you")).toBeDefined()
    expect(view.getByText("Nothing needs a closer look; read the Plan and approve.")).toBeDefined()
  })
})

describe("⌘↵ never opens a menu (must-fix 7)", () => {
  test("the StepLine rule on its own: a main button marked keyOpensMenu is not run by the key", () => {
    const onClick = mock(() => {})
    rtl.render(
      <StepLine
        who="you"
        state="Waits"
        main={{
          label: "Go",
          onClick,
          keyOpensMenu: true,
          menu: [{ label: "Go on", onSelect: () => {} }],
        }}
      />,
    )
    rtl.fireEvent.keyDown(window, { key: "Enter", ctrlKey: true })
    expect(onClick).not.toHaveBeenCalled()
  })
})

describe("↓ from a fresh page enters the list (should-fix 15)", () => {
  test("with nothing focused, ↓ focuses the first item; with focus elsewhere it does nothing", () => {
    const items = [item("a", "decision", { step: "plan" }), item("b", "decision", { step: "plan" })]
    const view = rtl.render(
      <NeedsYou items={items} answers={{}} onAnswer={() => {}} empty="Nothing." />,
    )
    const rows = view.getAllByTestId("item")
    ;(document.activeElement as HTMLElement | null)?.blur()
    rtl.fireEvent.keyDown(window, { key: "ArrowDown" })
    expect(document.activeElement).toBe(rows[0] ?? null)
    // Now the list's own keys move on.
    rtl.fireEvent.keyDown(rows[0] as HTMLElement, { key: "ArrowDown" })
    expect(document.activeElement).toBe(rows[1] ?? null)
  })

  test("a field being typed in keeps its arrow keys", () => {
    const items = [item("a", "decision", { step: "plan" })]
    const view = rtl.render(
      <div>
        <input data-testid="field" />
        <NeedsYou items={items} answers={{}} onAnswer={() => {}} empty="Nothing." />
      </div>,
    )
    const field = view.getByTestId("field")
    field.focus()
    rtl.fireEvent.keyDown(field, { key: "ArrowDown" })
    expect(document.activeElement).toBe(field)
  })
})

describe("the order of a review: what it waits on comes first (should-fix 4)", () => {
  test("another agent's findings and a teammate's comment sit before the pictures and decisions", () => {
    const ordered = orderItems([
      item("m", "mockup", { step: "plan" }),
      item("d", "decision", { step: "plan" }),
      item("t", "teammate", { step: "plan" }),
      item("f1", "finding", { step: "plan" }),
      item("f2", "finding", { step: "plan" }),
      item("x", "confirm", { step: "plan" }),
    ])
    expect(ordered.map((i) => i.id)).toEqual(["x", "t", "f1", "f2", "m", "d"])
  })
})

describe("diagram frames name the diagram (should-fix 3)", () => {
  test("sequence, flow and architecture, each by its source", () => {
    expect(diagramKind("sequenceDiagram\n  A->>B: hi")).toBe("sequence")
    expect(diagramKind("flowchart LR\n  A[Usage] --> B{Open?}\n  B -->|yes| C[Counted]")).toBe(
      "flow",
    )
    expect(diagramKind("flowchart LR\n  A[Gateway] --> B[(Ledger)]")).toBe("architecture")
    expect(diagramKind("stateDiagram-v2\n  [*] --> A")).toBe("state")
  })
})

describe("a sequence diagram ends where its last message does (should-fix 3)", () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" aria-roledescription="sequence" width="594" height="2024" viewBox="-12 -12 594 2024">' +
    '<line class="actor-line" x1="5" y1="77" x2="5" y2="2000"/>' +
    '<text class="messageText" x="5" y="92">hello</text>' +
    '<line class="messageLine0" x1="5" y1="120" x2="100" y2="120"/>' +
    "</svg>"

  test("the lifelines stop below the last message and the drawing shrinks to match", () => {
    const out = endLifelines(svg)
    expect(out).toContain('y2="144"')
    expect(out).toContain('viewBox="-12 -12 594 168"')
    expect(out).toContain('height="168"')
  })

  test("another kind of diagram is left as Mermaid drew it", () => {
    const flow = svg.replace(
      'aria-roledescription="sequence"',
      'aria-roledescription="flowchart-v2"',
    )
    expect(endLifelines(flow)).toBe(flow)
  })
})

describe("Plan step lines (should-fix 5, 6)", () => {
  const planGate = { ...pendingGate("01-plan.md"), id: "g", targets: ["01-plan.md"] }
  const answered = {
    id: "c1",
    doc: "01-plan.md",
    quote: "a passage",
    remark: "Should a replayed day change a final invoice?",
    created: NOW - 5000,
    delivered: true,
    answer: "No: a final invoice is never reopened.",
  }

  test("a comment the agent answered is what the line says", () => {
    const line = stepLineFor(
      detail({
        stage: "plan",
        gate: planGate,
        session: session("waiting"),
        docs,
        comments: [answered],
      } as never),
      "01-plan.md",
      0,
      NOW,
    )
    expect(line.title).toBe("Waits for your approval")
    expect(line.text).toContain("Your feedback was answered.")
  })

  test("the reviewer row is not drawn until someone is asked (it is, once asked: views.test)", () => {
    const noAsk = page(
      detail({
        stage: "plan",
        gate: planGate,
        session: session("waiting"),
        docs,
        items: [],
      } as never),
      "01-plan.md",
    ).view
    expect(noAsk.queryByTestId("gate-reviewers")).toBeNull()
  })
})

describe("Verify 1e: the line says why a security review ran first (should-fix 8)", () => {
  test("after the review of a change that crosses a trust boundary", () => {
    const line = stepLineFor(
      detail({
        stage: "verify",
        session: session("busy"),
        docs,
        quality: [{ step: "security", state: "done" }],
      } as never),
      "verify",
      0,
      NOW,
    )
    expect(line.text).toBe("The change crosses a trust boundary, so a security review ran first.")
  })
})

describe("Plan 1d: a change handed back counts nothing open (should-fix 11)", () => {
  test("the Plan's ring is the done one, and nothing beside the name counts", () => {
    const { view } = page(
      detail({
        stage: "plan",
        handedBack: { prompt: "do it", reason: "small" },
        session: session("waiting"),
        docs,
        items: [item("h", "handback", { step: "plan" })],
      } as never),
      "01-plan.md",
    )
    const steps = rtl.within(view.getByRole("navigation", { name: "The task’s steps" }))
    const tab = steps.getByRole("button", { name: /^Plan/ })
    expect(tab.textContent).toBe("Plan")
    expect(tab.querySelector(".ir-step-symbol")?.getAttribute("data-who")).toBe("done")
  })
})

describe("Verify 1f: Send N changes is the one request for changes (should-fix 10)", () => {
  test("Request changes… is not drawn beside it", () => {
    const step = {
      tone: "you" as const,
      title: "Waits for your review",
      text: "",
      primary: { kind: "approve" as const, label: "Approve" },
      secondary: { kind: "changes" as const, label: "Request changes…", disabled: false },
      command: null,
      progress: null,
    }
    const view = rtl.render(
      <StepActions
        step={step}
        busy={false}
        items={[item("a", "decision", { step: "verify" })]}
        answers={{ a: { kind: "change", at: 1 } }}
        onApprove={() => {}}
        onChanges={() => {}}
        onOpen={() => {}}
        onCopy={() => {}}
      />,
    )
    expect(view.getByTestId("step-main").textContent).toBe("Send 1 change")
    expect(view.queryByRole("button", { name: "Request changes…" })).toBeNull()
  })
})

describe("rule 8: a live update keeps what you picked and says 'updated'", () => {
  test("a stream event reloads the open task; the unsent answer stays and the item is marked", async () => {
    const { App } = await import("../../src/ui/App.tsx")
    const { DEFAULT_CONFIG } = await import("../../src/core/config-values.ts")
    const { summary } = await import("../helpers/uiFixtures.ts")
    const sources: { onmessage: ((e: { data: string }) => void) | null; close: () => void }[] = []
    const Real = (globalThis as { WebSocket?: unknown }).WebSocket
    ;(globalThis as { WebSocket?: unknown }).WebSocket = class {
      onmessage: ((e: { data: string }) => void) | null = null
      constructor() {
        sources.push(this)
      }
      close() {}
    }
    try {
      const id = "proj~2026-09-18-add-version-flag"
      const gate = { ...pendingGate("01-plan.md"), id: "g", targets: ["01-plan.md"] }
      const plan = (patch: Partial<Item>) =>
        detail({
          id,
          stage: "plan",
          action: "review",
          gate,
          session: session("waiting"),
          docs,
          items: [item("d1", "decision", { step: "plan", ...patch })],
        } as never)
      let version = 1
      const fake = {
        tasks: async () => [summary({ id, stage: "plan" })],
        projects: async () => [{ id: "proj", name: "fixture", root: "/repo" }],
        config: async () => DEFAULT_CONFIG,
        identity: async () => {
          throw new Error("offline")
        },
        team: async () => {
          throw new Error("offline")
        },
        subagents: async () => [],
        links: async () => [],
        find: async () => [],
        task: async () =>
          version === 1
            ? plan({ state: "chosen", answer: { kind: "agree", at: 5 }, digest: "one" })
            : plan({
                state: "chosen",
                answer: { kind: "agree", at: 5 },
                digest: "two",
                updated: true,
              }),
        doc: async () => ({
          name: "01-plan.md",
          markdown: "# Plan",
          validation: { valid: true, errors: [] },
        }),
        comments: async () => [],
        putComments: async () => [],
        cost: async () => {
          throw new Error("none")
        },
        artifact: async () => "",
      } as unknown as Api
      window.history.replaceState(null, "", `/#/task/${encodeURIComponent(id)}/01-plan.md`)
      const view = rtl.render(<App api={fake} events={true} />)
      const row = await view.findByTestId("item")
      expect(row.textContent).not.toContain("updated")
      expect(rtl.within(row).getByTestId("chosen").textContent).toContain("Agree")
      version = 2
      await rtl.act(async () => {
        for (const source of sources)
          source.onmessage?.({ data: JSON.stringify({ type: "task-changed" }) })
      })
      await rtl.waitFor(() => expect(view.getByTestId("item").textContent).toContain("updated"))
      expect(rtl.within(view.getByTestId("item")).getByTestId("chosen").textContent).toContain(
        "Agree",
      )
    } finally {
      ;(globalThis as { WebSocket?: unknown }).WebSocket = Real
      window.history.replaceState(null, "", "/")
    }
  })
})

describe("narrow windows and themes (rule 10)", () => {
  const css = (...parts: string[]) =>
    readFileSync(join(import.meta.dir, "../../src/ui", ...parts), "utf8")

  test("10b: the steps scroll sideways instead of wrapping or shrinking", () => {
    const bars = css("shell", "task-bar.css")
    const row = bars.match(/(?:^|\n)\.tb-steps nav \{[^}]*\}/)?.[0] ?? ""
    const step = bars.match(/(?:^|\n)\.tb-step \{[^}]*\}/)?.[0] ?? ""
    expect(row).toMatch(/overflow-x:\s*auto/)
    expect(step).toMatch(/white-space:\s*nowrap/)
    expect(step).toMatch(/flex:\s*none|flex-shrink:\s*0/)
  })

  test("10c: below 900 px an item's answers drop under its words", () => {
    const kit = css("kit", "kit.css")
    const narrow = kit.slice(
      kit.indexOf("@media (max-width: 899.98px)"),
      kit.indexOf("@media (max-width: 680px)"),
    )
    expect(narrow).toMatch(/\.q-item\s*\{\s*grid-template-columns:\s*14px minmax\(0, 1fr\)/)
    expect(narrow).toMatch(/\.q-item \.acts\s*\{[^}]*grid-column:\s*2[^}]*order:\s*2/)
  })

  test("10d: every colour token has a light and a dark value", () => {
    const palette = css("brand", "palette.css")
    const block = (opening: string): Map<string, string> => {
      const start = palette.indexOf(opening)
      expect(start).toBeGreaterThan(-1)
      const body = palette.slice(palette.indexOf("{", start) + 1, palette.indexOf("}", start))
      return new Map(
        [...body.matchAll(/(--ql-[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [
          m[1] as string,
          (m[2] as string).trim(),
        ]),
      )
    }
    const colour = (value: string) =>
      /^(#|rgb|hsl|oklch|color-mix)/.test(value) && !/shadow/.test(value)
    const light = block(':root,\n:root[data-theme="light"]')
    const dark = block(':root[data-theme="dark"]')
    const system = block("@media (prefers-color-scheme: dark) {\n  :root {")
    // The amber of the mark and its wash read the same on both themes; its ink and line change.
    const SAME_ON_BOTH = new Set(["--ql-amber", "--ql-amber-soft"])
    const colours = (m: Map<string, string>) => [...m].filter(([, v]) => colour(v)).map(([k]) => k)
    expect(colours(light).length).toBeGreaterThan(20)
    // What the light theme colours, the dark theme colours too, whether the system or the person chose it.
    expect(colours(light).filter((name) => !dark.has(name) && !SAME_ON_BOTH.has(name))).toEqual([])
    expect(colours(light).filter((name) => !system.has(name) && !SAME_ON_BOTH.has(name))).toEqual(
      [],
    )
    expect(colours(dark).filter((name) => !light.has(name))).toEqual([])
  })
})

describe("what the lane C fixtures lean on", () => {
  test("Plan 1b counts what the card counted: the agent's decisions are one item of it", async () => {
    const { settledLineFor } = await import("../../src/ui/model.ts")
    const settled = (id: string, kind: Item["kind"], patch: Partial<Item> = {}) =>
      item(id, kind, { step: "plan", state: "settled", settledAt: 1_000, ...patch })
    const line = settledLineFor(
      [
        settled("a", "mockup"),
        settled("b", "decision"),
        settled("c", "decided", { count: 7 }),
        settled("d", "done"),
        settled("e", "decision", { kindLabel: "Decided with you in Plan" }),
      ],
      false,
    )
    expect(line).toMatch(/4 items settled · the agent's 7 decisions kept$/)
  })

  test("a Plan receipt names a request for changes instead of an approval", async () => {
    const changed = detail({
      stage: "plan",
      action: null,
      docs,
      gate: { ...pendingGate("01-plan.md"), decision: "changes", decided: 1_000 },
      items: [item("a", "decision", { step: "plan", state: "settled", settledAt: 1_000 })],
    })
    const { view } = page(changed, "01-plan.md")
    expect(await view.findByText(/You sent changes at/)).toBeTruthy()
    expect(view.queryByText(/Approved by you at/)).toBeNull()
  })
})
