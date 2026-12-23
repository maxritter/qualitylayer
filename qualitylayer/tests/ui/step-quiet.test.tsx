// A step not reached yet shows a quiet state (icon, heading, one line, a link back) instead of one bare
// line, and a step the agent is still writing lists what it does.

import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { TaskView } = await import("../../src/ui/TaskView.tsx")
const { demoTask } = await import("../../src/ui/demo/task/index.ts")
const { StepQuiet, FUTURE_LINE } = await import("../../src/ui/steps/StepQuiet.tsx")
const { stepActivity, stepIsWorking } = await import("../../src/ui/steps/readiness.ts")
const { FLOW_STEPS } = await import("../../src/core/flow.ts")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const api = {
  // The server answers 404 for a file the agent has not written.
  doc: async (_id: string, name: string) => {
    throw new Error(`${name} is not written yet`)
  },
  sections: async () => ({ name: "", role: null, preamble: "", sections: [] }),
  putComments: async () => [],
  artifact: async () => "",
  evidence: async () => ({ name: "x", kind: "text", text: "" }),
  taskArtifacts: async () => ({ task: [], project: [] }),
  cost: async () => {
    throw new Error("no transcripts")
  },
} as never

describe("a step being written", () => {
  test("the Plan tab of a task still writing it lists what the agent does, never an empty page", async () => {
    const task = demoTask("plan-work")
    expect(task.docs.find((doc) => doc.name === "01-plan.md")?.exists).toBe(false)
    const go = mock((_to: unknown) => {})
    const view = rtl.render(
      <TaskView
        task={task}
        doc="01-plan.md"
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
    const quiet = await view.findByTestId("step-page")
    expect(quiet.querySelector("h1")?.textContent).toBe("Plan")
    expect(rtl.within(quiet).getAllByTestId("stage-item").length).toBeGreaterThan(0)
    expect(rtl.within(quiet).queryByRole("button", { name: /Back to/ })).toBeNull()
    expect(go).not.toHaveBeenCalled()
  })
})

describe("a step not reached yet", () => {
  test("every step names itself and says what happens there and who does it", () => {
    const seen = new Set<string>()
    for (const { id, label } of FLOW_STEPS) {
      const view = rtl.render(<StepQuiet step={id} kind="future" back={null} />)
      const quiet = view.getByTestId("step-quiet")
      const heading = quiet.querySelector("h1")?.textContent ?? ""
      const line = quiet.querySelector("p")?.textContent ?? ""
      // The heading says which step this is, in its own words; the line says what happens there.
      expect(heading.toLowerCase()).toContain(label.toLowerCase().slice(0, 4))
      expect(line).toBe(FUTURE_LINE[id as keyof typeof FUTURE_LINE])
      expect(line.length).toBeGreaterThan(40)
      seen.add(line)
      view.unmount()
    }
    // No two steps share a sentence, so none falls back to a generic one.
    expect(seen.size).toBe(FLOW_STEPS.length)
  })

  test("the steps in the App Model's words: who reads, who writes, who starts", () => {
    expect(FUTURE_LINE.plan).toContain("The page you approve")
    expect(FUTURE_LINE.implement).toContain("after Plan approval")
    expect(FUTURE_LINE.verify).toContain("after the build")
  })

  test("the way back keeps its label and its action", () => {
    const open = mock(() => {})
    const view = rtl.render(
      <StepQuiet step="verify" kind="future" back={{ label: "Implement", open }} />,
    )
    rtl.fireEvent.click(view.getByRole("button", { name: /Back to Implement/ }))
    expect(open).toHaveBeenCalledTimes(1)
  })

  test("a line the caller gives replaces the step's own", () => {
    const view = rtl.render(
      <StepQuiet step="plan" kind="future" line="We’re still asking." back={null} />,
    )
    expect(view.getByTestId("step-quiet").textContent).toContain("We’re still asking.")
    expect(view.getByTestId("step-quiet").textContent).not.toContain(FUTURE_LINE.plan)
  })

  test("what the agent does now is one short line, and nothing when only the person wrote", () => {
    const now = 1_000_000
    const base = demoTask("plan-work")
    const withSignals = (patch: Record<string, unknown>) =>
      stepActivity(
        {
          ...base,
          live: {
            ...base.live,
            progress: base.live?.progress ?? null,
            refusal: base.live?.refusal ?? null,
            question: base.live?.question ?? null,
            needs: [],
            signals: {
              agent: "antigravity",
              hook: { at: now - 30_000, event: "PreInvocation", words: "" },
              tool: null,
              transcript: now - 30_000,
              cli: null,
              question: null,
              process: "alive",
              end: null,
              agents: [],
              ...patch,
            },
          },
        },
        now,
      )

    expect(withSignals({ modelWaiting: true })).toBe("Thinking for 30 s")
    expect(
      withSignals({
        modelWaiting: true,
        todo: { at: now - 5_000, items: [{ text: "Draft the Plan", state: "now" }] },
      }),
    ).toBe("Draft the Plan · Thinking for 30 s")
    expect(withSignals({ tool: { at: now - 2_000, words: "Reading ledger.py" } })).toBe(
      "Reading ledger.py",
    )
    expect(
      withSignals({
        hook: { at: now - 2_000, event: "UserPromptSubmit", words: "you wrote to it" },
      }),
    ).toBeUndefined()
  })

  test("keeps stepIsWorking true while an attached agent is quiet rather than reverting to Draft (#282)", () => {
    const now = 10_000_000
    const base = demoTask("plan-work")
    const quietTask = {
      ...base,
      stage: "implement" as const,
      action: null,
      live: {
        ...base.live,
        progress: null,
        refusal: null,
        question: null,
        needs: [],
        signals: {
          agent: "claude-code" as const,
          // Last hook 3 minutes ago (> SHELL_QUIET_MS) -> shellStatus is "quiet", still alive.
          hook: { at: now - 180_000, event: "PostToolUse", words: "Editing file" },
          tool: null,
          transcript: now - 180_000,
          cli: null,
          question: null,
          process: "alive" as const,
          end: null,
          agents: [],
        },
      },
    }
    expect(stepIsWorking(quietTask, now)).toBe(true)
  })
})
