import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test"
import type { ReviewWorkspaceProps } from "../../src/ui/review-workspace/ReviewWorkspace.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { FakeCodeView, fakeDiffs } from "../helpers/fake-diffs.ts"
import { walkthroughView } from "../helpers/walkthroughView.ts"

const rtl = await mountDom()
const { ReviewWorkspace } = await import("../../src/ui/review-workspace/ReviewWorkspace.tsx")
const { loadDiffsFrom } = await import("../../src/ui/review-workspace/load.ts")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))
beforeEach(() => {
  localStorage.clear()
  FakeCodeView.last = null
  loadDiffsFrom(async () => fakeDiffs, null)
})
const paths = ["src/first.ts", "src/second.ts"]
const patch = (path: string) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n`
function owned(files = paths) {
  const base = walkthroughView(),
    first = base.slices[0],
    file = first?.files[0]
  if (!first || !file) throw new Error("Missing owned-file fixture")
  return {
    ...base,
    slices: [{ ...first, files: files.map((path) => ({ ...file, path })) }],
    decided: [],
    fixes: [],
    documents: [],
  }
}
function props(extra: Partial<ReviewWorkspaceProps> = {}): ReviewWorkspaceProps {
  return {
    taskId: "target-fixture",
    view: owned(),
    comments: [],
    deciding: false,
    file: "hook.ts",
    loadDiff: async (path) => patch(path),
    onClose: () => {},
    ...extra,
  }
}
const shown = () => FakeCodeView.last?.items.map((item) => item.id) ?? []
const current = () =>
  document.querySelector('.rw-file-go[aria-current="true"]')?.getAttribute("title") ?? null
const treeFile = (path: string) =>
  rtl.within(rtl.screen.getByRole("navigation", { name: "Changed files" })).getByTitle(path)
const ready = () => rtl.waitFor(() => expect(FakeCodeView.last).not.toBeNull())
function deferred() {
  let resolve!: (value: string) => void
  const promise = new Promise<string>((yes) => {
    resolve = yes
  })
  return { promise, resolve }
}

for (const asked of ["hook.ts", "../outside.ts"]) {
  test(`unavailable ${asked} retains notice/tree with no selection, diff read or unrelated content`, async () => {
    const loadDiff = mock(async (path: string) => patch(path))
    const view = rtl.render(<ReviewWorkspace {...props({ file: asked, loadDiff })} />)
    await ready()
    expect(view.getByTestId("review-missing").textContent).toContain(
      `${asked} is not part of this change`,
    )
    expect(current()).toBeNull()
    expect(shown()).toEqual([])
    expect(loadDiff).not.toHaveBeenCalled()
    expect(view.getByRole("navigation", { name: "Changed files" })).toBeTruthy()
  })
}

test("ambiguous basename remains unresolved while exact paths and unique basenames still resolve", async () => {
  const view = rtl.render(
    <ReviewWorkspace
      {...props({ file: "hook.ts", view: owned(["src/hook.ts", "tests/hook.ts"]) })}
    />,
  )
  await ready()
  expect(shown()).toEqual([])
  expect(current()).toBeNull()
  view.rerender(
    <ReviewWorkspace
      {...props({ file: "src/hook.ts", view: owned(["src/hook.ts", "tests/hook.ts"]) })}
    />,
  )
  await rtl.waitFor(() => expect(current()).toBe("src/hook.ts"))
  view.rerender(<ReviewWorkspace {...props({ file: "second.ts" })} />)
  await rtl.waitFor(() => expect(current()).toBe("src/second.ts"))
})

test("metadata refresh may resolve the requested file, never an unrelated fallback", async () => {
  const loadDiff = mock(async (path: string) => patch(path))
  const view = rtl.render(<ReviewWorkspace {...props({ loadDiff })} />)
  await ready()
  expect(current()).toBeNull()
  expect(shown()).toEqual([])
  view.rerender(<ReviewWorkspace {...props({ loadDiff, view: owned([...paths, "hook.ts"]) })} />)
  await rtl.waitFor(() => expect(current()).toBe("hook.ts"))
  await rtl.waitFor(() => expect(FakeCodeView.last?.scrolled.at(-1)).toBe("hook.ts"))
  expect(view.queryByTestId("review-missing")).toBeNull()
})

test("explicit tree selection opens only that owned file and survives unrelated metadata refresh", async () => {
  const loadDiff = mock(async (path: string) => patch(path))
  const view = rtl.render(<ReviewWorkspace {...props({ loadDiff })} />)
  await ready()
  rtl.fireEvent.click(treeFile(paths[1] as string))
  await rtl.waitFor(() => expect(shown()).toEqual([paths[1] as string]))
  expect(loadDiff.mock.calls.map(([path]) => path)).toEqual([paths[1] as string])
  expect(view.queryByTestId("review-missing")).toBeNull()
  view.rerender(
    <ReviewWorkspace {...props({ loadDiff, view: owned(["src/new-first.ts", ...paths]) })} />,
  )
  await rtl.act(async () => {})
  expect(current()).toBe(paths[1] as string)
  expect(shown()).toEqual([paths[1] as string])
  expect(loadDiff.mock.calls.map(([path]) => path)).toEqual([paths[1] as string])
})

test("a newer explicit choice is not stolen by late arrival of the original target", async () => {
  const view = rtl.render(<ReviewWorkspace {...props()} />)
  await ready()
  rtl.fireEvent.click(treeFile(paths[1] as string))
  await rtl.waitFor(() => expect(shown()).toEqual([paths[1] as string]))
  view.rerender(<ReviewWorkspace {...props({ view: owned(["hook.ts", paths[0] as string]) })} />)
  await rtl.waitFor(() => expect(shown()).toEqual([]))
  expect(current()).toBeNull()
  expect(view.getByTestId("review-missing").textContent).toContain(paths[1] as string)
  view.rerender(<ReviewWorkspace {...props({ view: owned(["hook.ts", ...paths]) })} />)
  await rtl.waitFor(() => expect(shown()).toEqual([paths[1] as string]))
  expect(current()).toBe(paths[1] as string)
})

test("a new unavailable request clears the previous selection and ignores its late diff", async () => {
  const late = deferred()
  const view = rtl.render(
    <ReviewWorkspace {...props({ file: paths[0] as string, loadDiff: () => late.promise })} />,
  )
  await ready()
  view.rerender(<ReviewWorkspace {...props({ loadDiff: () => late.promise })} />)
  await rtl.act(async () => late.resolve(patch(paths[0] as string)))
  expect(view.getByTestId("review-missing")).toBeTruthy()
  expect(current()).toBeNull()
  expect(shown()).toEqual([])
  expect(FakeCodeView.last?.scrolled).toEqual([])
})

test("a cached owned selection scrolls only after its item is restored, including reselection", async () => {
  const loadDiff = mock(async (path: string) => patch(path))
  const view = rtl.render(<ReviewWorkspace {...props({ file: null, loadDiff })} />)
  await rtl.waitFor(() => expect(shown()).toEqual(paths))
  const viewer = FakeCodeView.last
  if (viewer === null) throw new Error("Missing viewer fixture")
  const attempts: { path: string; present: boolean }[] = []
  viewer.scrollTo = ({ id }) => {
    const present = viewer.items.some((item) => item.id === id)
    attempts.push({ path: id, present })
    if (present) viewer.scrolled.push(id)
  }
  view.rerender(<ReviewWorkspace {...props({ loadDiff })} />)
  expect(shown()).toEqual([])
  rtl.fireEvent.click(treeFile(paths[1] as string))
  await rtl.waitFor(() => expect(viewer.scrolled).toEqual([paths[1] as string]))
  expect(attempts).toEqual([{ path: paths[1] as string, present: true }])
  expect(shown()).toEqual([paths[1] as string])
  rtl.fireEvent.click(treeFile(paths[1] as string))
  await rtl.waitFor(() => expect(viewer.scrolled).toEqual([paths[1] as string, paths[1] as string]))
  expect(attempts.every((attempt) => attempt.present)).toBe(true)
  expect(loadDiff.mock.calls.map(([path]) => path)).toEqual(paths)
})

test("keyboard navigation is an explicit owned-file choice; marking viewed before it does nothing", async () => {
  const onClose = mock(() => {})
  rtl.render(<ReviewWorkspace {...props({ onClose })} />)
  await ready()
  rtl.fireEvent.keyDown(window, { key: "v" })
  expect(localStorage.getItem("ql:review-viewed:target-fixture")).toBeNull()
  rtl.fireEvent.keyDown(window, { key: "j" })
  expect(shown()).toEqual([])
  rtl.fireEvent.keyDown(treeFile(paths[0] as string), { key: "Home" })
  await rtl.waitFor(() => expect(shown()).toEqual([paths[0] as string]))
  expect(current()).toBe(paths[0] as string)
  rtl.fireEvent.keyDown(document.body, { key: "Escape" })
  expect(onClose).toHaveBeenCalledTimes(1)
})

test("file-choice layout lasts through explicit selection and clears for a healthy request", async () => {
  const view = rtl.render(<ReviewWorkspace {...props({ file: null })} />)
  await rtl.waitFor(() => expect(shown()).toEqual(paths))
  const workspace = view.getByTestId("review-workspace").querySelector(".rw") as HTMLElement
  expect(workspace.classList.contains("rw-file-choice")).toBe(false)
  view.rerender(<ReviewWorkspace {...props()} />)
  expect(workspace.classList.contains("rw-file-choice")).toBe(true)
  rtl.fireEvent.click(treeFile(paths[0] as string))
  await rtl.waitFor(() => expect(shown()).toEqual([paths[0] as string]))
  expect(workspace.classList.contains("rw-file-choice")).toBe(true)
  view.rerender(<ReviewWorkspace {...props({ file: paths[1] as string })} />)
  await rtl.waitFor(() => expect(shown()).toEqual(paths))
  expect(workspace.classList.contains("rw-file-choice")).toBe(false)
})
