import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { type DocRole, taskFiles } from "../../src/core/docs/names.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { detail } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { FilesTab } = await import("../../src/ui/docs/FilesTab.tsx")
const { setDocumentFullSize, setDocumentRecord, useDocumentFullSize, useDocumentRecord } =
  await import("../../src/ui/docs/mode.ts")
afterEach(() => {
  rtl.cleanup()
  setDocumentFullSize(false)
  setDocumentRecord(null)
})
afterAll(() => unmountDom(rtl))

function fixture(type: "feature" | "bugfix" = "feature") {
  const present = new Set<DocRole>(["plan"])
  return detail({
    stage: "plan",
    type,
    files: taskFiles("fixture", "task", type, (role) => present.has(role)),
  })
}

test("an earlier task's files say their names once, in the column that has the room", () => {
  const docs = [
    { name: "01-discuss.md", label: "Discuss", exists: true },
    { name: "03-plan.md", label: "03-plan.md", exists: true },
  ]
  const task = detail({ stage: "shipped", earlier: true, files: [], docs: docs as never })
  const view = rtl.render(<FilesTab task={task} view="" onOpen={mock()} artifacts={null} />)
  const named = view.getByRole("button", { name: "Discuss 01-discuss.md" })
  // The first column belongs to the mark; without one the name takes the row.
  expect(named.querySelector(".ir-doc-step-l")?.previousElementSibling).toBeNull()
  expect(view.getByRole("button", { name: "03-plan.md" }).textContent).toBe("03-plan.md")
})

test.each(["abandoned", "shipped"] as const)(
  "%s tasks retain readable written files and quiet missing files",
  (stage) => {
    const task = { ...fixture(), stage }
    const open = mock()
    const view = rtl.render(
      <FilesTab task={task} view="01-plan.md" onOpen={open} artifacts={<p>Task artifacts</p>} />,
    )
    rtl.fireEvent.click(view.getByRole("button", { name: /01-plan\.md/ }))
    expect(open).toHaveBeenCalledWith("01-plan.md")
    expect(view.getByText("Implement").closest('[aria-disabled="true"]')).toBeTruthy()
    expect(view.getByText("Verify").closest('[aria-disabled="true"]')).toBeTruthy()
  },
)

test.each(["feature", "bugfix"] as const)(
  "Files lists the real %s roles one row per step and leaves future steps quiet",
  async (type) => {
    const task = fixture(type)
    const open = mock()
    const view = rtl.render(
      <FilesTab task={task} view="01-plan.md" onOpen={open} artifacts={<p>Task artifacts</p>} />,
    )
    const rows = [...view.container.querySelectorAll("[data-testid='document-row']")]
    expect(rows.map((row) => row.getAttribute("data-step"))).toEqual([
      "plan",
      "implement",
      "verify",
    ])
    expect(view.queryByRole("button", { name: /Implement not yet/ })).toBeNull()
    for (const label of ["Implement", "Verify"])
      expect(view.getByText(label).closest('[aria-disabled="true"]')).toBeTruthy()
    rtl.fireEvent.click(view.getByRole("button", { name: /01-plan\.md/ }))
    expect(open).toHaveBeenCalledWith("01-plan.md")
  },
)

test("the selected document opens by its exact guarded path without full size", async () => {
  const task = fixture()
  const path = "01-plan.md"
  const open = mock()
  const copy = mock()
  const opened = mock(async () => undefined)
  const api = {
    taskRecords: mock(async () => []),
    openFile: opened,
    taskArtifacts: mock(async () => ({ task: [], project: [], projectId: "p", projectName: "P" })),
  }
  function Host() {
    const record = useDocumentRecord()
    const full = useDocumentFullSize()
    return (
      <div data-testid="host" data-record={record?.path ?? ""} data-full-size={full}>
        <FilesTab task={task} view={path} onOpen={open} api={api} onCopy={copy} />
      </div>
    )
  }
  const view = rtl.render(<Host />)
  const row = view.container.querySelector<HTMLElement>(`[data-file="${path}"] > button`)
  expect(row?.getAttribute("aria-current")).toBe("page")
  expect(view.getByTestId("host").dataset.record).toBe("")
  expect(view.getByTestId("host").dataset.fullSize).toBe("false")
  const panel = rtl.within(view.getByTestId("selected-file-path"))
  expect(row?.title).toBe(`${task.dir}/${path}`)
  rtl.fireEvent.click(panel.getByRole("button", { name: "Copy path" }))
  expect(copy).toHaveBeenCalledWith(`${task.dir}/${path}`, "Copied the path")
  rtl.fireEvent.click(panel.getByRole("button", { name: "Open file" }))
  await rtl.waitFor(() => expect(opened).toHaveBeenCalledWith(task.id, path, "open"))
  rtl.fireEvent.click(panel.getByRole("button", { name: /Show in/ }))
  await rtl.waitFor(() => expect(opened).toHaveBeenCalledWith(task.id, path, "reveal"))
  expect(panel.queryByRole("button", { name: `File actions for ${path}` })).toBeNull()
})

test("a record opened from a link keeps its route and selected path with a partial adapter", () => {
  const task = fixture()
  const path = "records/check.txt"
  setDocumentRecord({ taskId: task.id, path })
  const open = mock()
  const view = rtl.render(
    <FilesTab
      task={task}
      view="01-plan.md"
      onOpen={open}
      api={{
        openFile: mock(async () => undefined),
        taskArtifacts: mock(async () => null as never),
      }}
      onCopy={mock()}
    />,
  )
  // The record has no row of its own: its path sits under its own heading, and no document row is current.
  const openFile = rtl.within(view.getByTestId("open-file"))
  expect(openFile.getByTestId("selected-file-path").textContent).toContain(path)
  expect(openFile.getByTestId("selected-file-path").querySelector("code")?.title).toBe(
    `${task.dir}/${path}`,
  )
  expect(view.getByRole("button", { name: `File actions for ${path}` })).toBeTruthy()
  expect(
    view.container.querySelector('[data-file="01-plan.md"] > button')?.getAttribute("aria-current"),
  ).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: /01-plan\.md/ }))
  expect(open).toHaveBeenCalledWith("01-plan.md")
})
