import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { TaskSurfaceProps } from "../../src/ui/interaction/props.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { detail } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { TaskTopBar } = await import("../../src/ui/shell/TaskTopBar.tsx")
const { Toaster } = await import("sonner")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const surface = (task = detail({ branch: "feat/usage-billing" }), api: object = {}) =>
  ({
    task,
    api: { cost: async () => null, ...api },
    tabs: [],
    onCopy: mock(() => {}),
    reload: mock(() => {}),
  }) as unknown as TaskSurfaceProps

const openMore = (view: ReturnType<typeof rtl.render>) =>
  rtl.fireEvent.click(view.getByRole("button", { name: "More" }))

const rowsOf = async (view: ReturnType<typeof rtl.render>) =>
  (await view.findAllByRole("menuitem")).map((item) => item.textContent?.trim())

test("everything looked up now and then is one row of the menu; Delete stands last and in red", async () => {
  const view = rtl.render(
    <TaskTopBar {...surface(detail({ stage: "implement", branch: "main" }))} />,
  )
  openMore(view)
  expect(await rowsOf(view)).toEqual([
    "Copy branch namemain",
    "FactoryClassic",
    "What it cost",
    "Show task folder",
    "Archive",
    "Delete…",
  ])
  const items = view.getAllByRole("menuitem")
  expect(items.at(-1)?.getAttribute("data-variant")).toBe("destructive")
})

test("the menu copies the branch and keeps Delete behind its confirmation", async () => {
  const p = surface(detail({ stage: "implement", branch: "feat/x" }))
  const view = rtl.render(<TaskTopBar {...p} />)
  openMore(view)
  rtl.fireEvent.click(await view.findByRole("menuitem", { name: /^Copy branch name/ }))
  expect(p.onCopy).toHaveBeenCalledWith("feat/x", "Copied the branch name")
  openMore(view)
  rtl.fireEvent.click(await view.findByRole("menuitem", { name: "Delete…" }))
  expect(await view.findByRole("dialog", { name: `Delete “${detail().title}”?` })).toBeTruthy()
})

test("the cost stands beside its row once it is known", async () => {
  const cost = {
    steps: [],
    helpers: [],
    checks: null,
    note: "",
    missing: 0,
    total: { ms: 1, usd: 3.9, all: 10 },
  }
  const view = rtl.render(<TaskTopBar {...surface()} cost={cost as never} />)
  expect(view.container.textContent).not.toContain("$")
  openMore(view)
  expect(await rowsOf(view)).toContain("What it cost$3.90")
})

// 13.0 removed the early exit with its accept panel (app-model coverage.json, review-workspace
// note, Max, 7 November 2026): Verify runs to the end and turns to the person finished.
test("Verify has its menu and no early-exit button", () => {
  const p = { ...surface(detail({ stage: "verify", branch: "main" })), view: "verify" }
  const view = rtl.render(<TaskTopBar {...p} />)
  expect(view.getByRole("button", { name: "More" })).toBeTruthy()
  expect(view.queryByRole("button", { name: /stop checking/i })).toBeNull()
  expect(view.queryByTestId("stop-checking")).toBeNull()
  expect(view.queryByRole("dialog")).toBeNull()
})

test("no stage offers a Stop checking and review button", () => {
  for (const stage of ["plan", "implement", "verify"] as const) {
    const view = rtl.render(<TaskTopBar {...{ ...surface(detail({ stage })), view: stage }} />)
    expect(view.queryByRole("button", { name: /stop checking/i })).toBeNull()
    view.unmount()
  }
})

test("the row has no lone copy icon: the branch is copied from the menu", () => {
  const view = rtl.render(<TaskTopBar {...surface()} />)
  expect(view.queryByRole("button", { name: "Copy branch name" })).toBeNull()
  expect(view.queryByLabelText("Copy branch name")).toBeNull()
})

test("the menu guesses no branch for a task without one", async () => {
  const view = rtl.render(<TaskTopBar {...surface(detail({ branch: undefined }))} />)
  openMore(view)
  await view.findByRole("menuitem", { name: "Show task folder" })
  expect(view.queryByRole("menuitem", { name: /Copy branch name/ })).toBeNull()
})

test("Show task folder opens the task's own folder", async () => {
  const openFile = mock(async () => {})
  const p = surface(detail(), { openFile })
  const view = rtl.render(<TaskTopBar {...p} />)
  openMore(view)
  rtl.fireEvent.click(await view.findByRole("menuitem", { name: "Show task folder" }))
  await rtl.waitFor(() => expect(openFile).toHaveBeenCalledWith(p.task.id, ".", "folder"))
})

test("a folder that cannot be shown says why and keeps the menu closed", async () => {
  const openFile = mock(async () => {
    throw new Error("The system opener could not be started.")
  })
  const view = rtl.render(
    <>
      <Toaster />
      <TaskTopBar {...surface(detail(), { openFile })} />
    </>,
  )
  openMore(view)
  rtl.fireEvent.click(await view.findByRole("menuitem", { name: "Show task folder" }))
  expect(await view.findByText("The system opener could not be started.")).toBeTruthy()
  expect(view.queryByRole("menu")).toBeNull()
})

test("Archive archives and leaves the task", async () => {
  const archive = mock(async () => ({ archived: true }))
  const onDeleted = mock(() => {})
  const p = { ...surface(detail(), { archive }), onDeleted } as TaskSurfaceProps
  const view = rtl.render(<TaskTopBar {...p} />)
  openMore(view)
  rtl.fireEvent.click(await view.findByRole("menuitem", { name: "Archive" }))
  await rtl.waitFor(() => expect(archive).toHaveBeenCalledWith(p.task.id, true))
  await rtl.waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1))
  expect(p.reload).toHaveBeenCalled()
})

test("an archived task offers Restore, which stays on the task", async () => {
  const archive = mock(async () => ({ archived: false }))
  const onDeleted = mock(() => {})
  const p = { ...surface(detail({ archived: true }), { archive }), onDeleted } as TaskSurfaceProps
  const view = rtl.render(<TaskTopBar {...p} />)
  openMore(view)
  await view.findByRole("menuitem", { name: "Restore" })
  expect(view.queryByRole("menuitem", { name: "Archive" })).toBeNull()
  rtl.fireEvent.click(view.getByRole("menuitem", { name: "Restore" }))
  await rtl.waitFor(() => expect(archive).toHaveBeenCalledWith(p.task.id, false))
  expect(onDeleted).not.toHaveBeenCalled()
  expect(view.queryByRole("button", { name: "Share" })).toBeNull()
})

test("a pending Archive disables mutation controls and submits only once", async () => {
  let finish: (() => void) | undefined
  const archive = mock(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      }),
  )
  const view = rtl.render(<TaskTopBar {...surface(detail(), { archive })} />)
  openMore(view)
  rtl.fireEvent.click(await view.findByRole("menuitem", { name: /^Archive$/ }))
  expect(archive).toHaveBeenCalledTimes(1)
  openMore(view)
  const item = await view.findByRole("menuitem", { name: /^Archive$/ })
  await rtl.waitFor(() => expect(item.getAttribute("aria-disabled")).toBe("true"))
  rtl.fireEvent.click(item)
  expect(archive).toHaveBeenCalledTimes(1)
  await rtl.act(async () => finish?.())
  await rtl.waitFor(() => expect(item.getAttribute("aria-disabled")).not.toBe("true"))
})

test("Delete asks first; confirming the dialog deletes the task", async () => {
  const deleteTask = mock(async () => ({ plan: null }))
  const archive = mock(async () => ({ archived: true }))
  const onDeleted = mock(() => {})
  const p = { ...surface(detail(), { deleteTask, archive }), onDeleted } as TaskSurfaceProps
  const view = rtl.render(<TaskTopBar {...p} />)
  openMore(view)
  rtl.fireEvent.click(await view.findByRole("menuitem", { name: "Delete…" }))
  const dialog = await view.findByRole("dialog", { name: `Delete “${detail().title}”?` })
  expect(dialog.textContent).toContain(p.task.projectName || p.task.project)
  expect(deleteTask).not.toHaveBeenCalled()
  rtl.fireEvent.click(rtl.within(dialog).getByRole("button", { name: "Cancel" }))
  await rtl.waitFor(() => expect(view.queryByRole("dialog")).toBeNull())
  expect(deleteTask).not.toHaveBeenCalled()
  openMore(view)
  rtl.fireEvent.click(await view.findByRole("menuitem", { name: "Delete…" }))
  rtl.fireEvent.click(await view.findByRole("button", { name: "Delete task" }))
  await rtl.waitFor(() => expect(deleteTask).toHaveBeenCalledWith(p.task.id))
  await rtl.waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1))
})

test("the menu opens from the keyboard and Escape gives focus back to More", async () => {
  const view = rtl.render(<TaskTopBar {...surface(detail({ stage: "implement" }))} />)
  const more = view.getByRole("button", { name: "More" })
  more.focus()
  rtl.fireEvent.keyDown(more, { key: "ArrowDown" })
  const [first] = await view.findAllByRole("menuitem")
  rtl.fireEvent.keyDown(first as HTMLElement, { key: "Escape" })
  await rtl.waitFor(() => expect(view.queryByRole("menu") === null).toBe(true))
  expect(document.activeElement).toBe(more)
})
