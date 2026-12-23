import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { Need } from "../../src/core/need/need.ts"
import type { TaskSurfaceProps } from "../../src/ui/interaction/props.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { stepTask } from "../helpers/stepPageFixture.ts"
import { detail, pendingGate } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { StepTurn } = await import("../../src/ui/steps/StepTurn.tsx")
const { AgentTurn } = await import("../../src/ui/shell/AgentTurn.tsx")
const { StepsAgentTurn } = await import("../../src/ui/steps/StepsAgentTurn.tsx")
const { api } = await import("../../src/ui/api.ts")
const { StatusPanel } = await import("../../src/ui/shell/StatusPanel.tsx")
const { AgentChip } = await import("../../src/ui/shell/AgentChip.tsx")
const { shellStatus, backgroundAgents } = await import("../../src/core/interaction-shell/status.ts")
function renderActivity(task: import("../../src/ui/api.ts").TaskDetail, now = Date.now()) {
  const status = shellStatus(task, now)
  return rtl.render(
    <StatusPanel
      task={task}
      shell={{
        status,
        signals: status.signals,
        agents: backgroundAgents(task, now),
        steps: [],
        nextForYou: null,
      }}
      now={now}
      onCopy={mock()}
    />,
  )
}
const { turnLayoutFor, YourTurn } = await import("../../src/ui/turn/YourTurn.tsx")
const { TaskWorkspace } = await import("../../src/ui/interaction/TaskWorkspace.tsx")
const { publishTurn, resetTurnProjection, useTurnTask } = await import(
  "../../src/ui/turn/projection.ts"
)
afterEach(() => {
  rtl.cleanup()
  resetTurnProjection()
})
afterAll(() => unmountDom(rtl))
for (const picked of [false, true])
  test(`Verify reports changes as active only after pickup (${picked})`, () => {
    const task = detail({
      stage: "verify",
      action: null,
      session: {
        agent: "codex",
        phase: "verify",
        state: "busy",
        heartbeat: Date.now(),
        since: 1,
        checkout: "/repo",
      },
      changesRequested: {
        at: 1,
        notes: [
          {
            id: "change",
            label: "Your change",
            what: "Keep the saved work",
            state: picked ? "picked" : "sent",
          },
        ],
      },
    })
    const view = rtl.render(<StepsAgentTurn {...props({ task, view: "verify" })} />)
    expect(view.getByRole("heading").textContent).toBe("Your requested changes")
    expect(view.getByText("Keep the saved work").closest("li")?.dataset.state).toBe(
      picked ? "picked" : "sent",
    )
  })
for (const waiting of [true, false])
  test(`Verify's review activity ${waiting ? "waits for its human answers" : "keeps working independently of open answers"}`, () => {
    const task = detail({
      stage: "verify",
      verifyMode: "yours",
      action: null,
      openItems: 1,
      session: {
        agent: "codex",
        phase: "verify",
        state: waiting ? "waiting" : "busy",
        heartbeat: Date.now(),
        since: 1,
        checkout: "/repo",
      },
    })
    const view = renderActivity(task)
    expect(view.container.textContent).toContain(
      waiting ? "Waits for you" : "Preparing your review",
    )
    expect(view.container.textContent).toContain(waiting ? "it waits on them" : "1 open for you")
  })

for (const Surface of [AgentTurn, StepsAgentTurn])
  test(`${Surface.name} Verify leaves scoped check progress to the header panel`, () => {
    const task = detail({
      stage: "verify",
      action: null,
      session: {
        agent: "codex",
        phase: "verify",
        state: "busy",
        heartbeat: Date.now(),
        since: 1,
        checkout: "/repo",
      },
      checkProgress: [
        {
          check: "scoped",
          scope: "T12",
          started: Date.now(),
          command: "bun run test tests/current.test.ts",
          i: 1,
          of: 1,
          files: { done: 1, total: 2 },
          passed: 1,
          failed: 0,
          pid: 1,
          heartbeat: Date.now(),
          running: true,
        },
      ],
    })
    const view = rtl.render(<Surface {...props({ task, view: "verify" })} />)
    expect(view.queryByText("Recorded checks")).toBeNull()
    expect(view.queryByTestId("check-progress")).toBeNull()
    view.unmount()
    const panel = renderActivity(task)
    expect(panel.getByTestId("check-progress").textContent).toContain("1 of 2 test files")
    expect(panel.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("1")
  })
// A task's Verify draws its checks in the Project checks lane (verify-lanes.test.tsx), so its
// turn has no block of recorded checks: not the running progress, not the reused commands.
for (const Surface of [AgentTurn, StepsAgentTurn])
  test(`${Surface.name} draws no Recorded checks block on the Verify step of a task`, () => {
    const task = detail({
      stage: "verify",
      action: null,
      session: {
        agent: "codex",
        phase: "verify",
        state: "busy",
        heartbeat: Date.now(),
        since: 1,
        checkout: "/repo",
      },
      checkProgress: [
        {
          check: "scoped",
          scope: "all",
          started: Date.now(),
          command: "bun run test",
          i: 1,
          of: 1,
          files: { done: 238, total: 372 },
          passed: 2140,
          failed: 2,
          pid: 1,
          heartbeat: Date.now(),
          running: true,
        },
      ],
      reusedChecks: ["cd docs/site && npx vitest run api/_lib/notify.test.ts"],
    })
    const view = rtl.render(<Surface {...props({ task, view: "verify" })} />)
    expect(view.queryByTestId("interaction-agent-turn")).toBeNull()
    expect(view.queryByText("Recorded checks")).toBeNull()
    expect(view.queryByTestId("check-progress")).toBeNull()
    expect(view.container.textContent).not.toContain("reused: nothing changed")
  })
// After the approval the pull request's cards are the Verify page's first: the last re-check's
// reused commands do not stand above them.
for (const Surface of [AgentTurn, StepsAgentTurn])
  test(`${Surface.name} draws no Recorded checks block above a shipped task's pull request`, () => {
    const task = detail({
      stage: "shipped",
      action: null,
      reusedChecks: ["grep -qF 'wait' src/cli.ts"],
      pullRequest: {
        url: "https://github.com/acme/web/pull/1",
        number: 1,
        state: "open",
        head: "abc",
        base: "main",
        branch: "ql/x",
        checks: [],
        threads: [],
        changesRequested: false,
        reviewers: [],
        stats: null,
        readAt: 1,
        followed: true,
        waiting: {
          threads: 0,
          threadIds: [],
          failing: 0,
          changes: false,
          fixReady: false,
          left: false,
          since: null,
        },
      },
    })
    const view = rtl.render(<Surface {...props({ task, view: "verify" })} />)
    expect(view.queryByText("Recorded checks")).toBeNull()
  })
/** The banner says this first, so the page's own line says that the agent stopped. */
const OPEN_NEED = {
  for: "T1",
  what: "A Stripe test key",
  kind: "secret",
  steps: [],
  state: "open",
  opened: 1,
} as unknown as Need

test("a stopped agent shows its card while the banner says something else, on the Verify step of a task", () => {
  const task = detail({
    stage: "verify",
    action: null,
    openItems: 0,
    items: [],
    session: {
      agent: "codex",
      phase: "verify",
      state: "busy",
      heartbeat: 1,
      since: 1,
      checkout: "/repo",
    },
    live: {
      signals: {
        agent: "codex",
        hook: null,
        tool: null,
        transcript: null,
        cli: null,
        question: null,
        process: "gone",
        end: null,
        agents: [],
      },
      needs: [OPEN_NEED],
      question: null,
      refusal: null,
      progress: null,
    },
    reusedChecks: ["bun run typecheck"],
  })
  const view = rtl.render(<AgentTurn {...props({ task, view: "verify" })} />)
  expect(view.getByRole("heading").textContent).toContain("stopped")
  expect(view.container.textContent).not.toContain("reused: nothing changed")
})

test("a stopped line carries a quiet Continue only while the Agent sidebar is closed", () => {
  const task = detail({
    stage: "verify",
    action: null,
    openItems: 0,
    items: [],
    session: {
      agent: "codex",
      phase: "verify",
      state: "busy",
      heartbeat: 1,
      since: 1,
      checkout: "/repo",
    },
    live: {
      signals: {
        agent: "codex",
        hook: null,
        tool: null,
        transcript: null,
        cli: null,
        question: null,
        process: "gone",
        end: null,
        agents: [],
      },
      needs: [OPEN_NEED],
      question: null,
      refusal: null,
      progress: null,
    },
  })
  const open = rtl.render(<AgentTurn {...props({ task, view: "verify" })} />)
  expect(open.queryByTestId("agent-continue")).toBeNull()
  rtl.cleanup()
  let opened = 0
  const closed = rtl.render(
    <AgentTurn
      {...props({ task, view: "verify" })}
      onOpenAgent={() => {
        opened += 1
      }}
    />,
  )
  const link = closed.getByTestId("agent-continue")
  expect(link.textContent).toBe("Continue")
  rtl.fireEvent.click(link)
  expect(opened).toBe(1)
})
for (const Surface of [AgentTurn, StepsAgentTurn])
  for (const kind of ["empty", "allocated", "running", "fallback", "independent-off"] as const)
    test(`${Surface.name} Verify headline follows reported work for ${kind}`, () => {
      const task = detail({
        stage: "verify",
        action: null,
        session: {
          agent: "codex",
          phase: "verify",
          state: "busy",
          heartbeat: Date.now(),
          since: 1,
          checkout: "/repo",
        },
        helpers:
          kind === "allocated" || kind === "running"
            ? [
                {
                  id: "judge",
                  kind: "helper",
                  role: "judge",
                  state: kind === "running" ? "running" : "queued",
                  line: kind === "running" ? "Checking scenario 1" : null,
                  at: kind === "running" ? Date.now() : null,
                  started: kind === "running" ? Date.now() : null,
                },
              ]
            : [],
        verification:
          kind === "fallback" || kind === "independent-off"
            ? [
                {
                  n: 1,
                  result: "pass",
                  judge: kind === "fallback" ? "local fallback" : null,
                  verdicts: [],
                },
              ]
            : [],
      })
      const body = rtl.render(<Surface {...props({ task, view: "verify" })} />)
      expect(body.queryByTestId("interaction-agent-turn")).toBeNull()
      body.unmount()
      const view = renderActivity(task)
      expect(view.container.textContent).toContain(
        kind === "running" ? "Checking scenario 1" : "Checking the change",
      )
      expect(view.container.textContent).not.toContain("did not write")
      if (kind === "allocated")
        expect(view.getByText("allocated").closest("details")?.open).toBe(false)
    })
test("Verify retains human-only evidence and the final review shows no Not verified part", () => {
  const need: Need = {
    for: "T2",
    what: "An isolated dummy account is unavailable",
    why: "Only its owner can provide it",
    kind: "account",
    check: null,
    steps: [],
    place: null,
    ignored: false,
    state: "open",
    opened: 1,
    waiting: null,
    set: null,
    reopened: null,
    resolved: null,
    told: false,
  }
  const task = detail({ stage: "verify", action: null, live: { needs: [need] } as never })
  const view = rtl.render(<StepTurn {...props({ task, view: "verify" })} />)
  expect(view.getByTestId("deferred-needs").textContent).toContain(need.what)
  expect(view.getByTestId("deferred-needs").textContent).toContain("unverified")
  expect(
    view.queryByRole("button", { name: /Accept these limits|One more round|Review it as it is/ }),
  ).toBeNull()
  view.unmount()
  const review = rtl.render(
    <StepTurn
      {...props({
        task: detail({
          ...task,
          stage: "verify",
          verifyMode: "yours",
          action: null,
          gate: pendingGate("final"),
        }),
        view: "verify",
        step: {
          tone: "you",
          title: "Verify",
          text: "",
          primary: { kind: "approve", label: "Approve" },
          secondary: null,
          command: null,
          progress: null,
        },
      })}
    />,
  )
  expect(review.queryByRole("region", { name: "Not verified" })).toBeNull()
  expect(review.queryByRole("button", { name: "Approve with it open…" })).toBeNull()
  expect(
    review.queryByRole("button", { name: /One more round|Review it as it is|Stop here/ }),
  ).toBeNull()
})
test("nine completed slices and all parallel running slices stay visible without an aggregate", () => {
  const task = stepTask("implement")
  const original = task.timeline
  if (original === null || original === undefined) throw new Error("fixture has no timeline")
  const source = original.slices[0]
  if (source === undefined) throw new Error("fixture has no slice")
  task.timeline = {
    ...original,
    slices: Array.from({ length: 11 }, (_, i) => ({
      ...source,
      n: i + 1,
      title: `Real slice ${i + 1}`,
      tasks: source.tasks.map((t) => ({ ...t, checked: i < 9 })),
    })),
  }
  const view = rtl.render(<StepsAgentTurn {...props({ task })} />)
  expect(view.getByText(/Slice 1 · Real slice 1/)).toBeTruthy()
  expect(view.getByText(/Slice 10 · Real slice 10/)).toBeTruthy()
  expect(view.getByText(/Slice 11 · Real slice 11/)).toBeTruthy()
  expect(view.queryByRole("button", { name: /9 steps done/ })).toBeNull()
  expect(view.getByText(/Slice 1 · Real slice 1/)).toBeTruthy()
})
function props(patch: Partial<TaskSurfaceProps> = {}): TaskSurfaceProps {
  return {
    task: detail({ stage: "implement", action: "implement" }),
    view: "implement",
    api,
    live: { busy: false } as never,
    version: 1,
    theme: "light",
    step: {} as never,
    tabs: [],
    onCopy: mock(() => {}),
    onOpen: mock(() => {}),
    onOpenDoc: mock(() => {}),
    reload: mock(() => {}),
    onSidebar: mock(() => {}),
    onFullScreen: mock(() => {}),
    ...patch,
  }
}
for (const Surface of [AgentTurn, StepsAgentTurn])
  test(`${Surface.name} leaves the unstarted presentation to the step even with an unchecked slice pointer`, () => {
    const task = stepTask("implement")
    task.action = "implement"
    // The progress projection chooses the first unchecked task even before a session starts.
    task.live = { ...task.live, progress: { slice: { n: 1, at: 1 } } } as never
    task.openItems = 1
    const view = rtl.render(<Surface {...props({ task })} />)
    expect(view.queryByRole("heading")).toBeNull()
    expect(view.queryByTestId("interaction-agent-turn")).toBeNull()
    expect(view.container.textContent).not.toContain("is building")
    expect(view.container.textContent).not.toContain("keeps working")
    expect(view.queryByRole("button")).toBeNull()
  })

test("reported build work keeps the named slice after the start handoff", () => {
  const task = stepTask("implement")
  task.action = null
  task.live = {
    ...task.live,
    progress: { slice: { n: 3, at: 3 }, words: { place: "building slice 3" } },
    signals: {
      agent: "codex",
      process: "alive",
      tool: null,
      transcript: null,
      hook: null,
      cli: { at: Date.now(), command: "progress build --for T3 writing the test" },
      question: null,
      end: null,
      agents: [],
    },
  } as never
  const body = rtl.render(<AgentTurn {...props({ task })} />)
  expect(body.container.textContent).toBe("")
  body.unmount()
  expect(renderActivity(task).container.textContent).toContain("Building slice 3")
})

for (const waiting of [true, false])
  test(`the work card defers legacy ${waiting ? "waiting" : "busy"} work until human Review`, () => {
    const task = detail({
      stage: "implement",
      action: null,
      openItems: 1,
      session: {
        agent: "codex",
        phase: "implement",
        state: waiting ? "waiting" : "busy",
        heartbeat: Date.now(),
        since: 1,
        checkout: "/repo",
      },
    })
    const body = rtl.render(<AgentTurn {...props({ task })} />)
    expect(body.container.textContent).toBe("")
    body.unmount()
    const view = renderActivity(task)
    expect(view.getByTestId("agent-now").textContent).toContain("Building")
    expect(view.getByTestId("agent-now").textContent).not.toMatch(/waits for you|waits on them/i)
  })

for (const Surface of [AgentTurn, StepsAgentTurn])
  test(`${Surface.name} keeps quiet work separate from current work`, () => {
    const task = detail({
      stage: "implement",
      action: null,
      session: {
        agent: "codex",
        phase: "implement",
        state: "busy",
        heartbeat: Date.now() - 3 * 60_000,
        since: 1,
        checkout: "/repo",
      },
    })
    const view = rtl.render(<Surface {...props({ task })} />)
    expect(view.container.textContent).not.toContain("is building")
    expect(view.container.textContent).not.toContain("keeps working")
    view.unmount()
    expect(renderActivity(task).container.textContent).toContain("Quiet for")
  })

for (const stage of ["shipped", "abandoned"] as const)
  test(`the historical work card shows ${stage} without a current work claim`, () => {
    const task = detail({ stage })
    const view = rtl.render(<AgentTurn {...props({ task })} />)
    expect(view.container.textContent).toBe("")
    view.unmount()
    expect(renderActivity(task).container.textContent).toContain(
      stage === "shipped" ? "Shipped" : "Closed",
    )
  })

test("the agent panel shows current file progress, failures and elapsed time; the page lists no reused commands", () => {
  const task = detail({
    stage: "implement",
    action: null,
    checkProgress: [
      {
        check: "live",
        scope: "all",
        started: Date.now() - 11 * 60_000,
        command: "bun run test",
        i: 1,
        of: 3,
        files: { done: 238, total: 372 },
        passed: 2140,
        failed: 1,
        pid: 1,
        heartbeat: Date.now(),
        running: true,
      },
    ],
    reusedChecks: ["bun run typecheck"],
  })
  const page = rtl.render(<AgentTurn {...props({ task })} />)
  expect(page.container.textContent).toBe("")
  page.unmount()
  const view = renderActivity(task)
  expect(view.getByText(/238 of 372 test files/)).toBeTruthy()
  expect(view.getByText("1 failed")).toBeTruthy()
  expect(view.getByText(/11 min/)).toBeTruthy()
  expect(view.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("238")
  expect(view.container.textContent).not.toContain("reused: nothing changed")
})
test("unplanned files never add an Add/Skip pause", () => {
  const p = props({ task: detail({ stage: "implement", action: null }), view: "checkpoint" })
  const view = rtl.render(<StepTurn {...p} />)
  expect(view.queryByRole("button", { name: "Add" })).toBeNull()
  expect(view.queryByRole("button", { name: "Skip it" })).toBeNull()
})

for (const step of ["verify"] as const)
  test(`${step} in your review keeps the need note and key refusal when the first turn snapshot arrives`, async () => {
    const need: Need = {
      for: "T1",
      what: "A Stripe test key",
      why: "The agent has no Stripe account",
      kind: "secret",
      check: "STRIPE_TEST_SECRET_KEY",
      steps: [],
      place: ".env.local",
      ignored: false,
      state: "open",
      opened: 1,
      waiting: null,
      set: null,
      reopened: null,
      resolved: null,
      told: false,
    }
    const setNeed = mock(async () => true)
    const p = props({
      task: detail({
        stage: step,
        verifyMode: "yours",
        action: null,
        live: { needs: [need] } as never,
      }),
      view: "verify",
      live: { busy: false, setNeed } as never,
      step: { primary: null, secondary: null } as never,
    })
    function Turn() {
      const task = useTurnTask(p.task)
      return turnLayoutFor(p.view, p.api) ? <StepTurn {...p} task={task} /> : null
    }
    const view = rtl.render(<Turn />)
    const note = view.getByTestId("need-note") as HTMLInputElement
    const key = "here: 8f3Kq9ZpL2mXv7RtY4wB1nC6hJ0sD5aE"
    rtl.fireEvent.change(note, { target: { value: key } })
    await rtl.act(async () => {
      publishTurn(p.task.id, {
        batch: null,
        questions: [],
        answered: [],
        links: [],
        items: [],
        agreements: [],
        receipts: [],
      })
    })
    expect(view.getByTestId("need-note")).toBe(note)
    expect(note.value).toBe(key)
    expect(view.getByTestId("need-key").textContent).toContain("That looks like a key")
    expect((view.getByTestId("need-done") as HTMLButtonElement).disabled).toBe(true)
    rtl.fireEvent.submit(note.closest("form") as HTMLFormElement)
    expect(setNeed).not.toHaveBeenCalled()
    rtl.fireEvent.change(note, { target: { value: "Set in .env.local" } })
    rtl.fireEvent.click(view.getByTestId("need-done"))
    await rtl.waitFor(() => expect(setNeed).toHaveBeenCalledWith("T1", "Set in .env.local"))
  })

for (const Surface of [StepTurn, AgentTurn])
  test(`a stopped ${Surface.name} names its agent once`, () => {
    const task = detail({
      stage: "implement",
      action: null,
      openItems: 0,
      items: [],
      session: {
        agent: "codex",
        phase: "implement",
        state: "busy",
        heartbeat: 1,
        since: 1,
        checkout: "/repo",
      },
      live: {
        signals: {
          agent: "codex",
          hook: null,
          tool: null,
          transcript: null,
          cli: null,
          question: null,
          process: "gone",
          end: null,
          agents: [],
        },
        needs: [OPEN_NEED],
        question: null,
        refusal: null,
        progress: null,
      },
    })
    const view = rtl.render(<Surface {...props({ task })} />)
    expect(view.getByRole("heading").textContent).toBe("Codex stopped")
  })

function stoppedTask(agent: string, sessionId: string | null) {
  return detail({
    stage: "implement",
    action: null,
    openItems: 0,
    session: {
      agent,
      phase: "implement",
      state: "busy",
      heartbeat: 1,
      since: 1,
      checkout: "/repo",
    },
    slices: [
      {
        n: 3,
        title: "Build",
        validation: "",
        tasks: [1, 2, 3, 4].map((n) => ({ id: `T${n}`, title: "Work", checked: n <= 2 })),
      },
    ],
    live: {
      signals: {
        agent,
        sessionId,
        hook: null,
        tool: null,
        transcript: null,
        cli: null,
        question: null,
        process: "gone",
        end: null,
        agents: [],
      },
      needs: [OPEN_NEED],
      question: null,
      refusal: null,
      progress: { slice: { n: 3, at: 1 } } as never,
    },
  })
}

test("nine finished helpers remain in one closed history fold with plain helper labels", () => {
  const task = detail({
    stage: "plan",
    helpers: Array.from({ length: 9 }, (_, n) => ({
      id: `helper-${n}`,
      kind: "helper",
      line: "Find task actions",
      state: "done",
      at: 2000,
      started: 1000,
    })),
  })
  const view = renderActivity(task, 3000)
  expect((view.getByTestId("agent-details") as HTMLDetailsElement).open).toBe(false)
  const rows = view.getByTestId("helper-history").querySelectorAll(".ir-agent-row")
  expect(rows).toHaveLength(9)
  expect(
    [...rows].every((row) => row.querySelector("small")?.textContent?.startsWith("done")),
  ).toBe(true)
  expect(view.container.textContent).not.toContain("other ·")
})

test("allocated and completed helper receipts stay in details without inflating the active count", () => {
  const task = detail({
    stage: "implement",
    helpers: [
      {
        id: "reserve",
        kind: "helper",
        role: "slice",
        line: null,
        state: "queued",
        at: null,
        started: null,
        budget: { name: "The building helper for slice 9", began: 1, ms: 60000 },
      },
      {
        id: "reported",
        kind: "helper",
        role: "slice",
        line: "Building T1",
        state: "running",
        at: 2000,
        started: 1000,
      },
      {
        id: "pending",
        kind: "helper",
        role: "slice",
        line: "Result recorded",
        state: "done",
        at: 2000,
        started: 1000,
      },
      { id: "old", kind: "helper", line: "done", state: "done", at: 999999999, started: null },
      { id: "timed", kind: "helper", line: "done", state: "done", at: 3000, started: 1000 },
    ],
  })
  const view = renderActivity(task, 3000)
  expect((view.getByTestId("agent-details") as HTMLDetailsElement).open).toBe(false)
  expect(view.getByText("allocated")).toBeTruthy()
  expect(
    view.getByText("Building · Result recorded").closest(".ir-agent-row")?.textContent,
  ).toContain("done")
  expect(view.queryByText("awaiting commit")).toBeNull()
  expect(view.getByTestId("agent-details").querySelector("summary")?.textContent).toContain(
    "1 helper active",
  )
  expect(view.getByTestId("helper-history").querySelectorAll(".ir-agent-row")).toHaveLength(5)
  // The running helper's line is also the panel's detail (.sc-detail), so name the row's own title.
  expect(
    view.getByText("Building · Building T1").closest(".ir-agent-row")?.textContent,
  ).not.toContain("slice 9")
  expect(view.container.textContent).not.toContain("own helper")
})
test("the agent panel titles the step's work instead of its last shell command", () => {
  const task = detail({
    stage: "plan",
    live: {
      signals: {
        agent: "codex",
        process: "alive",
        tool: { at: Date.now(), words: "cd /repo && bun run test" },
        transcript: Date.now(),
        hook: null,
        cli: null,
        question: null,
        end: null,
        agents: [],
      },
      needs: [],
    } as never,
  })
  const view = rtl.render(<AgentChip task={task} api={{ ...api }} onCopy={mock()} />)
  const chip = view.getByTestId("interaction-agent-chip")
  expect(chip.textContent).toBe("Codex")
  expect(chip.textContent).not.toContain("bun run test")
  rtl.fireEvent.click(chip)
  expect(view.getByTestId("status-panel-body").textContent).toContain("cd /repo && bun run test")
})

for (const Surface of [AgentTurn, StepTurn])
  test(`the stopped ${Surface.name} is one status line: its slice and kept tasks, no button and no command`, () => {
    const task = stoppedTask("claude-code", "claude-session")
    const p = props({ task })
    const view = rtl.render(<Surface {...p} />)
    expect(view.getByRole("heading").textContent).toBe("Claude Code stopped in step 3")
    expect(view.getByText("2 of 4 tasks done · work kept")).toBeTruthy()
    // The Agent sidebar owns Continue and the terminal prompt.
    expect(view.queryByRole("button")).toBeNull()
    expect(view.container.querySelector("code")).toBeNull()
  })

for (const Surface of [AgentTurn, StepTurn])
  test(`the stopped ${Surface.name} omits counts from an incomplete replacement`, () => {
    const task = {
      ...stoppedTask("claude-code", "claude-session"),
      pages: stepTask("implement").pages.map((page) =>
        page.step === "implement"
          ? { ...page, problems: [{ line: 3, message: "Marker is not closed" }] }
          : page,
      ),
    }
    const view = rtl.render(<Surface {...props({ task })} />)
    expect(view.getByRole("heading").textContent).toBe("Claude Code stopped in step 3")
    expect(view.getByText("work kept")).toBeTruthy()
    expect(view.queryByText("2 of 4 tasks done · work kept")).toBeNull()
    view.rerender(<Surface {...props({ task: stoppedTask("claude-code", "claude-session") })} />)
    expect(view.getByText("2 of 4 tasks done · work kept")).toBeTruthy()
  })

for (const agent of ["codex", "other-agent", "claude-code"] as const)
  test(`the stopped line for ${agent} names the agent and keeps the work`, () => {
    const view = rtl.render(
      <AgentTurn
        {...props({ task: stoppedTask(agent, agent === "claude-code" ? null : "thread") })}
      />,
    )
    expect(view.getByRole("heading").textContent).toContain("stopped")
    expect(view.queryByRole("button")).toBeNull()
  })

test("Verify's review turn counts only decisions; the judges' notes fold to one line each with their mark", () => {
  const task = detail({ stage: "verify", verifyMode: "yours", action: "review" })
  const base = {
    step: "verify",
    kind: "found",
    family: "fix",
    blocking: false,
    state: "open",
  } as const
  task.items = [
    {
      ...base,
      id: "verify:open:a",
      kindLabel: "Decide · still open after checking",
      what: "Scenario 1 fails: Setup asks the level and Settings shows it",
      why: "It was changed in step 41 after the judges looked; no judge has checked it again.",
      tag: "changed in step 41 · not re-checked",
      details: "**Round 3:** Step 3 fails. Settings shows Engineering.",
      answers: {
        options: ["fix", "accept"],
        labels: { fix: "Re-check it", accept: "Accept the fix" },
      },
    },
    ...["one", "two"].map((n) => ({
      ...base,
      id: `verify:found:${n}`,
      kindLabel: "Found while checking",
      what: `Note ${n} in plain words`,
      details: `The judge's words for ${n} in \`src/core/next.ts\``,
      tag: n === "one" ? "changed in step 40" : "follow-up",
      uncounted: true as const,
      answers: { options: ["fix", "accept"] as ("fix" | "accept")[] },
    })),
  ]
  const view = rtl.render(
    <StepTurn
      {...props({ task, view: "verify", step: { primary: null, secondary: null } as never })}
    />,
  )
  const decision = view.container.querySelector('.ir-step-item[data-item-id="verify:open:a"]')
  expect(decision?.querySelector(".ir-step-tag")?.textContent).toBe(
    "changed in step 41 · not re-checked",
  )
  expect(decision?.querySelector("details summary")?.textContent).toBe(
    "Details · the judge's words",
  )
  expect(view.getByRole("button", { name: "Re-check it" })).toBeTruthy()
  expect(view.getByRole("button", { name: "Accept the fix" })).toBeTruthy()
  expect(view.container.querySelectorAll(".ir-step-item")).toHaveLength(1)
  const fold = view.getByTestId("found-while-checking")
  expect(fold.querySelector(":scope > summary")?.textContent).toBe(
    "Found while checking2 notes · none needs an answer",
  )
  expect(fold.querySelectorAll("li")).toHaveLength(2)
  expect(fold.textContent).toContain("Note one in plain words")
  expect(fold.textContent).toContain("follow-up")
  expect(fold.querySelectorAll("button")).toHaveLength(0)
})

test("the cards' padding group stays whole and the stopped line stands on the page measure", async () => {
  const css = await Bun.file(`${import.meta.dir}/../../src/ui/steps/steps.css`).text()
  // The Your turn and pull request card headers and the step items share one padding rule.
  expect(css).toMatch(
    /\.ir-step-turn > header,\s*\.ir-steps-agent > header,\s*\.ir-step-item \{\s*padding: 18px;/,
  )
  expect(css).toMatch(
    /\.ir-stage-progress > \.ir-agent-turn\.ir-agent-line[^{]*\{[^}]*width: min\(var\(--sp-measure, 728px\), 100%\)/,
  )
  const card = await Bun.file(`${import.meta.dir}/../../src/ui/question-card.css`).text()
  // One measure for the question card, the Your call card and the document column (1100 px).
  expect(card).toMatch(/--sp-measure: 1100px/)
  // The question cards (layout A) never clamp their height: the page scrolls and the card shows all of it.
  const focus = await Bun.file(`${import.meta.dir}/../../src/ui/turn/question-focus.css`).text()
  const batch = await Bun.file(`${import.meta.dir}/../../src/ui/turn/question-batch.css`).text()
  expect(`${card}${focus}${batch}`).not.toMatch(/max-height: max\(420px/)
  // The question card has its own, wider measure (10 November 2026: no empty band beside it).
  expect(card).toMatch(/--qx-measure: 1200px/)
  expect(focus).toMatch(
    /\.fq-page > \.qbc[^{]*\{[^}]*width: min\(var\(--qx-measure, 1200px\), 100%\)/,
  )
})

for (const stage of ["implement", "verify"] as const)
  test(`a recorded question is answerable on the current ${stage} page`, async () => {
    const question = {
      id: "test-account",
      number: 1,
      question: "Which test account should this use?",
      choices: [{ label: "Sandbox" }, { label: "Local fixture" }],
      recommended: 0,
      asked: Date.now(),
    }
    const task = detail({ stage, action: null, question, items: [], openItems: 1 })
    const answer = mock(async () => ({ answered: true }))
    const surface = props({
      task,
      view: stage === "implement" ? "checkpoint" : "verify",
      api: { ...api, currentTurnLayout: true, answerQuestion: answer },
    })
    const view = rtl.render(
      <TaskWorkspace now={<YourTurn {...surface} />}>
        <p>The step document stays readable.</p>
      </TaskWorkspace>,
    )
    expect(view.getByText(question.question)).toBeTruthy()
    expect(view.getByTestId("interaction-now").hidden).toBe(false)
    expect(view.getByText("The step document stays readable.")).toBeTruthy()
    rtl.fireEvent.click(view.getByRole("button", { name: /Sandbox/ }))
    await rtl.waitFor(() => expect(answer).toHaveBeenCalled())
    expect(task.gate).toBeNull()
  })
