import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { TaskDetail } from "../../src/ui/api.ts"
import type { TaskSurfaceProps } from "../../src/ui/interaction/props.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { detail } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { TaskTopBar } = await import("../../src/ui/shell/TaskTopBar.tsx")
const { closeCode, useOpenedCode } = await import("../../src/ui/review-workspace/open.ts")

afterEach(() => {
  rtl.cleanup()
  closeCode()
})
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
  const opened = useOpenedCode(task.id)
  if (opened !== null) open(opened.file)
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
  return <TaskTopBar {...props} />
}

for (const stage of ["plan", "implement", "verify", "shipped"] as const)
  test(`${stage}: the rows show no code while the task changed nothing, and read or advance nothing`, async () => {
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
    expect(view.queryByRole("button", { name: /^Code/ })).toBeNull()
    expect(open).not.toHaveBeenCalled()
    expect(changes).not.toHaveBeenCalled()
    expect(task.stage).toBe(stage)
    expect(view.queryByRole("button", { name: /Finish code review|Ship/ })).toBeNull()
  })

test("an unknown branch and archived task offer no branch to copy", async () => {
  const task = detail({ branch: null, archived: true })
  const view = rtl.render(<Header task={task} api={{}} />)
  rtl.fireEvent.click(await view.findByRole("button", { name: "More" }))
  await rtl.screen.findByRole("menuitem", { name: "Restore" })
  expect(rtl.screen.queryByRole("menuitem", { name: /Copy branch name/ })).toBeNull()
})
