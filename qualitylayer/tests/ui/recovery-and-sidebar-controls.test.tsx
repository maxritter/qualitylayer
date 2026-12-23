import { afterAll, afterEach, expect, test } from "bun:test"
import type { TaskDetail } from "../../src/ui/api.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { ApprovedOutside } = await import("../../src/ui/steps/implement/ApprovedOutside.tsx")
const { TaskBuildReadyCard } = await import("../../src/ui/run/TaskAgentReadyCards.tsx")
const { RightSidebarHeader } = await import("../../src/ui/sidebar/RightSidebarHeader.tsx")
const { buildSurfaceProps } = await import("../../src/ui/task-view-surface.tsx")
const { isOutsideTask } = await import("../../src/ui/task-view/useTaskSidebar.ts")
const { TaskAgentLaunch } = await import("../../src/ui/run/TaskAgentLaunch.tsx")
const { refreshBuildSchedules } = await import("../../src/ui/schedules-api.ts")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const baseTask = {
  id: "proj~2026-11-27-demo",
  slug: "2026-11-27-demo",
  project: "proj",
  title: "Demo",
  stage: "implement",
  action: "implement",
  archived: false,
  answers: "app",
  me: { name: "Max", email: "max@example.com" },
  gate: { decided: 1795778000000 },
  start: { route: true, where: "here", agent: "claude-code", compact: true },
  implementStart: { slices: 5, tasks: 24, agents: [] },
  slices: [],
  helpers: [],
} as unknown as TaskDetail

test("ApprovedOutside keeps outside instructions primary and offers secondary Start building here instead", () => {
  let opened = 0
  const view = rtl.render(
    <ApprovedOutside
      task={baseTask}
      onRead={() => {}}
      onCopy={() => Promise.resolve(true)}
      onBuildHere={() => {
        opened++
      }}
    />,
  )
  expect(view.getByText(/Compact, then build/i)).toBeTruthy()
  const btn = view.getByRole("button", { name: /Start building here instead/i })
  expect(opened).toBe(0)
  rtl.fireEvent.click(btn)
  expect(opened).toBe(1)
})

test("ApprovedOutside hides Start building here instead when no handler is provided (e.g. build started or scheduled)", () => {
  const view = rtl.render(
    <ApprovedOutside task={baseTask} onRead={() => {}} onCopy={() => Promise.resolve(true)} />,
  )
  expect(view.queryByRole("button", { name: /Start building here instead/i })).toBeNull()
})

test("TaskBuildReadyCard keeps secondary Start building here instead on outside-approved tasks when onBuildOptions is provided", () => {
  let opened = 0
  const view = rtl.render(
    <TaskBuildReadyCard
      task={baseTask}
      contextRequest={null}
      onBuildOptions={() => {
        opened++
      }}
      onCopy={() => {}}
    />,
  )
  expect(view.getByText(/Approved · build here, from the Plan/i)).toBeTruthy()
  const btn = view.getByRole("button", { name: /Start building here instead/i })
  rtl.fireEvent.click(btn)
  expect(opened).toBe(1)
})

test("buildSurfaceProps passes onOpenAgent when rail is open on Files, and omits it only when Agent tab is visible", () => {
  let opened = 0
  const shared = {
    task: baseTask,
    visibleTask: baseTask,
    api: {} as never,
    view: "plan",
    version: 1,
    slow: 0,
    theme: "dark",
    stepLive: {} as never,
    step: {} as never,
    tabs: [],
    open: () => {},
    revealQuestion: () => false,
    goToStatus: () => {},
    activeTurnFocus: undefined,
    onTurnFocusHandled: () => {},
    openDoc: () => {},
    onCopy: () => Promise.resolve(true),
    reload: () => {},
    windows: null,
    go: () => {},
    onPlanDiff: () => {},
    decide: () => Promise.resolve(false),
    takeDecisionFailure: () => null,
    handoff: {
      terminalPlanner: null,
      buildInTerminal: () => Promise.resolve(),
      buildHereReason: null,
      approvedUnstarted: false,
      waitingHere: null,
      outlineHere: false,
      planner: null,
      buildHere: () => Promise.resolve(),
      startHere: () => Promise.resolve(),
    } as never,
    showSidebar: () => {},
    reopenSidebar: () => {},
    showConversation: () => {
      opened++
    },
    onFullScreen: () => {},
    renderMedia: () => null,
  }

  const filesOpen = buildSurfaceProps({ ...shared, railOpen: true, agentTabVisible: false })
  expect(typeof filesOpen.onOpenAgent).toBe("function")
  filesOpen.onOpenAgent?.()
  expect(opened).toBe(1)

  const agentOpen = buildSurfaceProps({ ...shared, railOpen: true, agentTabVisible: true })
  expect(agentOpen.onOpenAgent).toBeUndefined()
})

test("RightSidebarHeader puts Files tab first on the left when filesFirst is true (outside App) and last when false (in App)", () => {
  const layout = {
    setPanel: () => {},
    views: () => {},
    controls: () => {},
  } as never
  const outside = rtl.render(
    <RightSidebarHeader
      label="Files and Terminal"
      shared
      taskAgent={false}
      filesFirst
      open
      shown="files"
      terminalLayout={layout}
      artifactsNew={false}
      artifactCount={2}
      sheet={false}
      headerToggle
      onChooseFiles={() => {}}
      onClose={() => {}}
    />,
  )
  const outsideTabs = outside.getAllByRole("tab").map((el) => el.id)
  expect(outsideTabs).toEqual(["rs-tab-files", "rs-tab-terminal"])
  rtl.cleanup()

  const inApp = rtl.render(
    <RightSidebarHeader
      label="Files and Terminal"
      shared
      taskAgent={false}
      filesFirst={false}
      open
      shown="terminal"
      terminalLayout={layout}
      artifactsNew={false}
      artifactCount={2}
      sheet={false}
      headerToggle
      onChooseFiles={() => {}}
      onClose={() => {}}
    />,
  )
  const inAppTabs = inApp.getAllByRole("tab").map((el) => el.id)
  expect(inAppTabs).toEqual(["rs-tab-terminal", "rs-tab-files"])
})

test("isOutsideTask agrees across outside, buildsNext, start route, and managedRun transitions", () => {
  const outsidePlanned = {
    outside: { agent: "claude-code" } as unknown as TaskDetail["outside"],
    session: null,
    start: undefined,
  }
  expect(isOutsideTask(outsidePlanned, false, null)).toBe(true)
  // Once an in-App managed run starts building, outsideTask flips to false.
  expect(isOutsideTask(outsidePlanned, true, "Building next")).toBe(false)

  // Approved outside-App build choice (`where: "here"` with `route: true`) counts as outside.
  const outsideBuild = {
    outside: undefined,
    session: null,
    start: { route: true, where: "here", agent: "codex" } as unknown as TaskDetail["start"],
  }
  expect(isOutsideTask(outsideBuild, false, null)).toBe(true)
  expect(isOutsideTask(outsideBuild, true, null)).toBe(false)

  // Ordinary task with a historical or active in-App session and no outside marker is false.
  const plainSession = {
    outside: undefined,
    session: { agent: "codex" } as unknown as TaskDetail["session"],
    start: undefined,
  }
  expect(isOutsideTask(plainSession, false, null)).toBe(false)

  // Plain in-App task without outside markers is false.
  expect(isOutsideTask({ outside: undefined, session: null, start: undefined }, false, null)).toBe(
    false,
  )
})

test("TaskAgentLaunch hides Start building here instead when a build is already scheduled", async () => {
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          ok: true,
          schedules: [
            {
              taskId: baseTask.id,
              taskSlug: baseTask.slug,
              taskTitle: baseTask.title,
              repoId: "proj",
              repoRoot: "/tmp/proj",
              agent: "claude-code",
              model: "opus",
              effort: "high",
              works: "worktree",
              branch: "ql/demo",
              startAt: Date.now() + 3_600_000,
              createdAt: Date.now(),
              state: "scheduled",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as unknown as typeof fetch
    await refreshBuildSchedules()

    const scheduledView = rtl.render(
      <TaskAgentLaunch
        task={baseTask}
        config={null}
        installed={[]}
        onChange={() => {}}
        onCopy={() => Promise.resolve(true)}
        onBuildOptions={() => {}}
      />,
    )
    expect(scheduledView.queryByRole("button", { name: /Start building here instead/i })).toBeNull()
    rtl.cleanup()

    // Clear schedule -> button reappears.
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: true, schedules: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch
    await refreshBuildSchedules()

    const unscheduledView = rtl.render(
      <TaskAgentLaunch
        task={baseTask}
        config={null}
        installed={[]}
        onChange={() => {}}
        onCopy={() => Promise.resolve(true)}
        onBuildOptions={() => {}}
      />,
    )
    expect(
      unscheduledView.getByRole("button", { name: /Start building here instead/i }),
    ).toBeTruthy()
  } finally {
    globalThis.fetch = originalFetch
    await refreshBuildSchedules().catch(() => {})
  }
})

test("useTaskSidebar opens Files by default for outside tasks once without fighting manual close, and leaves in-App tasks alone", async () => {
  const { useState } = await import("react")
  const { useTaskSidebar } = await import("../../src/ui/task-view/useTaskSidebar.ts")
  const { buildStepLive } = await import("../../src/ui/task-view-surface.tsx")
  function Harness({ outsideTask }: { outsideTask: boolean }) {
    const [railOpen, setRailOpen] = useState(false)
    const state = useTaskSidebar({
      task: baseTask,
      outsideTask,
      railOpen,
      onRail: setRailOpen,
      artifactFile: null,
      fullScreen: false,
      readingFrom: null,
      backToStage: () => {},
    })
    return (
      <div>
        <span data-testid="rail-open">{String(railOpen)}</span>
        <span data-testid="side-tab">{state.sideTab}</span>
        <button type="button" data-testid="close-rail" onClick={state.closeSidebar}>
          Close
        </button>
      </div>
    )
  }

  // Outside task keeps right rail collapsed by default on Files; opening and closing must stay user-driven.
  const outsideView = rtl.render(<Harness outsideTask />)
  await rtl.waitFor(() => {
    expect(outsideView.getByTestId("rail-open").textContent).toBe("false")
    expect(outsideView.getByTestId("side-tab").textContent).toBe("files")
  })
  rtl.fireEvent.click(outsideView.getByTestId("close-rail"))
  expect(outsideView.getByTestId("rail-open").textContent).toBe("false")
  rtl.cleanup()

  // In-App task must not auto-open Files.
  const inAppView = rtl.render(<Harness outsideTask={false} />)
  expect(inAppView.getByTestId("rail-open").textContent).toBe("false")

  // buildStepLive forwards onOpenAgent to StepLive for Implement's AgentTurn Continue action.
  let openedAgent = 0
  const live = buildStepLive({
    task: baseTask,
    api: {} as never,
    reload: () => {},
    view: "implement",
    theme: "dark",
    busy: false,
    forAgent: "claude-code" as never,
    artifacts: {
      list: { data: null, loading: false, error: null, reload: () => {} },
      open: () => {},
    } as never,
    answer: () => {},
    markTarget: null,
    stepDoc: null,
    steadyDoc: null,
    markdown: undefined,
    markPassage: () => {},
    decide: async () => false,
    questionActions: {} as never,
    open: () => {},
    setNeed: async () => false,
    onCopy: async () => true,
    loadArtifact: async () => "",
    loadEvidence: async () => ({ kind: "text", text: "" }) as never,
    onOpenAgent: () => {
      openedAgent++
    },
  })
  live.onOpenAgent?.()
  expect(openedAgent).toBe(1)
})
