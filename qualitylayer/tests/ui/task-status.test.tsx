// The status chip's panel for a seven-step task at the moments the App Model gives it rows: early
// research while Discuss's batch is open, the review that starts with the Plan's draft, the Outline
// written while the person reads, the Outline's check by a fresh reader and a build session that
// waits. The helper rows name their step in plain words, never "Research" for a check of the Outline.

import { afterAll, afterEach, describe, expect, test } from "bun:test"
import type { RunAdapter, RunWindow } from "../../src/ui/run-context.tsx"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { StatusPanel } = await import("../../src/ui/shell/StatusPanel.tsx")
const { demoTask } = await import("../../src/ui/demo/task/index.ts")
const { backgroundAgents, shellStatus } = await import("../../src/core/interaction-shell/status.ts")
const { RunProvider, useRuns } = await import("../../src/ui/run-context.tsx")

afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))

type Task = ReturnType<typeof demoTask>

const text = (node: HTMLElement) => (node.textContent ?? "").replace(/\s+/g, " ").trim()

function panel(task: Task) {
  const now = Date.now()
  return rtl.render(
    <StatusPanel
      task={task}
      shell={{
        status: shellStatus(task, now),
        signals: null,
        agents: backgroundAgents(task, now),
        steps: [],
        nextForYou: null,
      }}
      now={now}
      onCopy={() => {}}
    />,
  )
}

function appRun(
  id: string,
  task: string,
  agent: RunWindow["agent"],
  nativeSession: string,
): RunWindow {
  return {
    id,
    task,
    agent,
    nativeSession,
    cwd: "/project",
    purpose: { kind: "task", task },
    generation: 1,
    status: "running",
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    idempotencyKey: id,
    startPhase: "ready",
    title: id,
    resumeLine: "",
  }
}

async function appPanel(
  runs: RunWindow[],
  sessionId: string | null = "lead",
  stopped = false,
  agent: string | null = "codex",
) {
  const task = demoTask("impl-start")
  const now = Date.now()
  const status = shellStatus(task, now)
  const adapter: RunAdapter = {
    list: async () => runs,
    start: async () => {
      throw new Error("Unexpected start")
    },
    control: async () => {
      throw new Error("Unexpected control")
    },
    attach: () => {
      throw new Error("Unexpected attach")
    },
  }
  function Selected() {
    return <output data-testid="selected-run">{useRuns().selected?.id}</output>
  }
  const view = rtl.render(
    <RunProvider adapter={adapter}>
      <StatusPanel
        task={task}
        shell={{
          status: {
            ...status,
            agent,
            state: stopped ? "stopped" : "working",
            signals: {
              agent,
              sessionId,
              hook: null,
              tool: null,
              transcript: null,
              cli: null,
              question: null,
              process: stopped ? "gone" : "alive",
              end: null,
              agents: [],
            },
          },
          signals: null,
          agents: [],
          steps: [],
          nextForYou: null,
        }}
        now={now}
        onCopy={() => {}}
      />
      <Selected />
    </RunProvider>,
  )
  await rtl.waitFor(() => expect(view.getAllByRole("button").length).toBeGreaterThan(0))
  const history = view.getByTestId("agent-details") as HTMLDetailsElement
  rtl.act(() => {
    history.open = true
  })
  return view
}

describe("the lead's App terminal identity", () => {
  test("only the exact task, agent and native session opens as the lead", async () => {
    const task = demoTask("impl-start").id
    const view = await appPanel([
      appRun("lead-run", task, "codex", "lead"),
      appRun("older-codex", task, "codex", "older"),
      appRun("claude-planner", task, "claude-code", "lead"),
      appRun("other-task", "another-task", "codex", "lead"),
    ])
    const lead = await view.findByTestId("lead-terminal")
    rtl.fireEvent.click(rtl.within(lead).getByRole("button", { name: "Open Codex terminal" }))
    expect(text(view.getByTestId("selected-run"))).toBe("lead-run")
    const others = view.getByTestId("other-app-sessions")
    expect(text(others)).toContain("Other App sessions")
    expect(rtl.within(others).getAllByRole("button")).toHaveLength(2)
    rtl.fireEvent.click(
      rtl.within(others).getByRole("button", { name: "Open Claude Code terminal" }),
    )
    expect(text(view.getByTestId("selected-run"))).toBe("claude-planner")
  })

  test.each(["unlinked", null])(
    "does not guess a lead terminal for identity %s",
    async (session) => {
      const task = demoTask("impl-start").id
      const view = await appPanel(
        [
          appRun("older-codex", task, "codex", "older"),
          {
            ...appRun("claude-planner", task, "claude-code", "planning"),
            purpose: { kind: "new-task", request: "Plan it" },
            status: "stopped",
          },
          appRun("another-codex", task, "codex", "another"),
        ],
        session,
      )
      await view.findByTestId("other-app-sessions")
      expect(view.queryByTestId("lead-terminal")).toBeNull()
      expect(text(view.container)).not.toContain("No App terminal linked")
      expect(text(view.getByTestId("other-app-sessions"))).toContain("Planning · Stopped")
      expect(text(view.container)).not.toContain("outside the App")
    },
  )

  test("an ended lead keeps its terminal access without claiming it is running", async () => {
    const task = demoTask("impl-start").id
    const view = await appPanel(
      [{ ...appRun("ended", task, "codex", "lead"), status: "stopped" }],
      "lead",
      true,
    )
    const lead = await view.findByTestId("lead-terminal")
    expect(text(view.getByTestId("agent-now"))).toContain("Stopped")
    expect(text(view.getByTestId("agent-details"))).toContain("Stopped · your answers are kept")
    rtl.fireEvent.click(rtl.within(lead).getByRole("button", { name: "Open Codex terminal" }))
    expect(text(view.getByTestId("selected-run"))).toBe("ended")
  })

  test("an unknown lead agent does not claim a session with the same native id", async () => {
    const task = demoTask("impl-start").id
    const view = await appPanel([appRun("codex", task, "codex", "lead")], "lead", false, null)
    await view.findByTestId("other-app-sessions")
    expect(view.queryByTestId("lead-terminal")).toBeNull()
    expect(text(view.container)).not.toContain("No App terminal linked")
  })
})

describe("the helpers' roles", () => {
  test("a Plan review is the Plan's, the second opinion on the change is the review", () => {
    const task = demoTask("impl-start")
    const rows = backgroundAgents({
      ...task,
      helpers: [
        {
          id: "review-plan",
          kind: "review",
          label: "Codex review",
          state: "running",
          started: Date.now() - 60_000,
          line: null,
          at: null,
          findings: null,
          typical: null,
        },
        {
          id: "review-verify",
          kind: "review",
          label: "Codex review",
          state: "running",
          started: Date.now() - 60_000,
          line: null,
          at: null,
          findings: null,
          typical: null,
        },
      ],
    } as Task)
    expect(rows.map((row) => [row.id, row.role])).toEqual([
      ["review-plan", "plan-review"],
      ["review-verify", "review"],
    ])
  })
})

describe("the status chip's rows at the moments", () => {
  test("plan-q: research helpers remain available in the one closed details fold", () => {
    const view = panel(demoTask("plan-q"))
    expect(view.queryByTestId("early-research")).toBeNull()
    expect(text(view.getByTestId("helper-history"))).toContain(
      "Research · Reads the gateway and the message queue",
    )
    expect((view.getByTestId("agent-details") as HTMLDetailsElement).open).toBe(false)
  })

  test("plan-findings: still folding in, so the review is still running", () => {
    const view = panel(demoTask("plan-findings"))
    expect(text(view.getByTestId("helper-history"))).toContain("Plan · reviewed by a second reader")
    expect(view.getByTestId("agent-details").querySelector("summary")?.textContent).toContain(
      "1 helper active",
    )
  })

  test("plan-approve: the completed Plan review keeps its real findings in history without boilerplate", () => {
    const view = panel(demoTask("plan-approve"))
    expect(view.queryByTestId("outline-status")).toBeNull()
    expect(text(view.getByTestId("helper-history"))).toContain("18 findings, all taken")
  })

  test("impl-start: no Outline row is left once the build can start", () => {
    const view = panel(demoTask("impl-start"))
    expect(view.queryByTestId("outline-status")).toBeNull()
    expect(view.queryByTestId("plan-review-status")).toBeNull()
  })
})
