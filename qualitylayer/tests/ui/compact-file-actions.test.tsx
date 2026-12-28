import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { FilesTab } = await import("../../src/ui/docs/FilesTab.tsx")
const { FileActions } = await import("../../src/ui/sidebar/FileActions.tsx")
const { demoTask } = await import("../../src/ui/demo/task/index.ts")
const { setDocumentFullSize, setDocumentRecord } = await import("../../src/ui/docs/mode.ts")
const { Toaster } = await import("sonner")

afterEach(() => {
  rtl.cleanup()
  setDocumentFullSize(false)
  setDocumentRecord(null)
})
afterAll(() => unmountDom(rtl))

test("selected document actions share the row, copy the exact path and keep native failures visible", async () => {
  const task = demoTask("plan-approve")
  const copy = mock()
  const openFile = mock(async (_id: string, _name: string, how: string) => {
    if (how === "reveal") throw new Error("File manager unavailable")
    return undefined
  })
  const onOpen = mock()
  const view = rtl.render(
    <>
      <FilesTab
        task={task}
        view="01-plan.md"
        onOpen={onOpen}
        api={{ openFile, taskArtifacts: mock(async () => null as never) }}
        onCopy={copy}
      />
      <Toaster />
    </>,
  )
  const row = view.container.querySelector('[data-file="01-plan.md"]') as HTMLElement
  const actions = rtl.within(row)
  expect(row.textContent).not.toContain(task.dir)
  expect(row.querySelector(".ir-file-path")).toBeNull()
  expect(row.querySelector("button button")).toBeNull()
  expect(actions.getByRole("button", { name: /Plan 01-plan.md/ }).title).toBe(
    `${task.dir}/01-plan.md`,
  )
  rtl.fireEvent.click(actions.getByRole("button", { name: "Copy path" }))
  expect(copy).toHaveBeenCalledWith(`${task.dir}/01-plan.md`, "Copied the path")
  rtl.fireEvent.click(actions.getByRole("button", { name: "Open file" }))
  await rtl.waitFor(() => expect(openFile).toHaveBeenCalledWith(task.id, "01-plan.md", "open"))
  rtl.fireEvent.click(actions.getByRole("button", { name: /Show in/ }))
  await rtl.waitFor(() => expect(openFile).toHaveBeenCalledWith(task.id, "01-plan.md", "reveal"))
  expect(await view.findByText("File manager unavailable")).toBeTruthy()
  expect(onOpen).not.toHaveBeenCalled()
})

test.each([
  ["MacIntel", "Show in Finder"],
  ["Win32", "Show in File Explorer"],
  ["Linux x86_64", "Show in folder"],
])("%s has familiar folder labels, including disabled missing files", (platform, label) => {
  const original = Object.getOwnPropertyDescriptor(navigator, "platform")
  Object.defineProperty(navigator, "platform", { configurable: true, value: platform })
  try {
    const task = demoTask("plan-approve")
    const file = { name: "01-plan.md", exists: false }
    const openFile = mock(async () => undefined)
    const copy = mock()
    const view = rtl.render(
      <FileActions detail={task} file={file} api={{ openFile }} onCopy={copy} />,
    )
    expect((view.getByRole("button", { name: label }) as HTMLButtonElement).disabled).toBe(true)
    expect((view.getByRole("button", { name: "Open file" }) as HTMLButtonElement).disabled).toBe(
      true,
    )
    rtl.fireEvent.click(view.getByRole("button", { name: "Copy path" }))
    expect(copy).toHaveBeenCalledWith(`${task.dir}/01-plan.md`, "Copied the path")
    expect(openFile).not.toHaveBeenCalled()
  } finally {
    if (original) Object.defineProperty(navigator, "platform", original)
    else Reflect.deleteProperty(navigator, "platform")
  }
})

test("long document names retain their complete identity and exact Windows path", () => {
  const name = "01-plan-with-a-long-document-name.md"
  const task = demoTask("plan-approve")
  task.dir = "C:\\workspace\\project\\docs\\plans\\billing"
  task.files = task.files.map((file) => (file.role === "plan" ? { ...file, name } : file))
  const copy = mock()
  const open = mock()
  const view = rtl.render(
    <FilesTab
      task={task}
      view={name}
      onOpen={open}
      onCopy={copy}
      api={{
        openFile: mock(async () => undefined),
        taskArtifacts: mock(async () => null as never),
      }}
    />,
  )
  const row = rtl.within(view.getByTestId("selected-file-path"))
  const identity = row.getByRole("button", { name: `Plan ${name}` })
  expect(identity.title).toBe(`${task.dir}\\${name}`)
  rtl.fireEvent.click(row.getByRole("button", { name: "Copy path" }))
  expect(copy).toHaveBeenCalledWith(`${task.dir}\\${name}`, "Copied the path")
  rtl.fireEvent.click(identity)
  expect(open).toHaveBeenCalledWith(name)
})
