import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { type ComponentProps, useState } from "react"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import type { ContextDraftTarget } from "../../src/ui/agent-window/conversation/context-draft.ts"
import type { TaskAgentControls } from "../../src/ui/agent-window/task-controls.ts"
import type { RunAdapter, RunWindow } from "../../src/ui/run-context.tsx"
import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { detail } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { RunDock } = await import("../../src/ui/agent-window/Dock.tsx")
const { TaskAgentLaunch } = await import("../../src/ui/run/TaskAgentLaunch.tsx")
const { stageContextDraft, discardContextDraft, pendingContextDraft } = await import(
  "../../src/ui/agent-window/conversation/context-draft-store.ts"
)
const { retainedDrafts, pruneDrafts, retainDrafts } = await import(
  "../../src/ui/agent-window/conversation/draft-handoff.ts"
)
const { TerminalLayoutProvider, TERMINAL_LAYOUT_KEY } = await import(
  "../../src/ui/agent-window/layout.tsx"
)
const { RightSidebar } = await import("../../src/ui/sidebar/RightSidebar.tsx")
const originalRect = HTMLElement.prototype.getBoundingClientRect
HTMLElement.prototype.getBoundingClientRect = function () {
  return this.classList.contains("rs-body")
    ? {
        left: 700,
        top: 100,
        width: 520,
        height: 620,
        right: 1220,
        bottom: 720,
        x: 700,
        y: 100,
        toJSON: () => ({}),
      }
    : originalRect.call(this)
}
afterEach(() => {
  rtl.cleanup()
  localStorage.clear()
  sessionStorage.clear()
})
afterAll(() => {
  HTMLElement.prototype.getBoundingClientRect = originalRect
  unmountDom(rtl)
})

function record(id: string, building = false): RunWindow {
  return {
    id,
    agent: "claude-code",
    task: "project~task",
    purpose: building
      ? { kind: "task", task: "project~task" }
      : { kind: "new-task", request: "Plan the task" },
    title: "Task",
    cwd: "/fixture",
    resumeLine: "Synthetic resume",
    generation: 1,
    status: "running",
    startedAt: building ? "2026-10-16T11:00:00Z" : "2026-10-16T10:00:00Z",
    updatedAt: "2026-10-16T11:00:00Z",
    startPhase: "ready",
    idempotencyKey: id,
    firstPromptAt: "2026-10-16T10:00:01Z",
    canConfigure: true,
    viewer: {
      type: "viewer-state",
      generation: 1,
      controller: true,
      canType: true,
      canStop: true,
      canResize: true,
      canTakeControl: true,
    },
  }
}
type WorkspaceSelection = {
  agentRunId: string | null
  agentScopeKey: string
  contextTarget?: ContextDraftTarget
}
function Workspace({
  selection,
  controls,
}: {
  selection?: WorkspaceSelection
  controls?: {
    keepSessionControls: boolean
    onTaskControls: NonNullable<ComponentProps<typeof RunDock>["onTaskControls"]>
  }
}) {
  const [detail, setDetail] = useState(true)
  const [tab, setTab] = useState<"files" | "artifacts">("files")
  return (
    <>
      <button type="button" onClick={() => setDetail(!detail)}>
        Navigate fixture
      </button>
      {detail ? (
        <RightSidebar
          open
          tab={tab}
          onTab={setTab}
          artifacts={<p>Task files</p>}
          artifactCount={0}
          focusKey={0}
          headerToggle
          onClose={() => {}}
        />
      ) : (
        <p>Home fixture</p>
      )}
      <RunDock
        {...controls}
        contextTarget={selection?.contextTarget}
        taskAgent={detail}
        currentTask={detail && !selection ? "project~task" : undefined}
        agentRunId={selection?.agentRunId}
        agentScopeKey={selection?.agentScopeKey}
        agentEmpty={<p>External session instructions fixture</p>}
      />
    </>
  )
}
function fixture(
  initial: RunWindow[],
  selection?: WorkspaceSelection,
  waitForList?: Promise<void>,
  controls?: {
    keepSessionControls: boolean
    onTaskControls: NonNullable<ComponentProps<typeof RunDock>["onTaskControls"]>
  },
) {
  let listed = initial
  let notify: (() => void) | undefined
  const control = mock(async () => undefined)
  const start = mock<RunAdapter["start"]>(async () => record("never-started", true))
  const dispose = mock(() => {})
  const attach = mock<RunAdapter["attach"]>((run, options) => ({
    async mount(root) {
      const input = document.createElement("textarea")
      input.setAttribute("aria-label", `${run.id}${options.watching ? " history" : ""} input`)
      input.readOnly = options.watching
      root.append(input)
      options.onViewer?.({
        type: "viewer-state",
        generation: run.generation,
        controller: !options.watching,
        canType: !options.watching,
        canStop: !options.watching,
        canResize: !options.watching,
        canTakeControl: !options.watching,
      })
    },
    write() {},
    onInput: () => () => {},
    resize() {},
    focus() {},
    setTheme() {},
    setVisible() {},
    dispose,
  }))
  const adapter: RunAdapter = {
    list: async () => {
      await waitForList
      return listed
    },
    start,
    control,
    attach,
    ...(selection?.contextTarget
      ? {
          conversation: async () => ({
            question: null,
            checklist: null,
            agent: "claude-code" as const,
            source: "transcript" as const,
            events: [],
            cursor: "empty",
            truncated: false,
            state: "idle" as const,
          }),
        }
      : {}),
    subscribe: (listener) => {
      notify = listener
      return () => {
        notify = undefined
      }
    },
  }
  const tree = (selection?: WorkspaceSelection) => (
    <RunProvider adapter={adapter}>
      <TerminalLayoutProvider>
        <Workspace selection={selection} controls={controls} />
      </TerminalLayoutProvider>
    </RunProvider>
  )
  const view = rtl.render(tree(selection))
  return {
    view,
    attach,
    control,
    start,
    dispose,
    workspace(next: WorkspaceSelection) {
      view.rerender(tree(next))
    },
    publish(next: RunWindow[]) {
      listed = next
      notify?.()
    },
  }
}
async function menu(view: ReturnType<typeof rtl.render>) {
  rtl.fireEvent.click(view.getByRole("button", { name: "Agent controls" }))
  return rtl.within(await view.findByRole("menu"))
}

test("a bound native context opens Conversation without starting, typing or losing an unsent file", async () => {
  const target: ContextDraftTarget = {
    kind: "task",
    endpointScope: "http://127.0.0.1:41001",
    project: "project",
    task: "project~task",
  }
  const file = new File(["unsent evidence"], "unsent.txt")
  retainDrafts("context-run", {
    current: { id: "old", text: "Existing unsent request", files: [file] },
    previous: [],
  })
  const h = fixture([record("context-run", true)], {
    agentRunId: "context-run",
    agentScopeKey: "task:project~task",
    contextTarget: target,
  })
  try {
    await h.view.findByRole("textbox", { name: "context-run input" })
    await rtl.act(async () => {
      expect(
        stageContextDraft({
          target,
          title: "Task",
          page: "01-plan.md",
          section: "acceptance-test",
          revision: "r1",
          quote: "Quoted selection",
        }),
      ).toBe(true)
    })
    const input = (await h.view.findByRole("textbox", {
      name: "Message Claude Code",
    })) as HTMLTextAreaElement
    expect(input.value).toBe("")
    expect(retainedDrafts("context-run")?.current.context?.quote).toBe("Quoted selection")
    expect(h.view.getByRole("group", { name: "Context attachment" })).toBeTruthy()
    expect((h.view.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false)
    expect(h.view.getByRole("tab", { name: CONVERSATION_TAB }).getAttribute("aria-selected")).toBe(
      "true",
    )
    expect(retainedDrafts("context-run")?.previous[0]?.files[0]).toBe(file)
    expect(pendingContextDraft(target)).toBeUndefined()
    expect(h.start).not.toHaveBeenCalled()
    expect(h.control).not.toHaveBeenCalled()
    rtl.fireEvent.click(h.view.getByRole("tab", { name: "Terminal" }))
    await h.view.findByRole("textbox", { name: "context-run input" })
    expect(retainedDrafts("context-run")?.current.context?.revision).toBe("r1")
    rtl.fireEvent.click(h.view.getByRole("tab", { name: CONVERSATION_TAB }))
    await h.view.findByRole("group", { name: "Context attachment" })
    rtl.fireEvent.click(h.view.getByRole("button", { name: "Switch drafts" }))
    expect(
      (h.view.getByRole("textbox", { name: "Message Claude Code" }) as HTMLTextAreaElement).value,
    ).toBe("Existing unsent request")
    expect(h.view.getByText("unsent.txt")).toBeTruthy()
  } finally {
    discardContextDraft(target)
    rtl.cleanup()
    pruneDrafts(new Set())
  }
})

test.each(["other", "codex"] as const)(
  "explicit unavailable %s stays selected with a manual handoff",
  (agent) => {
    const start = mock(async () => record("never-started", true))
    const view = rtl.render(
      <RunProvider
        adapter={{
          list: async () => [],
          start,
          control: async () => undefined,
          attach: () => {
            throw new Error("No terminal should attach")
          },
        }}
      >
        <TaskAgentLaunch
          task={detail({ stage: "plan" })}
          config={DEFAULT_CONFIG}
          installed={[
            {
              agent: "claude-code",
              label: "Claude Code",
              file: "fixture.json",
              models: [],
              current: null,
              recommended: "",
              effort: null,
              efforts: [],
              runnable: true,
            },
          ]}
          value={{
            agent,
            model: agent === "other" ? "" : "gpt-6.1-sol",
            effort: "high",
            runWhere: "app",
          }}
          onChange={() => {}}
          onCopy={() => {}}
          onOutside={() => {}}
        />
      </RunProvider>,
    )
    expect(view.getByRole("combobox", { name: "Task agent: agent" }).textContent).toContain(
      agent === "other" ? "Another agent" : "Codex",
    )
    expect((view.getByRole("button", { name: "Start here" }) as HTMLButtonElement).disabled).toBe(
      true,
    )
    expect(view.getByRole("button", { name: "Run it in my own agent" })).toBeTruthy()
    expect(start).not.toHaveBeenCalled()
  },
)

test("a generation change recovers a queued context with its exact File reference", async () => {
  const target: ContextDraftTarget = {
    kind: "task",
    endpointScope: "http://127.0.0.1:41001",
    project: "project",
    task: "project~task",
  }
  const context = {
    target,
    title: "Task",
    page: "01-plan.md",
    section: "acceptance-test",
    revision: "queued-revision",
    quote: "Queued selection",
  }
  const file = new File(["kept evidence"], "kept.txt")
  retainDrafts("generation-context", {
    current: { id: "new", text: "Newer request", files: [] },
    previous: [],
    queue: {
      generation: 1,
      nativeSession: "before",
      items: [{ key: 1, id: "queued", text: "Queued request", files: [file], context }],
    },
  })
  const run = { ...record("generation-context", true), generation: 2, nativeSession: "after" }
  const h = fixture([run], {
    agentRunId: run.id,
    agentScopeKey: "task:project~task",
    contextTarget: target,
  })
  try {
    await rtl.waitFor(() => expect(retainedDrafts(run.id)?.queue).toBeUndefined())
    rtl.fireEvent.click(h.view.getByRole("tab", { name: CONVERSATION_TAB }))
    const switcher = await h.view.findByRole("button", { name: "Switch drafts" })
    rtl.fireEvent.click(switcher)
    await h.view.findByRole("group", { name: "Context attachment" })
    expect(retainedDrafts(run.id)?.current.context?.revision).toBe("queued-revision")
    expect(retainedDrafts(run.id)?.current.files[0]).toBe(file)
    expect(h.start).not.toHaveBeenCalled()
    expect(h.control).not.toHaveBeenCalled()
  } finally {
    rtl.cleanup()
    pruneDrafts(new Set())
  }
})

test("an unsupported live agent retains its selection and offers a real copy/terminal handoff", async () => {
  const target: ContextDraftTarget = {
    kind: "task",
    endpointScope: "http://127.0.0.1:41001",
    project: "project",
    task: "project~task",
  }
  const run = { ...record("unsupported-context", true), agent: "other" as const }
  const h = fixture([run], {
    agentRunId: run.id,
    agentScopeKey: "task:project~task",
    contextTarget: target,
  })
  try {
    await h.view.findByRole("textbox", { name: "unsupported-context input" })
    await rtl.act(async () => {
      stageContextDraft({
        target,
        title: "Task",
        page: "01-plan.md",
        section: "acceptance-test",
        revision: "r1",
        quote: "Selected words",
      })
    })
    await h.view.findByRole("heading", { name: "Continue in your agent’s terminal" })
    expect(h.view.getByRole("group", { name: "Context attachment" })).toBeTruthy()
    expect(h.view.getByRole("button", { name: "Copy request" })).toBeTruthy()
    expect(pendingContextDraft(target)?.current.context?.revision).toBe("r1")
    expect(retainedDrafts(run.id)?.current.context).toBeUndefined()
    expect(h.start).not.toHaveBeenCalled()
    rtl.fireEvent.click(h.view.getByRole("button", { name: "Open Terminal" }))
    await h.view.findByRole("textbox", { name: "unsupported-context input" })
    expect(pendingContextDraft(target)?.current.context?.revision).toBe("r1")
    expect(h.control).not.toHaveBeenCalled()
  } finally {
    discardContextDraft(target)
    rtl.cleanup()
    pruneDrafts(new Set())
  }
})

test("the initial run list resolves before mode controls, then Terminal survives delayed attachment", async () => {
  let release: (() => void) | undefined
  const waiting = new Promise<void>((resolve) => {
    release = resolve
  })
  const starting: RunWindow = {
    ...record("delayed-view"),
    status: "starting" as const,
    startPhase: "task-created" as const,
    settings: {
      agentView: "conversation",
      perm: "bypass",
      typeFrom: "keyPaired",
      onQuit: "keep",
      windowMode: "open",
    },
  }
  const h = fixture([starting], undefined, waiting)
  expect(h.view.queryByRole("tab", { name: CONVERSATION_TAB })).toBeNull()
  expect(h.view.queryByRole("tab", { name: "Terminal" })).toBeNull()
  rtl.act(() => release?.())
  const terminal = await h.view.findByRole("tab", { name: "Terminal" })
  rtl.fireEvent.click(terminal)
  expect(terminal.getAttribute("aria-selected")).toBe("true")
  expect(h.attach).not.toHaveBeenCalled()
  h.publish([{ ...starting, status: "running", startPhase: "ready" }])
  await h.view.findByRole("textbox", { name: "delayed-view input" })
  expect(h.view.getByRole("tab", { name: "Terminal" }).getAttribute("aria-selected")).toBe("true")
  expect(
    JSON.parse(sessionStorage.getItem("qualitylayer-agent-view-v1") || "{}")["delayed-view"],
  ).toBe("terminal")
  h.publish([{ ...record("new-view", true), settings: starting.settings }])
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(2))
  expect(h.view.getByRole("tab", { name: CONVERSATION_TAB }).getAttribute("aria-selected")).toBe(
    "true",
  )
})

test.each([
  {
    kind: "already started",
    startedAt: "2026-10-16T10:00:00Z",
    saved: undefined,
    expected: "terminal",
  },
  { kind: "new after the click", startedAt: "future", saved: undefined, expected: "conversation" },
  { kind: "invalid start", startedAt: "invalid", saved: undefined, expected: "conversation" },
  {
    kind: "saved per-run choice",
    startedAt: "2026-10-16T10:00:00Z",
    saved: "conversation",
    expected: "conversation",
  },
])(
  "an arriving $kind run respects the explicit empty mode and its own default",
  async ({ startedAt, saved, expected }) => {
    const id = "arriving-mode"
    if (saved) sessionStorage.setItem("qualitylayer-agent-view-v1", JSON.stringify({ [id]: saved }))
    const h = fixture([])
    const terminal = await h.view.findByRole("tab", { name: "Terminal" })
    rtl.fireEvent.click(terminal)
    expect(terminal.getAttribute("aria-selected")).toBe("true")
    const run: RunWindow = {
      ...record(id),
      startedAt: startedAt === "future" ? new Date(Date.now() + 60_000).toISOString() : startedAt,
      status: "starting",
      startPhase: "task-created",
      settings: {
        agentView: "conversation",
        perm: "bypass",
        typeFrom: "keyPaired",
        onQuit: "keep",
        windowMode: "open",
      },
    }
    h.publish([run])
    await rtl.waitFor(() =>
      expect(h.view.getByTestId("agent-window").getAttribute("data-view")).toBe(expected),
    )
    h.publish([{ ...run, status: "running", startPhase: "ready" }])
    await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
    expect(h.view.getByTestId("agent-window").getAttribute("data-view")).toBe(expected)
    expect(h.start).not.toHaveBeenCalled()
  },
)

test("an empty mode choice is discarded when the workspace changes before a run arrives", async () => {
  const h = fixture([], { agentRunId: null, agentScopeKey: "first-scope" })
  rtl.fireEvent.click(await h.view.findByRole("tab", { name: "Terminal" }))
  h.workspace({ agentRunId: null, agentScopeKey: "second-scope" })
  await rtl.waitFor(() =>
    expect(h.view.getByRole("tab", { name: CONVERSATION_TAB }).getAttribute("aria-selected")).toBe(
      "true",
    ),
  )
  h.workspace({ agentRunId: "scoped-arrival", agentScopeKey: "second-scope" })
  h.publish([
    {
      ...record("scoped-arrival"),
      settings: {
        agentView: "conversation",
        perm: "bypass",
        typeFrom: "keyPaired",
        onQuit: "keep",
        windowMode: "open",
      },
    },
  ])
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  expect(h.view.getByRole("tab", { name: CONVERSATION_TAB }).getAttribute("aria-selected")).toBe(
    "true",
  )
  expect(
    JSON.parse(sessionStorage.getItem("qualitylayer-agent-view-v1") || "{}")["scoped-arrival"],
  ).toBeUndefined()
})

test("agent controls keep session paths and identifiers in information without replacing the input", async () => {
  const session = {
    ...record("builder", true),
    cwd: "/fixture/project/checkout",
    branch: "feature/session-layout",
    nativeSession: "native-session-information-only",
    permissionMode: "bypassPermissions",
    settings: {
      model: "gpt-6.1-sol",
      effort: "high",
      perm: "bypass" as const,
      typeFrom: "keyPaired" as const,
      onQuit: "keep" as const,
      windowMode: "open" as const,
    },
    facts: "Captured native settings and workspace details",
  }
  const h = fixture([session])
  const input = (await h.view.findByRole("textbox", {
    name: "builder input",
  })) as HTMLTextAreaElement
  rtl.fireEvent.change(input, { target: { value: "Keep this draft" } })
  const controls = await menu(h.view)
  expect(controls.getByText("Last launch · gpt-6.1-sol · high effort")).toBeDefined()
  expect(controls.getByText("Bypass")).toBeDefined()
  expect(controls.queryByText(session.cwd)).toBeNull()
  expect(controls.queryByText(session.nativeSession)).toBeNull()
  expect(controls.queryByText(session.facts)).toBeNull()
  rtl.fireEvent.click(controls.getByRole("menuitem", { name: "Session information" }))
  const information = rtl.within(await h.view.findByRole("dialog", { name: "Session information" }))
  expect(information.getByText(session.cwd)).toBeDefined()
  expect(information.getByText(session.nativeSession)).toBeDefined()
  expect(information.getByText(session.branch)).toBeDefined()
  expect(information.getByText(session.facts)).toBeDefined()
  rtl.fireEvent.click(information.getByRole("button", { name: "Close" }))
  await rtl.waitFor(() =>
    expect(h.view.queryByRole("dialog", { name: "Session information" }) === null).toBe(true),
  )
  expect(document.activeElement).toBe(h.view.getByRole("button", { name: "Agent controls" }))
  expect(h.view.getByRole("textbox", { name: "builder input" })).toBe(input)
  expect(input.value).toBe("Keep this draft")
  expect(h.attach).toHaveBeenCalledTimes(1)
  expect(h.control).not.toHaveBeenCalled()
  expect(h.start).not.toHaveBeenCalled()
  h.publish([{ ...session, permissionMode: "acceptEdits" }])
  const updated = await menu(h.view)
  await rtl.waitFor(() => expect(updated.getByText("Accept edits")).toBeDefined())
  expect(updated.queryByText("Bypass")).toBeNull()
})

test("build handover has one editable lead and separately watched planning history without losing its draft", async () => {
  const planner = record("planner"),
    builder = record("builder", true)
  const h = fixture([planner])
  const draft = (await h.view.findByRole("textbox", {
    name: "planner input",
  })) as HTMLTextAreaElement
  rtl.fireEvent.change(draft, { target: { value: "Retained planning draft" } })
  h.publish([builder, planner])
  const buildInput = await h.view.findByRole("textbox", { name: "builder input" })
  expect(h.view.getAllByRole("button", { name: "Agent controls" })).toHaveLength(1)
  expect(h.view.queryByRole("tablist", { name: "Terminal sessions" })).toBeNull()
  expect(h.view.queryByRole("button", { name: /Full size|Dock terminal|New terminal/ })).toBeNull()
  expect(draft.isConnected).toBe(true)
  expect(draft.value).toBe("Retained planning draft")
  expect(h.view.queryByRole("textbox", { name: "planner input" })).toBeNull()
  rtl.fireEvent.click((await menu(h.view)).getByRole("menuitem", { name: /Planning conversation/ }))
  const history = (await h.view.findByRole("textbox", {
    name: "planner history input",
  })) as HTMLTextAreaElement
  expect(history.readOnly).toBe(true)
  expect(
    h.attach.mock.calls.find(([run, options]) => run.id === "planner" && options.watching)?.[1]
      .watching,
  ).toBe(true)
  const historyMenu = await menu(h.view)
  expect(historyMenu.queryByRole("menuitem", { name: /Interrupt|Stop|Model|Move/ })).toBeNull()
  expect(h.view.queryByRole("button", { name: /Type here|Continue here|Start a fresh/ })).toBeNull()
  rtl.fireEvent.click(historyMenu.getByRole("menuitem", { name: "Current agent" }))
  await rtl.waitFor(() =>
    expect(h.view.getByRole("textbox", { name: "builder input" })).toBe(buildInput),
  )
  expect(draft.value).toBe("Retained planning draft")
  expect(h.attach).toHaveBeenCalledTimes(3)
  expect(h.control).not.toHaveBeenCalled()
  expect(h.start).not.toHaveBeenCalled()
})

test("explicit outside-detail mode hides the workspace while retaining its original attachment and input", async () => {
  const h = fixture([record("builder", true)])
  const input = (await h.view.findByRole("textbox", {
    name: "builder input",
  })) as HTMLTextAreaElement
  rtl.fireEvent.change(input, { target: { value: "Builder draft" } })
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Navigate fixture" }))
  expect(h.view.getByText("Home fixture")).toBeDefined()
  expect(h.view.queryByTestId("right-sidebar")).toBeNull()
  expect(h.view.queryByRole("textbox", { name: "builder input" })).toBeNull()
  expect(input.isConnected).toBe(true)
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Navigate fixture" }))
  await rtl.waitFor(() =>
    expect(h.view.getByRole("textbox", { name: "builder input" })).toBe(input),
  )
  expect(input.value).toBe("Builder draft")
  expect(h.attach).toHaveBeenCalledTimes(1)
  expect(h.dispose).not.toHaveBeenCalled()
  expect(h.start).not.toHaveBeenCalled()
})

test("empty Agent stays available beside Files, with one persistent cancelable width control", async () => {
  const h = fixture([])
  expect(await h.view.findByRole("tab", { name: CONVERSATION_TAB })).toBeDefined()
  expect(await h.view.findByText("External session instructions fixture")).toBeDefined()
  const separator = h.view.getByRole("separator", { name: "Resize sidebar width" })
  const before = Number(separator.getAttribute("aria-valuenow"))
  expect(before).toBe(520)
  rtl.fireEvent.keyDown(separator, { key: "ArrowLeft" })
  expect(separator.getAttribute("aria-valuenow")).toBe(String(before + 10))
  rtl.fireEvent.pointerDown(separator, { clientX: 700 })
  rtl.fireEvent.pointerMove(window, { clientX: 650 })
  await rtl.waitFor(() => expect(separator.getAttribute("aria-valuenow")).toBe(String(before + 60)))
  rtl.fireEvent.keyDown(window, { key: "Escape" })
  expect(separator.getAttribute("aria-valuenow")).toBe(String(before + 10))
  expect(document.body.style.userSelect).toBe("")
  rtl.fireEvent.click(h.view.getByRole("tab", { name: "Files" }))
  expect(h.view.getAllByRole("separator", { name: "Resize sidebar width" })).toHaveLength(1)
  expect(JSON.parse(localStorage.getItem(TERMINAL_LAYOUT_KEY) || "{}").width).toBe(before + 10)
  expect(h.start).not.toHaveBeenCalled()
})

test("the latest exact-task build remains current after ending and unrelated runs never replace it", async () => {
  const builder: RunWindow = {
    ...record("ended", true),
    status: "stopped" as const,
    nativeSession: "native-ended",
    canResume: true,
    intent: {
      version: 1,
      target: "human-review",
      driver: "hook",
      task: "project~task",
      nativeSession: "native-ended",
      state: "blocked",
      armedAt: "2026-10-16T11:00:00Z",
      reason: "Fixture prerequisite needs your decision.",
    },
  }
  const foreign = {
    ...record("foreign", true),
    task: "project~other",
    purpose: { kind: "task" as const, task: "project~other" },
    startedAt: "2026-10-16T12:00:00Z",
  }
  const mismatched = { ...foreign, id: "mismatched", task: "project~task" }
  const helper = {
    ...foreign,
    id: "helper",
    task: "project~task",
    purpose: { kind: "terminal" as const },
  }
  const h = fixture([foreign, mismatched, helper, builder, record("planner")])
  expect(await h.view.findByText("Session ended · work kept")).toBeDefined()
  expect(h.view.queryByRole("textbox", { name: "ended input" })).toBeNull()
  expect(h.view.queryByRole("textbox", { name: /foreign|mismatched|helper|planner/ })).toBeNull()
  expect(h.view.getByRole("button", { name: "Continue previous session" })).toBeDefined()
  expect(h.view.getByRole("alert").textContent).toBe("Fixture prerequisite needs your decision.")
  expect(h.control).not.toHaveBeenCalled()
  expect(h.start).not.toHaveBeenCalled()
})

test("an explicit workspace ID selects only that run without requiring or inventing a task identity", async () => {
  const unbound = { ...record("workspace"), task: undefined }
  const h = fixture([record("task-builder", true), unbound], {
    agentRunId: "workspace",
    agentScopeKey: "artifact:owned-address",
  })
  expect(await h.view.findByRole("textbox", { name: "workspace input" })).toBeDefined()
  expect(h.view.queryByRole("textbox", { name: "task-builder input" })).toBeNull()
  expect(h.view.getAllByRole("button", { name: "Agent controls" })).toHaveLength(1)
  expect(h.start).not.toHaveBeenCalled()
})

test("a task shell stays in its exact sidebar and does not become another task's lead", async () => {
  const shell: RunWindow = {
    ...record("task-shell"),
    task: undefined,
    agent: "other",
    purpose: { kind: "terminal", shell: true, context: { kind: "task", task: "project~task" } },
  }
  const unrelated: RunWindow = {
    ...shell,
    id: "unrelated-shell",
    purpose: { kind: "terminal", shell: true, context: { kind: "task", task: "project~other" } },
  }
  const h = fixture([shell, unrelated], {
    agentRunId: shell.id,
    agentScopeKey: "task:project~task",
  })
  await h.view.findByRole("textbox", { name: "task-shell input" })
  expect(h.view.queryByRole("textbox", { name: "unrelated-shell input" })).toBeNull()
})

test("an ended scoped shell returns to the shared launcher without restarting or inventing a native conversation", async () => {
  const shell: RunWindow = {
    ...record("ended-shell"),
    task: undefined,
    agent: "other",
    status: "stopped",
    canStart: true,
    purpose: { kind: "terminal", shell: true, context: { kind: "task", task: "project~task" } },
  }
  const h = fixture([shell], { agentRunId: shell.id, agentScopeKey: "task:project~task" })
  expect(await h.view.findByText("Session ended · work kept")).toBeDefined()
  expect(h.view.getByText("External session instructions fixture")).toBeDefined()
  expect(h.view.queryByRole("textbox", { name: "ended-shell input" })).toBeNull()
  expect(h.view.queryByRole("button", { name: "Continue previous session" })).toBeNull()
  expect(h.start).not.toHaveBeenCalled()
  expect(h.control).not.toHaveBeenCalled()
})

test.each([null, "missing", "helper"])(
  "explicit workspace selection %s never falls back to a task or helper",
  async (id) => {
    const helper = { ...record("helper"), purpose: { kind: "terminal" as const } }
    const h = fixture([helper, record("task-builder", true)], {
      agentRunId: id,
      agentScopeKey: "artifact:empty-address",
    })
    expect(await h.view.findByRole("tab", { name: CONVERSATION_TAB })).toBeDefined()
    expect(h.view.getByText("External session instructions fixture")).toBeDefined()
    expect(h.view.queryByRole("textbox", { name: /helper input|task-builder input/ })).toBeNull()
    expect(h.attach).not.toHaveBeenCalled()
    expect(h.start).not.toHaveBeenCalled()
  },
)

test("workflow control observation keeps its Dock menu; a Chat header that owns the session draws none", async () => {
  for (const keepSessionControls of [true, false]) {
    const reported: (TaskAgentControls | undefined)[] = []
    const h = fixture([record("planner-observed")], undefined, undefined, {
      keepSessionControls,
      onTaskControls: (controls) => {
        reported.push(controls)
      },
    })
    await h.view.findByRole("tab", { name: CONVERSATION_TAB })
    if (keepSessionControls) {
      const items = await menu(h.view)
      expect(items.queryByRole("menuitem", { name: "Interrupt" })).not.toBeNull()
      expect(items.queryByRole("menuitem", { name: "Stop session" })).not.toBeNull()
    } else {
      // The agent chip opens these rows: the window's own menu would only repeat them.
      expect(h.view.queryByRole("button", { name: "Agent controls" })).toBeNull()
      await rtl.waitFor(() => expect(reported.at(-1)?.session).toBeDefined())
      expect(reported.at(-1)?.session?.resumeLine).toBe("Synthetic resume")
    }
    h.view.unmount()
    localStorage.clear()
    sessionStorage.clear()
  }
})
