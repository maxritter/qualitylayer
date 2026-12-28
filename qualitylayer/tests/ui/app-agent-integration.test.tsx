import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { DEMO_TASK_ID } from "../../src/ui/demo/identity.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { pickPageByTitle } from "../helpers/pagePickerDom.ts"

const rtl = await mountDom()
const { App } = await import("../../src/ui/App.tsx")
const { createDemoApi } = await import("../../src/ui/demo/api.ts")
const { createDemoRunAdapter } = await import("../../src/ui/demo/agent-window.ts")
const { resetTurnProjection } = await import("../../src/ui/turn/projection.ts")
const { buildRunForTask } = await import("../../src/ui/runs-api.ts")

import type { RunAdapter, RunWindow } from "../../src/ui/run-context.tsx"
import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"

const originalRect = HTMLElement.prototype.getBoundingClientRect
HTMLElement.prototype.getBoundingClientRect = function () {
  return this.classList.contains("rs-body") || this.classList.contains("ds-side-body")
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
  resetTurnProjection()
  for (const key of [
    "qualitylayer-route",
    "qualitylayer-nav",
    "qualitylayer-rail",
    "qualitylayer-terminal-layout",
    "qualitylayer-terminal-visibility-v1",
    "qualitylayer-terminal-handovers-v1",
    "qualitylayer-artifact-side",
    "qualitylayer-workspace",
  ])
    localStorage.removeItem(key)
  window.history.replaceState(null, "", "/")
})
afterAll(() => {
  HTMLElement.prototype.getBoundingClientRect = originalRect
  unmountDom(rtl)
})

function record(id: string, purpose: RunWindow["purpose"], task?: string): RunWindow {
  return {
    id,
    agent: "codex",
    purpose,
    ...(task ? { task } : {}),
    title: id,
    cwd: "/fixture",
    resumeLine: "codex resume fixture",
    generation: 1,
    status: "running",
    startPhase: "ready",
    startedAt: "2026-10-16T11:00:00Z",
    updatedAt: "2026-10-16T11:00:00Z",
    idempotencyKey: id,
    nativeSession: id,
    firstPromptAt: "2026-10-16T11:00:01Z",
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
function adapter(rows: RunWindow[]) {
  const demo = createDemoRunAdapter()
  const start = mock(demo.start),
    control = mock(demo.control)
  const attached: string[] = []
  const attach: RunAdapter["attach"] = (run) => {
    attached.push(run.id)
    return {
      mount: async () => {},
      write: () => {},
      onInput: () => () => {},
      resize: () => {},
      focus: () => {},
      dispose: () => {},
      setTheme: () => {},
    }
  }
  return {
    start,
    control,
    attached,
    value: {
      ...demo,
      list: async () => rows,
      start,
      control,
      attach,
      support: () => ({ supported: true, canStart: true, canConfigure: true }),
    },
  }
}
async function navigate(hash: string) {
  await rtl.act(async () => {
    window.location.hash = hash
    window.dispatchEvent(new HashChangeEvent("hashchange"))
  })
}

test("detail entry keeps the list choice and shows the task rail; Agent close stays closed and overview exposes no old terminal UI", async () => {
  window.history.replaceState(null, "", `/#/task/${DEMO_TASK_ID}/01-plan.md`)
  const world = createDemoApi(undefined, "plan", {}, "plan-approve")
  const planning = record(
    "exact-planning",
    { kind: "task", task: DEMO_TASK_ID, phase: "planning" },
    DEMO_TASK_ID,
  )
  const foreign = record("foreign", { kind: "task", task: "different" }, "different")
  const runs = adapter([foreign, planning])
  const view = rtl.render(<App api={world.api} events={false} runAdapter={runs.value} />)
  const agent = await view.findByRole("tab", { name: CONVERSATION_TAB })
  // Opening a task no longer collapses the list: the choice stays the person's. Untouched at this width, the
  // task page keeps the right sidebar's slot and shows the task rail.
  expect(localStorage.getItem("qualitylayer-nav")).toBeNull()
  expect(view.getByTestId("task-rail")).toBeTruthy()
  expect(view.queryByTestId("top-bar")).toBeNull()
  expect(view.getAllByRole("heading", { name: "Usage-based billing" })).toHaveLength(1)
  rtl.fireEvent.click(agent)
  await rtl.waitFor(() => expect(runs.attached).toContain("exact-planning"))
  expect(runs.attached).not.toContain("foreign")
  rtl.fireEvent.click(view.getByTestId("sidebar-button"))
  expect(view.getByTestId("task-view").dataset.rail).toBe("closed")
  await rtl.act(async () => {})
  expect(view.getByTestId("task-view").dataset.rail).toBe("closed")
  expect(view.queryByRole("tablist", { name: "Terminal sessions" })).toBeNull()
  rtl.fireEvent.click(view.getByTestId("sidebar-button"))
  expect(view.getByRole("tab", { name: CONVERSATION_TAB }).getAttribute("aria-selected")).toBe(
    "true",
  )
  await navigate("#/settings/workflow")
  // The legacy Workflow link lands on its v16 section.
  await view.findByRole("heading", { level: 1, name: "General" })
  expect(localStorage.getItem("qualitylayer-rail")).toBe("closed")
  expect(view.queryByRole("tablist", { name: "Terminal sessions" })).toBeNull()
  expect(view.queryByRole("button", { name: "New terminal" })).toBeNull()
  expect(view.queryAllByTestId("agent-window").every((window) => window.hidden)).toBe(true)
  expect(runs.start).not.toHaveBeenCalled()
  expect(runs.control).not.toHaveBeenCalled()
})

test("an explicit existing-task planning launch never creates a new task or inherits build intent", async () => {
  window.history.replaceState(null, "", `/#/task/${DEMO_TASK_ID}/01-plan.md`)
  const world = createDemoApi(undefined, "plan", {}, "plan-q")
  const runs = adapter([])
  const view = rtl.render(<App api={world.api} events={false} runAdapter={runs.value} />)
  rtl.fireEvent.click(await view.findByRole("tab", { name: CONVERSATION_TAB }))
  const launch = await view.findByTestId("task-agent-launch")
  await rtl.waitFor(() =>
    expect(
      (rtl.within(launch).getByRole("button", { name: "Start here" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  )
  expect(runs.start).not.toHaveBeenCalled()
  rtl.fireEvent.click(rtl.within(launch).getByRole("button", { name: "Start here" }))
  await rtl.waitFor(() => expect(runs.start).toHaveBeenCalledTimes(1))
  expect(runs.start.mock.calls[0]?.[0]).toMatchObject({
    purpose: { kind: "task", task: DEMO_TASK_ID, phase: "planning" },
    works: "checkout",
  })
  expect(runs.start.mock.calls[0]?.[0].settings).not.toHaveProperty("perm")
  expect(
    buildRunForTask(
      record("planning", { kind: "task", task: DEMO_TASK_ID, phase: "planning" }, DEMO_TASK_ID),
      DEMO_TASK_ID,
    ),
  ).toBe(false)
})

test("an artifact binds the exact selected page and keeps its live lead ahead of a failed attempt or foreign page", async () => {
  const world = createDemoApi()
  const overview = await world.api.artifactsOverview()
  const owner = overview.projects.find((project) => project.personal.length > 0)
  const artifact = owner?.personal[0]
  if (!owner || !artifact) throw new Error("Personal artifact fixture missing")
  window.history.replaceState(
    null,
    "",
    `/#/artifact/${encodeURIComponent(owner.id)}/${encodeURIComponent(artifact.file)}`,
  )
  const purpose = {
    kind: "artifact" as const,
    scope: "project" as const,
    id: owner.id,
    file: artifact.file,
    revision: "fixture-revision",
    request: "Refine the fixture labels",
  }
  const live = record("exact-artifact-lead", purpose)
  const failed = {
    ...record("failed-attempt", purpose),
    status: "failed" as const,
    startedAt: "2026-10-16T12:00:00Z",
    error: "Another lead owns this artifact",
  }
  const foreign = record("other-page", { ...purpose, file: "docs/artifacts/different.html" })
  const runs = adapter([foreign, failed, live])
  const feedback: import("../../src/ui/artifact/feedback-api.ts").ArtifactFeedbackApi = {
    read: async () => ({ threads: [], capabilities: { team: false } }),
    context: async () => ({ revision: "fixture-revision", prompt: "Synthetic artifact source" }),
    post: async () => {
      throw new Error("No feedback is sent in this scope test")
    },
    state: async () => {
      throw new Error("No feedback is changed in this scope test")
    },
    attachment: () => "/fixture.png",
  }
  const view = rtl.render(
    <App api={world.api} events={false} runAdapter={runs.value} artifactFeedbackApi={feedback} />,
  )
  expect((await view.findByTestId("artifact-shell")).dataset.side).toBe("closed")
  rtl.fireEvent.click(await view.findByRole("button", { name: /Show the agent and files/ }))
  rtl.fireEvent.click(await view.findByRole("tab", { name: CONVERSATION_TAB }))
  await rtl.waitFor(() => expect(runs.attached).toContain("exact-artifact-lead"))
  expect(runs.attached).not.toContain("failed-attempt")
  expect(runs.attached).not.toContain("other-page")
  expect(runs.start).not.toHaveBeenCalled()
  expect(runs.control).not.toHaveBeenCalled()
})

test("a task artifact keeps its task agent across canvas pages instead of selecting an artifact iteration agent", async () => {
  const world = createDemoApi()
  const pageRead = mock(world.api.artifactPage)
  const drafts = await world.api.taskArtifacts("tokens")
  const artifact = drafts.task[0]
  const second = artifact?.pages?.[1]
  if (!artifact || !second) throw new Error("Multi-page task draft fixture missing")
  window.history.replaceState(null, "", `/#/task/tokens/${encodeURIComponent(artifact.file)}`)
  const purpose = {
    kind: "artifact" as const,
    scope: "task" as const,
    id: "tokens",
    file: artifact.file,
    revision: "fixture",
    request: "Refine labels",
  }
  const runs = adapter([
    record("workflow-lead", { kind: "task", task: "tokens" }, "tokens"),
    record("draft-first", purpose, "tokens"),
    record("draft-second", { ...purpose, file: second.file }, "tokens"),
  ])
  const view = rtl.render(
    <App api={{ ...world.api, artifactPage: pageRead }} events={false} runAdapter={runs.value} />,
  )
  await view.findByTestId("task-view")
  expect(view.getByTestId("task-view").dataset.rail).toBe("closed")
  // The page has been read: its tools stand in the row.
  await view.findByRole("group", { name: "Zoom" })
  rtl.fireEvent.click(await view.findByTestId("sidebar-button"))
  await view.findByRole("tab", { name: "Files" })
  expect(view.queryByRole("tab", { name: /^Feedback/ })).toBeNull()
  rtl.fireEvent.click(await view.findByRole("tab", { name: CONVERSATION_TAB }))
  await rtl.waitFor(() => expect(runs.attached).toContain("workflow-lead"))
  expect(runs.attached).not.toContain("draft-first")
  await pickPageByTitle(rtl, view, second.title)
  await rtl.waitFor(() =>
    expect(pageRead.mock.calls.some((call) => call[1] === second.file)).toBe(true),
  )
  await rtl.act(async () => {
    await Promise.resolve()
  })
  await rtl.waitFor(() => expect(runs.attached).toContain("workflow-lead"))
  expect(runs.attached).not.toContain("draft-second")
  expect(runs.start).not.toHaveBeenCalled()
  expect(runs.control).not.toHaveBeenCalled()
})
