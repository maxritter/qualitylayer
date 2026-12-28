import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { ReactNode } from "react"
import type { TaskSurfaceProps } from "../../src/ui/interaction/props.ts"
import type { RunAdapter, RunWindow } from "../../src/ui/run-context.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { chooseFromMore } from "../helpers/taskMore.ts"
import { detail, summary } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { TaskActions } = await import("../../src/ui/shell/TaskActions.tsx")
const { useTaskPointMenu } = await import("../../src/ui/TaskPointMenu.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

test.each(["archive", "delete"] as const)(
  "header %s leaves the task only after the mutation succeeds",
  async (action) => {
    const task = detail()
    let finish: (() => void) | undefined
    const api = {
      archive: mock(async () => {
        if (action === "archive")
          await new Promise<void>((resolve) => {
            finish = resolve
          })
        return { archived: true }
      }),
      deleteTask: mock(async () => {
        await new Promise<void>((resolve) => {
          finish = resolve
        })
        return { plan: null }
      }),
    }
    const removed = mock(() => {})
    const reload = mock(() => {})
    const view = rtl.render(
      <TaskActions
        {...({
          task,
          api,
          reload,
          version: 0,
          onCopy: () => {},
          onDeleted: removed,
        } as unknown as TaskSurfaceProps)}
        cost={null}
      />,
    )
    await chooseFromMore(rtl, view, action === "archive" ? "Archive" : "Delete…")
    if (action === "delete")
      rtl.fireEvent.click(await rtl.screen.findByRole("button", { name: "Delete task" }))
    await rtl.waitFor(() => expect(finish).toBeDefined())
    expect(removed).not.toHaveBeenCalled()
    await rtl.act(async () => finish?.())
    await rtl.waitFor(() => expect(removed).toHaveBeenCalledTimes(1))
    expect(reload).toHaveBeenCalled()
    expect(api.archive).toHaveBeenCalledWith(task.id, true)
    if (action === "delete") expect(api.deleteTask).toHaveBeenCalledWith(task.id)
  },
)

test("a failed deletion keeps its confirmation open and never leaves the task", async () => {
  const removed = mock(() => {})
  const api = {
    archive: mock(async () => ({})),
    deleteTask: mock(async () => {
      throw new Error("Try again")
    }),
  }
  const view = rtl.render(
    <TaskActions
      {...({
        task: detail(),
        api,
        reload: () => {},
        onCopy: () => {},
        onDeleted: removed,
      } as unknown as TaskSurfaceProps)}
      cost={null}
    />,
  )
  await chooseFromMore(rtl, view, "Delete…")
  rtl.fireEvent.click(await rtl.screen.findByRole("button", { name: "Delete task" }))
  await rtl.waitFor(() => expect(api.deleteTask).toHaveBeenCalledTimes(1))
  expect(removed).not.toHaveBeenCalled()
  expect(rtl.screen.getByRole("button", { name: "Delete task" })).toBeTruthy()
})

function Menu({ action, go }: { action: "archive" | "delete"; go: (route: unknown) => void }) {
  const task = summary({ id: "p~remove", title: "Selected task" })
  const menu = useTaskPointMenu({
    api: { archive: async () => ({ archived: true }), deleteTask: async () => ({ plan: null }) },
    route: { view: "task", id: task.id, doc: null },
    go,
    reload: () => {},
  })
  return (
    <>
      <button type="button" onContextMenu={(event) => menu.onTaskMenu(task, event)}>
        Selected task {action}
      </button>
      {menu.node}
    </>
  )
}

test.each(["archive", "delete"] as const)(
  "sidebar %s returns the selected task to Home",
  async (action) => {
    const go = mock((_route: unknown) => {})
    const view = rtl.render(<Menu action={action} go={go} />)
    rtl.fireEvent.contextMenu(view.getByRole("button", { name: `Selected task ${action}` }))
    rtl.fireEvent.click(
      await rtl.screen.findByRole("menuitem", {
        name: action === "archive" ? "Archive" : "Delete…",
      }),
    )
    if (action === "delete")
      rtl.fireEvent.click(await rtl.screen.findByRole("button", { name: "Delete" }))
    await rtl.waitFor(() => expect(go).toHaveBeenCalledWith({ view: "home" }))
  },
)

function runningWindow(taskId: string, status: RunWindow["status"] = "running"): RunWindow {
  return {
    id: `run-${taskId}`,
    generation: 1,
    agent: "opencode",
    cwd: "/repo",
    status,
    startedAt: "2026-12-05T08:00:00.000Z",
    updatedAt: "2026-12-05T08:00:00.000Z",
    idempotencyKey: `key-${taskId}`,
    startPhase: "ready",
    purpose: { kind: "task", task: taskId },
    task: taskId,
    title: "Selected task",
    resumeLine: "",
  }
}

function withRuns(runs: RunWindow[], children: ReactNode) {
  let current = runs
  const list = mock(async () => current)
  const adapter: RunAdapter = {
    list,
    start: mock(async () => {
      throw new Error("unused")
    }),
    control: mock(async () => undefined),
    attach: mock(() => {
      throw new Error("unused")
    }),
  }
  return {
    list,
    setRuns: (next: RunWindow[]) => {
      current = next
    },
    node: <RunProvider adapter={adapter}>{children}</RunProvider>,
  }
}

test("header archive on a running workflow task confirms Stop and archive, and shows inline error on failure", async () => {
  const task = detail()
  let shouldFail = true
  const api = {
    archive: mock(async () => {
      if (shouldFail) throw new Error("Session could not be stopped")
      return { archived: true }
    }),
    deleteTask: mock(async () => ({ plan: null })),
  }
  const removed = mock(() => {})
  const reload = mock(() => {})
  const wrapped = withRuns(
    [runningWindow(task.id)],
    <TaskActions
      {...({
        task,
        api,
        reload,
        version: 0,
        onCopy: () => {},
        onDeleted: removed,
      } as unknown as TaskSurfaceProps)}
      cost={null}
    />,
  )
  const view = rtl.render(wrapped.node)
  await rtl.waitFor(() => expect(wrapped.list).toHaveBeenCalledTimes(1))

  await chooseFromMore(rtl, view, "Archive")
  expect(api.archive).not.toHaveBeenCalled()
  expect(await rtl.screen.findByText("Stop and archive?")).toBeTruthy()

  // Keep working dismisses without archiving.
  rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Keep working" }))
  await rtl.waitFor(() => expect(rtl.screen.queryByText("Stop and archive?")).toBeNull())
  expect(api.archive).not.toHaveBeenCalled()

  // Failed stop keeps the dialog open with an alert.
  await chooseFromMore(rtl, view, "Archive")
  rtl.fireEvent.click(await rtl.screen.findByRole("button", { name: "Stop and archive" }))
  expect((await rtl.screen.findByRole("alert")).textContent).toContain(
    "Session could not be stopped",
  )
  expect(removed).not.toHaveBeenCalled()

  // Succeeding stop closes the dialog, refreshes runs, and leaves the task.
  shouldFail = false
  wrapped.setRuns([])
  rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Stop and archive" }))
  await rtl.waitFor(() => expect(removed).toHaveBeenCalledTimes(1))
  expect(api.archive).toHaveBeenCalledWith(task.id, true)
  expect(reload).toHaveBeenCalled()
  expect(wrapped.list.mock.calls.length).toBeGreaterThanOrEqual(2)
})

test("sidebar archive on a running workflow task confirms Stop and archive before archiving", async () => {
  const go = mock((_route: unknown) => {})
  const archive = mock(async () => ({ archived: true }))
  function RunningMenu() {
    const task = summary({ id: "p~live-sidebar", title: "Live sidebar task" })
    const menu = useTaskPointMenu({
      api: { archive, deleteTask: async () => ({ plan: null }) },
      route: { view: "task", id: task.id, doc: null },
      go,
      reload: () => {},
    })
    return (
      <>
        <button type="button" onContextMenu={(event) => menu.onTaskMenu(task, event)}>
          Live sidebar task
        </button>
        {menu.node}
      </>
    )
  }
  const wrapped = withRuns([runningWindow("p~live-sidebar")], <RunningMenu />)
  const view = rtl.render(wrapped.node)
  await rtl.waitFor(() => expect(wrapped.list).toHaveBeenCalledTimes(1))

  rtl.fireEvent.contextMenu(view.getByRole("button", { name: "Live sidebar task" }))
  rtl.fireEvent.click(await rtl.screen.findByRole("menuitem", { name: "Archive" }))
  expect(archive).not.toHaveBeenCalled()
  expect(await rtl.screen.findByText("Stop and archive?")).toBeTruthy()

  wrapped.setRuns([])
  rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Stop and archive" }))
  await rtl.waitFor(() => expect(archive).toHaveBeenCalledWith("p~live-sidebar", true))
  await rtl.waitFor(() => expect(go).toHaveBeenCalledWith({ view: "home" }))
  expect(wrapped.list.mock.calls.length).toBeGreaterThanOrEqual(2)
})
