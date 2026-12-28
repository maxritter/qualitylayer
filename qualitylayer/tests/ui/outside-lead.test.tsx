import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { TaskDetail } from "../../src/ui/api.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { OutsideLead, continueOutsideLead, outsideAsks, planningLink, taskAgentEmpty } =
  await import("../../src/ui/run/OutsideLead.tsx")
const { pendingGate, detail } = await import("../helpers/uiFixtures.ts")
const { TaskAgentLaunch } = await import("../../src/ui/run/TaskAgentLaunch.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const now = Date.now()
function task(
  signals: Record<string, unknown> | null,
  phase: "building" | "planning" = "building",
) {
  return {
    id: "repo~2026-10-22-hello",
    helpers: [],
    slug: "hello",
    stage: phase === "building" ? "implement" : "plan",
    outside: {
      agent: "codex",
      session: "a1b2c3d4e5f60708",
      sessionId: "thread-1",
      since: now - 60_000,
      folder: "/Users/example/repos/assistant",
      phase,
      events: [
        { at: now - 30_000, what: "Implement started" },
        { at: now - 50_000, what: "Plan approved" },
      ],
    },
    live: {
      signals,
      progress: null,
      needs: [],
      refusal: null,
      question: null,
    },
  } as unknown as TaskDetail
}
const working = {
  agent: "codex",
  hook: { at: now - 2000, event: "PreToolUse", words: "bun test started" },
  tool: { at: now - 2000, words: "Running bun test" },
  transcript: null,
  cli: null,
  question: null,
  process: "alive",
  end: null,
  agents: [],
}

test("ready outside Plan and Verify show the actual decision context without an implementation prompt or takeover", () => {
  for (const [stage, target, name, verifyMode] of [
    ["plan", "01-plan.md", "Plan", null],
    ["verify", "final", "Verify", "yours"],
  ] as const) {
    const current = {
      ...task(working),
      stage,
      verifyMode,
      gate: pendingGate(target),
      question: null,
      items: [],
    }
    const view = rtl.render(<OutsideLead task={current} continueHere={<p>launch card</p>} />)
    expect(view.getByRole("heading").textContent).toBe("Codex outside the App")
    expect(view.getByRole("status").textContent).toContain(`Ready for your ${name}`)
    expect(view.getByRole("status").textContent).toContain("Approve it in")
    expect(view.queryByRole("button", { name: "Continue it here" })).toBeNull()
    expect(view.queryByText(/implement the approved task/)).toBeNull()
    view.unmount()
  }
})

test("a ready terminal task without native presence shows its decision without inventing a session or launch request", () => {
  const copy = mock()
  const view = rtl.render(
    <TaskAgentLaunch
      task={detail({
        stage: "verify",
        verifyMode: "yours",
        answers: "terminal",
        gate: pendingGate("final"),
        question: null,
        items: [],
        outside: undefined,
      })}
      config={null}
      installed={[]}
      onChange={mock()}
      onCopy={copy}
    />,
  )
  expect(view.getByRole("heading").textContent).toBe("Ready for your Verify")
  expect(view.getByText(/No outside session has reported/)).toBeTruthy()
  expect(view.queryByRole("button", { name: /Start here|Copy prompt|Continue it here/ })).toBeNull()
  expect(view.queryByRole("combobox")).toBeNull()
  expect(copy).not.toHaveBeenCalled()
})

test("an adopted outside Plan shows only recorded original provenance, without invented reads or events", () => {
  const current = {
    ...task(null, "planning"),
    stage: "plan" as const,
    gate: pendingGate("01-plan.md"),
    question: null,
    items: [],
    original: { file: "original-plan.md", sha256: "a".repeat(64), intact: true },
  }
  if (!current.outside) throw new Error("Missing fixture lead")
  current.outside = { ...current.outside, events: [] }
  const view = rtl.render(<OutsideLead task={current} continueHere={<p>Start here</p>} />)
  expect(view.getByRole("region", { name: "Existing plan context" }).textContent).toContain(
    "original-plan.md",
  )
  expect(view.getByText("Kept word for word.")).toBeTruthy()
  expect(view.queryByRole("list", { name: "Latest events" })).toBeNull()
  expect(view.getByRole("status").textContent).not.toMatch(/Working|Reading|Mapped/)
  expect(view.queryByRole("button", { name: "Continue it here" })).toBeNull()
})

test("the tab follows a build outside the App: where it runs, its status, its events and three ways on", () => {
  const open = mock(() => {})
  const history = mock(() => {})
  const view = rtl.render(
    <OutsideLead
      task={task(working)}
      terminal={{ live: false, open }}
      planning={{ label: "Claude Code · finished", open: history }}
      continueHere={<p>launch card</p>}
    />,
  )
  expect(view.getByRole("heading").textContent).toBe("Building in Codex outside the App")
  expect(view.getByRole("status").textContent).toContain("Working")
  expect(view.getByText("/Users/example/repos/assistant")).toBeTruthy()
  expect(view.getByText("Implement")).toBeTruthy()
  expect(
    [...view.getByRole("list", { name: "Latest events" }).querySelectorAll("b")].map(
      (b) => b.textContent,
    ),
  ).toEqual(["Implement started", "Plan approved"])
  // The App cannot interrupt or stop a session it does not run.
  expect(view.queryByRole("button", { name: /Interrupt|Stop/ })).toBeNull()
  expect(view.queryByRole("textbox")).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Open a plain terminal" }))
  rtl.fireEvent.click(view.getByRole("button", { name: /Planning conversation/ }))
  expect(open).toHaveBeenCalledTimes(1)
  expect(history).toHaveBeenCalledTimes(1)
  expect(view.getByRole("button", { name: /Planning conversation/ }).textContent).toContain(
    "Claude Code · finished",
  )
})

test("Continue it here and Open a plain terminal share one row, the planning conversation sits below", () => {
  for (const signals of [working, { ...working, process: "gone", stoppedAt: now - 5000 }]) {
    const view = rtl.render(
      <OutsideLead
        task={task(signals)}
        terminal={{ live: false, open: mock(() => {}) }}
        planning={{ label: "Claude Code · finished", open: mock(() => {}) }}
        continueHere={<p>launch card</p>}
      />,
    )
    const rows = view.container.querySelectorAll(".q-outside-lead-actions")
    expect(rows).toHaveLength(1)
    const row = rows[0] as HTMLElement
    expect(row.contains(view.getByRole("button", { name: "Continue it here" }))).toBe(true)
    expect(row.contains(view.getByRole("button", { name: "Open a plain terminal" }))).toBe(true)
    expect(row.contains(view.getByRole("button", { name: /Planning conversation/ }))).toBe(false)
    view.unmount()
  }
})

const approved = (
  route: Record<string, unknown> | null,
  signals: Record<string, unknown> = working,
) =>
  ({
    ...task(signals, "planning"),
    stage: "plan" as const,
    gate: { ...pendingGate("01-plan.md"), decision: "approved", settled: true },
    question: null,
    items: [],
    ...(route === null ? {} : { start: route }),
  }) as unknown as TaskDetail

test("after the Plan is approved the panel names the way the person chose to build", () => {
  // The clean start is first, as in the Approve menu; the plain approval lists the ways in that order.
  const cases = [
    [
      { where: "here", route: true, compact: true },
      "Approved · build here, from the Plan",
      "Building directly in Codex.",
    ],
    [
      { where: "here", route: true },
      "Approved · keeping this conversation",
      "The same conversation builds it next.",
    ],
    [
      null,
      "Approved · Codex shows the ways to build, outside the App",
      "Build here, from the Plan · Keep this conversation · Another session or agent",
    ],
  ] as const
  for (const [route, word, line] of cases) {
    const view = rtl.render(
      <OutsideLead
        task={approved(route)}
        terminal={{ live: false, open: mock(() => {}) }}
        continueHere={<p>launch card</p>}
      />,
    )
    expect(view.getByRole("heading").textContent).toBe("Codex outside the App")
    const status = view.getByRole("status")
    expect(status.textContent).toContain(word)
    expect(status.textContent).toContain(line)
    // Continue it here stays on the row beside the plain terminal, as it does at every other moment.
    expect(view.getByRole("button", { name: "Continue it here" })).toBeTruthy()
    view.unmount()
  }
})

test("an approved Plan whose record names no route, or an unrelated one, reads as the three ways", () => {
  for (const route of [{ where: "new" }, {}, undefined]) {
    const view = rtl.render(
      <OutsideLead task={approved((route as Record<string, unknown>) ?? null)} />,
    )
    expect(view.getByRole("status").textContent).toContain(
      "shows the ways to build, outside the App",
    )
    view.unmount()
  }
})

test("Continue it here waits for a running outside session to stop; once stopped it shows the launch card", () => {
  const running = rtl.render(<OutsideLead task={task(working)} continueHere={<p>launch card</p>} />)
  rtl.fireEvent.click(running.getByRole("button", { name: "Continue it here" }))
  expect(running.getByTestId("outside-wait").textContent).toContain("Waiting for Codex to stop")
  expect(running.queryByText("launch card")).toBeNull()
  running.unmount()
  const stopped = rtl.render(
    <OutsideLead
      task={task({ ...working, process: "gone", stoppedAt: now - 5000 })}
      continueHere={<p>launch card</p>}
    />,
  )
  expect(stopped.getByRole("heading").textContent).toBe("Codex stopped outside the App")
  const button = stopped.getByRole("button", { name: "Continue it here" })
  expect(button.className).toContain("primary")
  rtl.fireEvent.click(button)
  expect(stopped.getByText("launch card")).toBeTruthy()
})

test("the session menu's Continue it here reaches the tab's own button", () => {
  const view = rtl.render(<OutsideLead task={task(working)} continueHere={<p>launch card</p>} />)
  rtl.act(() => continueOutsideLead("repo~2026-10-22-hello"))
  expect(view.getByTestId("outside-wait")).toBeTruthy()
})

test("an outside session waiting in its terminal is amber, and a planner outside reads as planning", () => {
  const waiting = rtl.render(
    <OutsideLead task={task({ ...working, end: { at: now - 1000, kind: "turn-end" } })} />,
  )
  expect(waiting.getByTestId("outside-lead").dataset.state).toBe("waiting")
  expect(waiting.getByRole("status").textContent).toContain("Codex waits for you outside the App")
  waiting.unmount()
  // While a question waits in the terminal the one action reads like the question card's own.
  const asked = rtl.render(
    <OutsideLead
      task={task({ ...working, end: { at: now - 1000, kind: "turn-end" } })}
      continueHere={<p>launch card</p>}
    />,
  )
  expect(asked.getByRole("button", { name: "Answer here instead" })).toBeTruthy()
  expect(asked.queryByRole("button", { name: "Continue it here" })).toBeNull()
  asked.unmount()
  // A question shown on the page holds Answer here instead: this card is the session's status only.
  const onPage = rtl.render(
    <OutsideLead
      task={
        {
          ...task({ ...working, end: { at: now - 1000, kind: "turn-end" } }),
          question: { id: "q1", question: "Which seam?" },
        } as unknown as TaskDetail
      }
      continueHere={<p>launch card</p>}
    />,
  )
  expect(onPage.queryByRole("button", { name: "Answer here instead" })).toBeNull()
  expect(onPage.getByRole("status").textContent).toContain("or on the page")
  onPage.unmount()
  const planning = rtl.render(<OutsideLead task={task(working, "planning")} />)
  expect(planning.getByRole("heading").textContent).toBe("Planning in Codex outside the App")
})

test("an idle outside Chat offers neutral continuation while real questions and permissions stay actionable", () => {
  const chat = (signals: Record<string, unknown>): TaskDetail => ({
    ...task(signals),
    stage: "chat",
    type: "chat",
    action: null,
    question: null,
  })
  const turn = { ...working, end: { at: now - 1000, kind: "turn-end" } }
  const idle = chat(turn)
  expect(outsideAsks(idle)).toBe(false)
  const view = rtl.render(<OutsideLead task={idle} continueHere={<p>launch card</p>} />)
  const status = () =>
    rtl.within(view.getByRole("region", { name: "Status outside the App" })).getByRole("status")
  expect(status().textContent).toBe("No active turn")
  expect(view.queryByText("Answer in Codex")).toBeNull()
  expect(view.getByTestId("outside-lead").dataset.state).toBe("quiet")
  rtl.fireEvent.click(view.getByRole("button", { name: "Continue it here" }))
  expect(view.getByTestId("outside-wait").textContent).toContain("Waiting for Codex to stop")
  rtl.fireEvent.click(view.getByRole("button", { name: "Cancel" }))

  const question = chat({ ...turn, ask: { alive: true, waiting: true, at: now - 1000 } })
  expect(outsideAsks(question)).toBe(true)
  view.rerender(<OutsideLead task={question} continueHere={<p>launch card</p>} />)
  expect(view.getByRole("button", { name: "Answer here instead" })).toBeTruthy()
  expect(status().textContent).toContain("Answer it there")

  const permission = chat({ ...turn, end: { ...turn.end, kind: "permission" } })
  view.rerender(<OutsideLead task={permission} continueHere={<p>launch card</p>} />)
  expect(status().textContent).toContain("Allow or refuse it in Codex's own window")
  expect(view.queryByRole("button", { name: "Answer here instead" })).toBeNull()
})

test("the launch card stays the tab's view unless the lead runs outside the App", () => {
  const launch = <p>launch card</p>
  const inApp = { ...task(working), outside: undefined } as TaskDetail
  expect(taskAgentEmpty(inApp, launch)).toBe(launch)
  expect(typeof taskAgentEmpty(task(working), launch)).toBe("function")
  const open = mock((_id: string) => {})
  const planner = {
    id: "run-1",
    agent: "claude-code",
    status: "running",
    purpose: { kind: "new-task" },
  }
  expect(planningLink([planner], open)?.label).toBe("Claude Code · closing")
  expect(planningLink([{ ...planner, status: "stopped" }], open)?.label).toBe(
    "Claude Code · finished",
  )
  planningLink([planner], open)?.open()
  expect(open).toHaveBeenCalledWith("run-1")
  expect(
    planningLink([{ ...planner, purpose: { kind: "task", phase: undefined } }], open),
  ).toBeUndefined()
})

test("once the outside session stopped, Continue it here resumes its own conversation in one click", async () => {
  const { RunProvider } = await import("../../src/ui/run-context.tsx")
  const { createDemoRunAdapter } = await import("../../src/ui/demo/agent-window.ts")
  const adapter = createDemoRunAdapter()
  const start = mock(adapter.start)
  const view = rtl.render(
    <RunProvider
      adapter={{
        ...adapter,
        start,
        support: () => ({ supported: true, canStart: true, canConfigure: true }),
      }}
    >
      <OutsideLead
        task={task({ ...working, process: "gone", stoppedAt: now - 5000 })}
        continueHere={<p>launch card</p>}
      />
    </RunProvider>,
  )
  rtl.fireEvent.click(view.getByRole("button", { name: "Continue it here" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  expect(start.mock.calls[0]?.[0]).toMatchObject({
    agent: "codex",
    purpose: { kind: "task", task: "repo~2026-10-22-hello" },
    resumeNative: "thread-1",
    settings: { answers: "app" },
    cwd: "/Users/example/repos/assistant",
  })
  expect(view.queryByText("launch card")).toBeNull()
})

test("an outside build that waits at the final question reads as waiting for you, not working, while its transcript still grows", () => {
  const waiting = {
    ...working,
    hook: { at: now - 40_000, event: "PreToolUse", words: "qualitylayer wait" },
    tool: null,
    transcript: now - 3000,
    cli: { at: now - 5000, command: "wait" },
    question: now - 3000,
    ask: { at: now - 3000, waiting: true, alive: true },
  }
  const detail = task(waiting)
  detail.stage = "verify"
  detail.verifyMode = "yours"
  detail.openItems = 1
  detail.live = {
    ...(detail.live as NonNullable<TaskDetail["live"]>),
    question: {
      number: 1,
      text: "Approve the change?",
      ahead: null,
      gate: null,
      front: true,
      stopped: null,
      looking: false,
    },
  } as NonNullable<TaskDetail["live"]>
  const view = rtl.render(<OutsideLead task={detail} continueHere={<p>launch card</p>} />)
  expect(view.getByTestId("outside-lead").getAttribute("data-state")).toBe("waiting")
  expect(view.getByRole("status").textContent).toContain("Codex asks: Approve the change?")
  expect(view.getByRole("status").textContent).not.toContain("Working")
})
