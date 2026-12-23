import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { TaskDetail } from "../../src/ui/api.ts"
import type { TaskSurfaceProps } from "../../src/ui/interaction/props.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { detail } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { TaskTopBar } = await import("../../src/ui/shell/TaskTopBar.tsx")
const { useReviewWorkspaceOpener } = await import("../../src/ui/review-workspace/open.ts")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

function Header({
  task,
  api,
  open = () => {},
}: {
  task: TaskDetail
  api: object
  open?: (file: string | null) => void
}) {
  useReviewWorkspaceOpener(task.id, open)
  const props = {
    task,
    api: { cost: async () => null, ...api },
    tabs: [],
    view: task.stage,
    live: { busy: false },
    onCopy: () => {},
    reload: () => {},
    onOpen: () => {},
  } as unknown as TaskSurfaceProps
  return (
    <TaskTopBar {...props}>
      <div className="q-head" data-testid="task-head">
        <div className="min-w-0 flex-1">
          <h1 className="q-title">{task.title}</h1>
        </div>
        <div className="q-tools" />
      </div>
    </TaskTopBar>
  )
}

for (const stage of ["plan", "implement", "verify", "shipped"] as const)
  test(`${stage}: the workflow header leaves Changes in Files without reading or advancing`, async () => {
    const task = detail({
      stage,
      id: "task-one",
      branch: "main",
      changedFiles: ["unrelated-checkout.ts"],
    })
    const changes = mock(async () => {
      throw new Error("Header must not read the checkout")
    })
    const open = mock((_file: string | null) => {})
    const view = rtl.render(<Header task={task} api={{ changes }} open={open} />)
    await view.findByRole("button", { name: "More" })
    expect(view.queryByRole("button", { name: /^View changes/ })).toBeNull()
    expect(view.queryByTestId("task-branch")).toBeNull()
    expect(open).not.toHaveBeenCalled()
    expect(changes).not.toHaveBeenCalled()
    expect(task.stage).toBe(stage)
    expect(view.queryByRole("button", { name: /Finish code review|Ship/ })).toBeNull()
  })

test("an unknown branch and archived task have no copy icon in the header and keep Changes in Files", async () => {
  const task = detail({ branch: null, archived: true })
  const open = mock((_file: string | null) => {})
  const view = rtl.render(<Header task={task} api={{}} open={open} />)
  await view.findByRole("button", { name: "More" })
  expect(view.queryByRole("button", { name: "Copy branch name" })).toBeNull()
  expect(view.queryByRole("button", { name: /^View changes/ })).toBeNull()
  expect(open).not.toHaveBeenCalled()
})
