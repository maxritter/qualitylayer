import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { TaskSurfaceProps } from "../../src/ui/interaction/props.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { chooseFromMore } from "../helpers/taskMore.ts"
import { detail, pendingGate, summary } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { Sidebar } = await import("../../src/ui/Sidebar.tsx")
const { TaskTopBar } = await import("../../src/ui/shell/TaskTopBar.tsx")
const { AgentChip } = await import("../../src/ui/shell/AgentChip.tsx")
const { TaskWorkspace } = await import("../../src/ui/interaction/TaskWorkspace.tsx")
const { GateTrack } = await import("../../src/ui/turn/GateTrack.tsx")
const { api } = await import("../../src/ui/api.ts")
const { setDocumentFullSize, useDocumentFullSize } = await import("../../src/ui/docs/mode.ts")
afterEach(() => {
  rtl.cleanup()
  localStorage.clear()
})
/** Most of this suite reads the status groups (Your turn, Open now, Archived). */
const byStatus = () => localStorage.setItem("qualitylayer-group-by", "status")
afterAll(() => unmountDom(rtl))
test("the live sidebar names the current tool while the header keeps its step summary and activity details", async () => {
  const command = "Running bun test tests/ui/approval-reader.test.tsx > /tmp/check.log 2>&1"
  const task = detail({
    stage: "plan",
    action: null,
    openItems: 0,
    live: {
      signals: {
        agent: "codex",
        process: "alive",
        transcript: Date.now(),
        hook: { at: Date.now(), event: "UserPromptSubmit", words: "working" },
        end: null,
        tool: { at: Date.now(), words: command },
        cli: null,
        question: null,
        agents: [],
      },
      progress: null,
      needs: [],
      refusal: null,
      question: null,
    },
  })
  const view = rtl.render(
    <>
      <Sidebar
        interaction
        tasks={[task]}
        projects={[]}
        filter={{ project: "", agent: "", need: "" }}
        onFilter={() => {}}
        route={{ view: "task", id: task.id, doc: null }}
        go={() => {}}
        theme="light"
        onToggleTheme={() => {}}
        onOpenSearch={() => {}}
        identity={null}
        onHide={() => {}}
      />
      <AgentChip task={task} api={{ ...api }} onCopy={() => {}} />
    </>,
  )
  expect(view.getByTestId("task-item-sub").textContent).toBe("writing the Plan")
  const chip = view.getByTestId("interaction-agent-chip")
  expect(chip.getAttribute("aria-label")).toBe("Agent status · Codex · writing the Plan")
  expect(chip.textContent).not.toContain(command)
  rtl.fireEvent.click(chip)
  const panel = await view.findByTestId("interaction-status-panel")
  expect(rtl.within(panel).getByText(command)).toBeTruthy()
})
test.each(["you", "shipped"] as const)(
  "one list header and Open now preserve the task under %s",
  (need) => {
    byStatus()
    const task = summary({
      id: "p~running",
      title: "Live build",
      stage: "implement",
      live: {
        signals: {
          agent: "codex",
          process: "alive",
          transcript: Date.now(),
          hook: null,
          end: null,
          tool: null,
          cli: null,
          question: null,
          agents: [],
        },
        progress: null,
        needs: [],
        refusal: null,
        question: null,
      },
    })
    const view = rtl.render(
      <Sidebar
        interaction
        tasks={[task]}
        projects={[]}
        filter={{ project: "", agent: "", need }}
        onFilter={() => {}}
        route={{ view: "task", id: task.id, doc: null }}
        go={() => {}}
        theme="light"
        onToggleTheme={() => {}}
        onOpenSearch={() => {}}
        identity={null}
        onHide={() => {}}
      />,
    )
    const header = view.getByTestId("task-list-header")
    expect(rtl.within(header).queryByRole("button", { name: "Project" })).toBeNull()
    expect(header.textContent).toContain("Tasks")
    expect(rtl.within(header).queryByRole("button", { name: "Find a task" })).toBeNull()
    expect(rtl.within(header).getByRole("button", { name: "View options" })).toBeTruthy()
    expect(rtl.within(header).queryByRole("button", { name: "Show only…" })).toBeNull()
    expect(view.getByTestId("group-current").textContent).toContain("Open now")
    expect(view.getByTestId("group-current").textContent).toContain("Live build")
  },
)
test("Home keeps its tooltip, local places omit Team, and filters can be cleared", () => {
  const filter = mock(() => {})
  const view = rtl.render(
    <Sidebar
      interaction
      tasks={[]}
      projects={[]}
      filter={{ project: "", agent: "", need: "shipped" }}
      onFilter={filter}
      route={{ view: "home" }}
      go={() => {}}
      theme="light"
      onToggleTheme={() => {}}
      onOpenSearch={() => {}}
      identity={null}
      onHide={() => {}}
    />,
  )
  expect(view.queryByText("Your tasks on this computer")).toBeNull()
  expect(view.getByRole("button", { name: "Home" }).getAttribute("title")).toBe(
    "Home · Questions, approvals and running tasks",
  )
  expect(view.getByRole("button", { name: "Board" }).getAttribute("title")).toBe(
    "Board · Prioritize ideas and track delivery",
  )
  expect(view.queryByRole("button", { name: "Team" })).toBeNull()
  expect(view.queryByRole("radiogroup", { name: "Workspace" })).toBeNull()
  expect(view.getByTestId("artifacts-place")).toBeTruthy()
  rtl.fireEvent.click(
    rtl.within(view.getByTestId("filter-note")).getByRole("button", { name: "Clear filters" }),
  )
  expect(filter).toHaveBeenCalledWith({ project: "", agent: "", need: "", factory: "" })
  expect(
    view
      .getByRole("button", { name: "Report a bug or suggest an improvement" })
      .getAttribute("title"),
  ).toBe("Report a bug or suggest an improvement")
})
test("Archived is independently foldable and a selected archive remains under Open now when filtered", () => {
  byStatus()
  const task = summary({
    id: "p~archived",
    title: "Archived result",
    stage: "shipped",
    archived: true,
  })
  const props = {
    interaction: true,
    tasks: [task],
    projects: [],
    filter: { project: "", agent: "", need: "" as const },
    onFilter: () => {},
    route: { view: "task" as const, id: task.id, doc: null },
    go: () => {},
    theme: "light" as const,
    onToggleTheme: () => {},
    onOpenSearch: () => {},
    identity: null,
    onHide: () => {},
  }
  const view = rtl.render(<Sidebar {...props} />)
  expect(view.getByTestId("archived-group").textContent).not.toContain("Archived result")
  expect(view.getByTestId("group-current").textContent).toContain("Archived result")
  rtl.fireEvent.click(view.getByRole("button", { name: "Archived 1" }))
  expect(view.getByTestId("archived-group").textContent).toContain("Archived result")
  expect(view.getByTestId("group-shipped").textContent).not.toContain("Archived result")
  rtl.fireEvent.click(view.getByRole("button", { name: "Archived 1" }))
  expect(view.getByTestId("archived-group").textContent).not.toContain("Archived result")
  view.rerender(<Sidebar {...props} filter={{ ...props.filter, need: "shipped" }} />)
  expect(view.getByTestId("group-current").textContent).toContain("Open now")
  expect(view.getByTestId("group-current").textContent).toContain("Archived result")
})
test("the local header retains cost, Archive and Delete without Share", async () => {
  const before = window.innerWidth
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 })
  const view = rtl.render(
    <TaskTopBar
      {...({
        tabs: [],
        task: detail(),
        view: "01-plan.md",
        api: { cost: async () => ({ total: { usd: 12.34 } }) },
        reload: mock(() => {}),
        onCopy: mock(() => {}),
        onSidebar: mock(() => {}),
      } as unknown as TaskSurfaceProps)}
    />,
  )
  expect(view.queryByRole("button", { name: "Share" })).toBeNull()
  expect(view.getByTestId("task-head").textContent).not.toContain("$")
  rtl.fireEvent.click(view.getByRole("button", { name: "More" }))
  await view.findByRole("menu")
  expect(view.getByRole("menuitem", { name: /^What it cost/ })).toBeTruthy()
  expect(view.getByRole("menuitem", { name: "Archive" })).toBeTruthy()
  expect(view.getByRole("menuitem", { name: "Delete…" })).toBeTruthy()
  expect(view.queryByRole("navigation", { name: "Task panels" })).toBeNull()
  Object.defineProperty(window, "innerWidth", { configurable: true, value: before })
})
test("the header reuses the task page's cost instead of reading it again", async () => {
  const read = mock(async () => null)
  const view = rtl.render(
    <TaskTopBar
      {...({
        tabs: [],
        task: detail(),
        view: "01-plan.md",
        version: 1,
        api: { cost: read },
        onCopy: mock(),
        reload: mock(),
        cost: { steps: [], helpers: [], total: { usd: 4.2, all: 0, ms: 0, unpriced: [] } },
      } as unknown as TaskSurfaceProps & {
        cost: import("../../src/core/cost/labels.ts").TaskCost
      })}
    />,
  )
  await chooseFromMore(rtl, view, /^What it cost/)
  expect((await view.findByTestId("cost-headline")).textContent).toContain("$4.20")
  expect(read).not.toHaveBeenCalled()
})
test("requested cost retains its amount while refreshing and a new task never inherits it", async () => {
  const read = mock(() => new Promise<null>(() => {}))
  const props = {
    tabs: [],
    task: detail(),
    view: "01-plan.md",
    version: 1,
    api: { cost: read },
    onCopy: mock(),
    reload: mock(),
  } as unknown as TaskSurfaceProps
  const amount = { steps: [], helpers: [], total: { usd: 4.2, all: 0, ms: 0 } }
  const view = rtl.render(<TaskTopBar {...props} cost={amount as never} />)
  expect(view.queryByTestId("cost-headline")).toBeNull()
  expect(read).not.toHaveBeenCalled()
  await chooseFromMore(rtl, view, /^What it cost/)
  expect((await view.findByTestId("cost-headline")).textContent).toContain("$4.20")
  view.rerender(
    <TaskTopBar
      {...props}
      version={2}
      cost={{ ...amount, total: { usd: 4.2, all: 0, ms: 0 } } as never}
    />,
  )
  expect(view.getByTestId("cost-headline").textContent).toContain("$4.20")
  view.rerender(<TaskTopBar {...props} task={detail({ id: "other~task" })} />)
  await rtl.waitFor(() => expect(view.queryByTestId("cost-headline") === null).toBe(true))
  expect(view.getByTestId("task-head").textContent).not.toContain("$")
  expect(read).not.toHaveBeenCalled()
})
test("ordinary Plan, Implement and Verify preserve explicit reading preferences and inline content", () => {
  const task = detail({ stage: "implement", action: "implement" })
  function Surface(_props: TaskSurfaceProps) {
    return <p>Current turn</p>
  }
  function Mode() {
    return <output>{useDocumentFullSize() ? "full" : "panes"}</output>
  }
  const props = {
    task,
    api,
    live: { busy: false },
    tabs: [],
    onCopy: mock(),
    reload: mock(),
  } as unknown as TaskSurfaceProps
  setDocumentFullSize(false)
  const view = rtl.render(
    <>
      <Mode />
      <TaskWorkspace now={<Surface {...props} view="01-plan.md" />}>
        <p>Whole document</p>
      </TaskWorkspace>
    </>,
  )
  expect(view.getByText("panes")).toBeTruthy()
  expect(view.getByText("Whole document")).toBeTruthy()
  for (const route of ["01-plan.md", "02-implement.md", "03-verify.md"]) {
    view.rerender(
      <>
        <Mode />
        <TaskWorkspace now={<Surface {...props} view={route} />}>
          <p>Whole document</p>
        </TaskWorkspace>
      </>,
    )
    expect(view.getByText("panes")).toBeTruthy()
  }
  rtl.act(() => setDocumentFullSize(true))
  view.rerender(
    <>
      <Mode />
      <TaskWorkspace now={<Surface {...props} view="01-plan.md" />}>
        <p>Whole document</p>
      </TaskWorkspace>
    </>,
  )
  expect(view.getByText("full")).toBeTruthy()
  rtl.act(() => setDocumentFullSize(false))
})
test("approved Plan history has no approval track and nothing to decide", () => {
  const props = {
    task: detail({ stage: "implement", action: "implement" }),
    view: "01-plan.md",
    api,
    tabs: [],
    onCopy: mock(),
    reload: mock(),
  } as unknown as TaskSurfaceProps
  const view = rtl.render(
    <>
      <TaskTopBar {...props} />
      <GateTrack {...props} />
    </>,
  )
  expect(view.queryByRole("navigation", { name: "Plan approval track" })).toBeNull()
  expect(view.queryByRole("group", { name: "Plan review actions" })).toBeNull()
})
test("the active Plan's decision stands in the task's first row once its gate opens", () => {
  const props = {
    task: detail({ stage: "plan" }),
    view: "01-plan.md",
    api,
    tabs: [],
    live: { busy: false, decide: mock() },
    onCopy: mock(),
    reload: mock(),
  } as unknown as TaskSurfaceProps
  const view = rtl.render(
    <>
      <TaskTopBar {...props} />
      <GateTrack {...props} />
    </>,
  )
  expect(view.queryByRole("group", { name: "Plan review actions" })).toBeNull()
  view.rerender(
    <>
      <TaskTopBar
        {...props}
        task={detail({ stage: "plan", gate: pendingGate("01-plan.md") as never })}
      />
      <GateTrack
        {...props}
        task={detail({ stage: "plan", gate: pendingGate("01-plan.md") as never })}
      />
    </>,
  )
  const row = view.getByTestId("task-head")
  expect(rtl.within(row).getByRole("group", { name: "Plan review actions" })).toBeTruthy()
  expect(view.queryByRole("button", { name: "Approve" })).toBeNull()
  expect(view.getByRole("button", { name: "Approve Plan" }).hasAttribute("disabled")).toBe(false)
})

test("Verify's header has no stop-and-review dialog: the old accept event opens nothing", async () => {
  // 13.0 removed the early exit and its accept panel (app-model coverage.json, Max, 7 November 2026).
  const accept = mock(async () => ({}))
  rtl.render(
    <TaskTopBar
      {...({
        tabs: [],
        task: detail({ stage: "verify", archived: false }),
        view: "verify",
        api: { cost: async () => null, accept },
        reload: mock(),
        onCopy: mock(),
      } as unknown as TaskSurfaceProps)}
    />,
  )
  rtl.act(() => {
    window.dispatchEvent(
      new CustomEvent("qualitylayer:task-accept", { detail: "proj~2026-09-18-add-version-flag" }),
    )
  })
  expect(rtl.screen.queryByRole("dialog")).toBeNull()
  expect(rtl.screen.queryByRole("button", { name: /stop checking/i })).toBeNull()
  expect(accept).not.toHaveBeenCalled()
})
test("the chip clears project, agent and attention filters together", () => {
  const filter = mock(() => {})
  const v = rtl.render(
    <Sidebar
      interaction
      tasks={[]}
      projects={[]}
      filter={{ project: "p", agent: "codex", need: "you" }}
      onFilter={filter}
      route={{ view: "home" }}
      go={() => {}}
      theme="light"
      onToggleTheme={() => {}}
      onOpenSearch={() => {}}
      identity={null}
      onHide={() => {}}
    />,
  )
  expect(v.getByTestId("filter-note").textContent).toContain("What needs you · Codex")
  rtl.fireEvent.click(
    rtl.within(v.getByTestId("filter-note")).getByRole("button", { name: "Clear filters" }),
  )
  expect(filter).toHaveBeenCalledWith({ project: "", agent: "", need: "", factory: "" })
})
test("attention and live work have independent marks in the interaction task list", () => {
  byStatus()
  const now = Date.now()
  const t = summary({
    openItems: 1,
    live: {
      signals: {
        agent: "codex",
        process: "alive",
        hook: null,
        end: null,
        tool: null,
        transcript: now,
        cli: null,
        question: null,
        agents: [],
      },
      progress: null,
      needs: [],
      refusal: null,
      question: null,
    },
  })
  const v = rtl.render(
    <Sidebar
      interaction
      tasks={[t]}
      projects={[]}
      filter={{ project: "", agent: "", need: "" }}
      onFilter={() => {}}
      route={{ view: "home" }}
      go={() => {}}
      theme="light"
      onToggleTheme={() => {}}
      onOpenSearch={() => {}}
      identity={null}
      onHide={() => {}}
    />,
  )
  const row = v.getByTestId("group-you").querySelector('[data-testid="task-item"]')
  expect(row?.querySelector(".q-m-you")).not.toBeNull()
  expect(row?.querySelector(".q-m-agent")).not.toBeNull()
})
test("the mounted interaction adapter treats a recorded SessionEnd as stopped", () => {
  byStatus()
  const now = Date.now()
  const t = summary({
    live: {
      signals: {
        agent: "codex",
        process: "alive",
        hook: { at: now, event: "SessionEnd", words: "session ended" },
        end: { at: now, kind: "session-end" },
        tool: null,
        transcript: now,
        cli: null,
        question: null,
        agents: [],
      },
      progress: null,
      needs: [],
      refusal: null,
      question: null,
    },
  })
  const v = rtl.render(
    <Sidebar
      interaction
      tasks={[t]}
      projects={[]}
      filter={{ project: "", agent: "", need: "" }}
      onFilter={() => {}}
      route={{ view: "home" }}
      go={() => {}}
      theme="light"
      onToggleTheme={() => {}}
      onOpenSearch={() => {}}
      identity={null}
      onHide={() => {}}
    />,
  )
  expect(v.getByTestId("group-you").textContent).toContain("Your turn")
  expect(v.getByTestId("group-you").querySelector('[data-testid="task-item"]')).not.toBeNull()
  expect(v.getByTestId("group-you").textContent).toContain("Stopped · Continue")
})
