import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test"
import { parsePatchFiles } from "@pierre/diffs"
import type { WalkFile } from "../../src/core/review/walkthrough.ts"
import type { CodeMark } from "../../src/ui/review-workspace/ReviewWorkspace.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { FakeCodeView, fakeDiffs } from "../helpers/fake-diffs.ts"
import { walkthroughView } from "../helpers/walkthroughView.ts"

const rtl = await mountDom()
const { ReviewWorkspace, viewedCount } = await import(
  "../../src/ui/review-workspace/ReviewWorkspace.tsx"
)
const { loadDiffsFrom } = await import("../../src/ui/review-workspace/load.ts")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))
beforeEach(() => {
  localStorage.clear()
  FakeCodeView.last = null
  loadDiffsFrom(async () => ({ ...fakeDiffs, parsePatchFiles }), null)
})

const path = "src/a.ts"
const stamps = ["a".repeat(64), "b".repeat(64), "c".repeat(64)] as const
const patch =
  `diff --git a/src/a.ts b/src/a.ts\nnew file mode 100644\n--- /dev/null\n+++ b/src/a.ts\n@@ -0,0 +1 @@\n+first\n` +
  `diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-first\n+second\n` +
  `diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-second\n+third\n`
type Props = Parameters<typeof ReviewWorkspace>[0]
function draw(overrides: Partial<Props> = {}) {
  const file: WalkFile = {
    path,
    status: "M",
    additions: 3,
    deletions: 2,
    tasks: [],
    stamp: "aggregate-1",
    parts: stamps.map((stamp, index) => ({
      id: `p${index}`,
      stamp,
      path,
      status: index ? "M" : "A",
      additions: 1,
      deletions: index ? 1 : 0,
      kind: index === 2 ? "working" : "commit",
      label: ["Commit A1", "Commit A2", "Latest edit"][index] ?? "Version",
    })),
  }
  const view = walkthroughView()
  const slice = view.slices[0]
  if (!slice) throw new Error("Missing fixture slice")
  view.slices = [{ ...slice, files: [file] }]
  const props: Props = {
    taskId: "parts",
    view,
    comments: [],
    deciding: true,
    loadDiff: async () => patch,
    file: path,
    onClose: mock(),
    ...overrides,
  }
  return { ...rtl.render(<ReviewWorkspace {...props} />), props, file }
}

test("all same-path parts render in order and one Viewed mark covers the aggregate", async () => {
  const view = draw()
  await rtl.waitFor(() => expect(FakeCodeView.last?.items).toHaveLength(3))
  // The file headers render once the code view has drawn its items.
  await rtl.waitFor(() => expect(view.getAllByRole("checkbox", { name: "Viewed" })).toHaveLength(1))
  expect(view.getAllByRole("button", { name: `Read this version of ${path}` })).toHaveLength(3)
  const words = FakeCodeView.last?.items.map((item) =>
    (item as unknown as { fileDiff: { additionLines: string[] } }).fileDiff.additionLines.join(""),
  )
  expect(words).toEqual(["first\n", "second\n", "third\n"])
  rtl.fireEvent.click(view.getByRole("checkbox", { name: "Viewed" }))
  expect(viewedCount("parts", view.props.view)).toBe(1)
  view.file.stamp = "aggregate-2"
  const second = view.file.parts?.[1]
  if (!second) throw new Error("Missing second part")
  second.stamp = "d".repeat(64)
  expect(viewedCount("parts", view.props.view)).toBe(0)
})

test("part source actions and Version use the exact stamp with canonical file path", async () => {
  const loadSource = mock(
    async (request: { path: string; stamp: string; side: "old" | "new" }) => ({
      ...request,
      content: request.stamp === stamps[1] ? "second\n" : "third\n",
    }),
  )
  const view = draw({ loadSource })
  await rtl.waitFor(() => expect(FakeCodeView.last?.items).toHaveLength(3))
  const working = await rtl.waitFor(() => {
    const versions = view.getAllByRole("button", { name: `Read this version of ${path}` })
    expect(versions).toHaveLength(3)
    return versions[2]
  })
  if (!working) throw new Error("Missing working source action")
  rtl.fireEvent.click(working)
  await rtl.waitFor(() => expect(loadSource).toHaveBeenCalledTimes(1))
  expect(loadSource.mock.calls[0]?.[0]).toEqual({ path, stamp: stamps[2], side: "new" })
  rtl.fireEvent.change(view.getByRole("combobox", { name: "File version" }), {
    target: { value: stamps[1] },
  })
  await rtl.waitFor(() => expect(loadSource).toHaveBeenCalledTimes(2))
  expect(loadSource.mock.calls[1]?.[0]).toEqual({ path, stamp: stamps[1], side: "new" })
  rtl.fireEvent.keyDown(view.getByRole("combobox", { name: "File version" }), { key: "Escape" })
  expect(view.props.onClose).not.toHaveBeenCalled()
})

test("a line marked in the second version carries that version's text and stamp", async () => {
  const onMark = mock((_mark: CodeMark) => {})
  draw({ onMark })
  await rtl.waitFor(() => expect(FakeCodeView.last?.items).toHaveLength(3))
  const item = FakeCodeView.last?.items[1]
  if (!item) throw new Error("Missing A2")
  rtl.act(() => FakeCodeView.last?.press(item.id, 1))
  await rtl.waitFor(() => expect(onMark).toHaveBeenCalledTimes(1))
  expect(onMark.mock.calls[0]?.[0]).toMatchObject({
    path,
    side: "new",
    start: 1,
    end: 1,
    quote: "second",
  })
})

test("a missing owned part is retryable", async () => {
  let repaired = false
  const view = draw({
    loadDiff: async () =>
      repaired ? patch : patch.split("diff --git").slice(0, 2).join("diff --git"),
  })
  await view.findByRole("alert")
  expect(FakeCodeView.last?.items).toHaveLength(0)
  repaired = true
  rtl.fireEvent.click(view.getByRole("button", { name: "Try again" }))
  await rtl.waitFor(() => expect(FakeCodeView.last?.items).toHaveLength(3))
})

test("a proven rename reads an earlier own part through the canonical group without relocating legacy anchors", async () => {
  const view = walkthroughView()
  const canonical = "src/new.ts"
  const old = "src/old.ts"
  const file: WalkFile = {
    path: canonical,
    from: old,
    status: "R",
    additions: 2,
    deletions: 1,
    tasks: [],
    stamp: "rename-aggregate",
    parts: [
      {
        id: "old-A1",
        path: old,
        status: "A",
        stamp: stamps[0],
        additions: 1,
        deletions: 0,
        kind: "commit",
        label: "Create old.ts",
      },
      {
        id: "rename-A2",
        path: canonical,
        from: old,
        status: "R",
        stamp: stamps[1],
        additions: 0,
        deletions: 0,
        kind: "commit",
        label: "Rename to new.ts",
      },
      {
        id: "edit-A3",
        path: canonical,
        status: "M",
        stamp: stamps[2],
        additions: 1,
        deletions: 1,
        kind: "working",
        label: "Latest edit",
      },
    ],
  }
  const slice = view.slices[0]
  if (!slice) throw new Error("Missing fixture slice")
  view.slices = [{ ...slice, files: [file] }]
  const combined =
    `diff --git a/${old} b/${old}\nnew file mode 100644\n--- /dev/null\n+++ b/${old}\n@@ -0,0 +1 @@\n+old content\n` +
    `diff --git a/${old} b/${canonical}\nsimilarity index 100%\nrename from ${old}\nrename to ${canonical}\n` +
    `diff --git a/${canonical} b/${canonical}\n--- a/${canonical}\n+++ b/${canonical}\n@@ -1 +1 @@\n-old content\n+new content\n`
  const loadSource = mock(
    async (request: { path: string; stamp: string; side: "old" | "new" }) => ({
      ...request,
      content: "old content\n",
    }),
  )
  const rendered = draw({
    view,
    file: canonical,
    loadDiff: async () => combined,
    loadSource,
    comments: [
      {
        id: "old-legacy",
        doc: "final",
        quote: "old content",
        remark: "Legacy old-path note",
        created: 1,
        anchor: { file: old, side: "new", line: 1 },
      },
    ],
  })
  await rtl.waitFor(() => expect(FakeCodeView.last?.items).toHaveLength(3))
  expect(FakeCodeView.last?.items.every((item) => (item.annotations?.length ?? 0) === 0)).toBe(true)
  expect(rendered.getByText("Legacy old-path note").closest("details")?.open).toBe(false)
  const earlier = (
    await rendered.findAllByRole("button", { name: `Read this version of ${canonical}` })
  )[0]
  if (!earlier) throw new Error("Missing earlier source action")
  rtl.fireEvent.click(earlier)
  await rtl.waitFor(() => expect(loadSource).toHaveBeenCalledTimes(1))
  expect(loadSource.mock.calls[0]?.[0]).toEqual({ path: canonical, stamp: stamps[0], side: "new" })
})
