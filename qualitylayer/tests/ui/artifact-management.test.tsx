import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { Api } from "../../src/ui/api.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { ArtifactManage } = await import("../../src/ui/artifact/ArtifactManage.tsx")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))
const source = {
  file: "artifacts/welcome.html",
  html: "<html><body>Welcome</body></html>",
  revision: "a".repeat(64),
  meta: { title: "Welcome", purpose: "First use", changed: null, sections: [], width: null },
}

test("artifact details retry a failed read and retain the user's title when a write conflicts", async () => {
  let reads = 0
  const changed = mock(() => {})
  const api = {
    artifactSource: async () => {
      if (++reads === 1) throw new Error("Connection interrupted")
      return source
    },
    artifactHistory: async () => [],
    artifactMutate: async () => {
      throw new Error("The artifact changed since it was read")
    },
  } as unknown as Api
  const view = rtl.render(
    <ArtifactManage
      manager={{
        api,
        where: { scope: "task", id: "t" },
        file: source.file,
        readOnly: false,
        onChanged: changed,
      }}
      onClose={() => {}}
    />,
  )
  rtl.fireEvent.click(await view.findByRole("button", { name: "Reload saved artifact" }))
  const title = await view.findByLabelText("Title")
  rtl.fireEvent.change(title, { target: { value: "My unsaved title" } })
  rtl.fireEvent.click(view.getByRole("button", { name: "Save artifact details" }))
  expect((await view.findByRole("alert")).textContent).toContain("changed since it was read")
  expect((title as HTMLInputElement).value).toBe("My unsaved title")
  expect(changed).not.toHaveBeenCalled()
})

test("a failed delete keeps the artifact and unsaved title available for the same explicit retry", async () => {
  const changed = mock()
  const close = mock()
  let attempts = 0
  const remove = mock(async (_where: unknown, _file: string, _mutation: unknown) => {
    if (++attempts === 1) throw new Error("Could not delete the artifact")
    return { file: source.file, revision: "0", deleted: true as const }
  })
  const api = {
    artifactSource: async () => source,
    artifactHistory: async () => [],
    artifactMutate: remove,
  } as unknown as Api
  const view = rtl.render(
    <ArtifactManage
      manager={{
        api,
        where: { scope: "task", id: "t" },
        file: source.file,
        readOnly: false,
        onChanged: changed,
      }}
      onClose={close}
    />,
  )
  const title = await view.findByLabelText("Title")
  rtl.fireEvent.change(title, { target: { value: "Keep my unsaved title" } })
  rtl.fireEvent.click(view.getByRole("button", { name: "Delete…" }))
  rtl.fireEvent.click(view.getByRole("button", { name: "Delete" }))
  expect((await view.findByRole("alert")).textContent).toContain("Could not delete the artifact")
  expect((title as HTMLInputElement).value).toBe("Keep my unsaved title")
  expect(changed).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
  rtl.fireEvent.click(view.getByRole("button", { name: "Delete" }))
  await rtl.waitFor(() => expect(close).toHaveBeenCalledTimes(1))
  expect(changed).toHaveBeenCalledWith(source.file, true)
  expect(remove.mock.calls).toEqual([
    [{ scope: "task", id: "t" }, source.file, { action: "deleteDraft", expected: source.revision }],
    [{ scope: "task", id: "t" }, source.file, { action: "deleteDraft", expected: source.revision }],
  ])
})

test("the name typed for a copy and an asked delete are still there after a look at the source", async () => {
  const artifactMutate = mock(async () => ({ file: "artifacts/other.html", revision: "b" }))
  const api = {
    artifactSource: async () => source,
    artifactHistory: async () => [],
    artifactMutate,
  } as unknown as Api
  const where = { scope: "task" as const, id: "t" }
  const manager = { api, where, file: source.file, readOnly: false, onChanged: mock() }
  const view = rtl.render(<ArtifactManage manager={manager} onClose={mock()} />)
  rtl.fireEvent.change(await view.findByLabelText("New artifact name"), {
    target: { value: "my-new-name" },
  })
  rtl.fireEvent.click(view.getByRole("button", { name: "Delete…" }))
  rtl.fireEvent.click(view.getByText("Source"))
  expect(view.queryByLabelText("New artifact name")).toBeNull()
  rtl.fireEvent.click(view.getByText("Details"))
  expect((view.getByLabelText("New artifact name") as HTMLInputElement).value).toBe("my-new-name")
  // The question before a delete waits too.
  rtl.fireEvent.click(view.getByRole("button", { name: "Keep artifact" }))
  rtl.fireEvent.click(view.getByRole("button", { name: "Duplicate" }))
  await rtl.waitFor(() =>
    expect(artifactMutate.mock.calls.at(0) as unknown[]).toEqual([
      where,
      source.file,
      { action: "copy", name: "my-new-name", expected: source.revision },
    ]),
  )
})

const lastingView = (fixed: boolean, api: Partial<Api>) =>
  rtl.render(
    <ArtifactManage
      manager={{
        api: { artifactSource: async () => source, ...api } as unknown as Api,
        where: { scope: "project", id: "p" },
        file: ".qualitylayer/artifacts/shop/index.html",
        readOnly: false,
        fixed,
        onChanged: mock(),
      }}
      onClose={mock()}
    />,
  )
const revisions = [
  { id: "2", file: source.file, revision: source.revision, at: 2, action: "changed", title: "Now" },
  { id: "1", file: source.file, revision: "b".repeat(64), at: 1, action: "changed", title: "Then" },
  { id: "0", file: source.file, revision: source.revision, at: 0, action: "changed", title: "Now" },
]

test("a lasting artifact's revisions open beside the page and come back; its name is the Library's", async () => {
  const artifactMutate = mock(async () => ({ file: source.file, revision: "b".repeat(64) }))
  const artifactRevision = mock(async () => "<html><body>Then</body></html>")
  const view = lastingView(false, {
    artifactHistory: async () => revisions,
    artifactPage: async () => source.html,
    artifactRevision,
    artifactMutate,
  } as unknown as Partial<Api>)
  await view.findByLabelText("Title")
  expect(view.queryByText("Delete…")).toBeNull()
  expect(view.queryByText("Save details")).toBeNull()
  expect(view.queryByText(/Read-only/)).toBeNull()
  rtl.fireEvent.click(view.getByText("Source"))
  expect((view.getByLabelText("HTML source") as HTMLTextAreaElement).readOnly).toBe(false)
  rtl.fireEvent.click(view.getByText("History"))
  // The revision that is the page now has nothing to compare or restore.
  expect(view.getAllByRole("button", { name: "Restore" })).toHaveLength(1)
  expect(view.getAllByText("Current")).toHaveLength(1)
  expect(view.getAllByText("Same as current")).toHaveLength(1)
  expect(view.queryByText(/not recorded/)).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Open and compare" }))
  await rtl.waitFor(() => expect(artifactRevision).toHaveBeenCalledTimes(1))
  expect(view.getByTestId("compare-dialog")).toBeDefined()
  expect(view.queryByTestId("compare-pin-toggle")).toBeNull()
  rtl.fireEvent.keyDown(view.getByTestId("compare-dialog"), { key: "Escape" })
  rtl.fireEvent.click(await view.findByRole("button", { name: "Restore" }))
  await rtl.waitFor(() =>
    expect(artifactMutate.mock.calls.at(0) as unknown[]).toEqual([
      { scope: "project", id: "p" },
      ".qualitylayer/artifacts/shop/index.html",
      { action: "restore", expected: source.revision, id: "1" },
    ]),
  )
})

test("an artifact that is the project's own source is read-only and says so", async () => {
  const view = lastingView(true, { artifactHistory: async () => revisions } as Partial<Api>)
  await view.findByLabelText("Title")
  expect(view.getByText(/Read-only: its pages are the project’s own source/)).toBeDefined()
  rtl.fireEvent.click(view.getByText("Source"))
  expect((view.getByLabelText("HTML source") as HTMLTextAreaElement).readOnly).toBe(true)
  expect(view.queryByText("Save source")).toBeNull()
  rtl.fireEvent.click(view.getByText("History"))
  expect(view.queryByRole("button", { name: "Restore" })).toBeNull()
})
