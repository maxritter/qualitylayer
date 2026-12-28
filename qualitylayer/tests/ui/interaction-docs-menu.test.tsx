import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { TaskSurfaceProps } from "../../src/ui/interaction/props.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { chooseFromMore } from "../helpers/taskMore.ts"
import { detail } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { TaskTopBar } = await import("../../src/ui/shell/TaskTopBar.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))
const props = (extra: Partial<TaskSurfaceProps> = {}) =>
  ({
    task: detail(),
    api: { cost: async () => null },
    tabs: [],
    onCopy: mock(() => {}),
    reload: mock(() => {}),
    ...extra,
  }) as TaskSurfaceProps

test("Delete preserves confirmation and changing tasks closes it", async () => {
  const remove = mock(async () => {})
  const deleted = mock(() => {})
  const p = props({
    task: detail({ archived: true }),
    api: { cost: async () => null, deleteTask: remove } as never,
    onDeleted: deleted,
  })
  const view = rtl.render(<TaskTopBar {...p} />)
  await chooseFromMore(rtl, view, "Delete…")
  expect(remove).not.toHaveBeenCalled()
  rtl.fireEvent.click(await view.findByRole("button", { name: "Delete task" }))
  await rtl.waitFor(() => expect(remove).toHaveBeenCalledWith(p.task.id))
  await rtl.waitFor(() => expect(deleted).toHaveBeenCalled())
  await chooseFromMore(rtl, view, "Delete…")
  await view.findByRole("dialog")
  view.rerender(<TaskTopBar {...p} task={detail({ id: "another~task" })} />)
  await rtl.waitFor(() => expect(view.queryByRole("dialog") === null).toBe(true))
})
test("deleting an active task archives it only after confirmation, before deletion", async () => {
  const calls: string[] = []
  const p = props({
    task: detail(),
    api: {
      cost: async () => null,
      archive: async () => {
        calls.push("archive")
      },
      deleteTask: async () => {
        if (calls[0] !== "archive") throw new Error("Only archived tasks can be deleted")
        calls.push("delete")
      },
    } as never,
  })
  const view = rtl.render(<TaskTopBar {...p} />)
  await chooseFromMore(rtl, view, "Delete…")
  expect(calls).toEqual([])
  rtl.fireEvent.click(await view.findByRole("button", { name: "Delete task" }))
  await rtl.waitFor(() => expect(calls).toEqual(["archive", "delete"]))
})

test("the row has no button for the cost or the folder, and the menu holds each once", async () => {
  const before = window.innerWidth
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 })
  try {
    const view = rtl.render(<TaskTopBar {...props()} />)
    expect(view.queryByRole("button", { name: "Share" })).toBeNull()
    expect(view.queryByRole("button", { name: "Cost" })).toBeNull()
    expect(view.queryByRole("button", { name: "Show task folder" })).toBeNull()
    rtl.fireEvent.click(view.getByRole("button", { name: "More" }))
    await view.findByRole("menu")
    expect(view.queryByRole("menuitem", { name: "Change task role" })).toBeNull()
    expect(view.getByRole("menuitem", { name: "Show task folder" })).toBeTruthy()
    expect(view.queryByRole("menuitem", { name: "Share" })).toBeNull()
    expect(view.getAllByRole("menuitem", { name: "What it cost" })).toHaveLength(1)
  } finally {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: before })
  }
})

// 13.0 removed the early exit (coverage.json, review-workspace note: "Stop checking and its accept
// panel are removed", Max, 7 November 2026): Verify runs to the end and Review opens finished.
test("Verify's header has no early exit, on the bar or in the menu", async () => {
  const before = window.innerWidth
  const p = props({
    task: detail({ stage: "verify" }),
    view: "verify",
    api: { cost: async () => null } as never,
  })
  try {
    for (const width of [1440, 390]) {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width })
      const view = rtl.render(<TaskTopBar {...p} />)
      expect(view.queryByRole("button", { name: /stop checking/i })).toBeNull()
      expect(view.queryByTestId("stop-checking")).toBeNull()
      const more = view.getByRole("button", { name: "More" })
      rtl.fireEvent.click(more)
      await view.findByRole("menu")
      expect(view.queryByRole("menuitem", { name: /stop checking/i })).toBeNull()
      expect(view.queryByRole("dialog")).toBeNull()
      view.unmount()
    }
  } finally {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: before })
  }
})

test("What it cost reads the cost of its own task", async () => {
  const cost = mock(() => new Promise(() => {}))
  const p = props({ api: { cost } as never })
  const view = rtl.render(<TaskTopBar {...p} />)
  await chooseFromMore(rtl, view, "What it cost")
  expect(await view.findByRole("dialog", { name: "What it cost" })).toBeTruthy()
  await rtl.waitFor(() => expect(cost).toHaveBeenCalledWith(p.task.id))
})
