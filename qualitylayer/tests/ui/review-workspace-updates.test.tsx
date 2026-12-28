import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test"
import { parsePatchFiles } from "@pierre/diffs"
import type { CodeMark } from "../../src/ui/review-workspace/ReviewWorkspace.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { FakeCodeView, fakeDiffs } from "../helpers/fake-diffs.ts"
import { present } from "../helpers/present"
import { walkthroughView } from "../helpers/walkthroughView.ts"

const rtl = await mountDom()
const { ReviewWorkspace, viewedCount } = await import(
  "../../src/ui/review-workspace/ReviewWorkspace.tsx"
)
const { loadTaskBars, pickCodeView } = await import("../helpers/task-bars.tsx")
const TaskBars = await loadTaskBars()
const { loadDiffsFrom } = await import("../../src/ui/review-workspace/load.ts")
const { sourceMarkdownHtml } = await import("../../src/ui/review-workspace/source.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))
beforeEach(() => {
  localStorage.clear()
  FakeCodeView.last = null
  loadDiffsFrom(async () => ({ ...fakeDiffs, parsePatchFiles }), null)
})
type Props = Parameters<typeof ReviewWorkspace>[0]
const patch = (path: string) =>
  `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1 @@\n+hello\n`
function render(overrides: Partial<Props> = {}) {
  const view = overrides.view ?? walkthroughView()
  for (const file of view.slices.flatMap((slice) => slice.files))
    file.stamp ??= `stamp-${file.path}`
  const props: Props = {
    taskId: "updates",
    view,
    comments: [],
    deciding: true,
    loadDiff: async (path) => patch(path),
    file: null,
    onClose: mock(),
    ...overrides,
  }
  const rendered = rtl.render(<ReviewWorkspace {...props} />, { wrapper: TaskBars })
  return { ...rendered, props, files: view.slices.flatMap((slice) => slice.files) }
}
const click = (name: string) => rtl.fireEvent.click(rtl.screen.getByRole("button", { name }))

test("the bulk pair reads Mark all viewed and Reset viewed, and the View menu leads each choice with its icon", async () => {
  const { files } = render()
  await rtl.waitFor(() => expect(FakeCodeView.last?.items).toHaveLength(files.length))
  const all = rtl.screen.getByRole("button", { name: "Mark all viewed" })
  const clear = rtl.screen.getByRole("button", { name: "Reset viewed" })
  expect(all.textContent).toBe("Mark all viewed")
  expect(clear.textContent).toBe("Reset viewed")
  expect(all.querySelector("svg")).not.toBeNull()
  expect(clear.querySelector("svg")).not.toBeNull()
  click("View")
  const menu = await rtl.screen.findByRole("menu")
  const choices = [...menu.querySelectorAll("[role^=menuitem]")]
  expect(choices.map((each) => each.textContent)).toEqual(
    expect.arrayContaining(["All files", "One file", "Diff", "Full file", "File tree"]),
  )
  for (const each of choices) expect(each.querySelector("svg")).not.toBeNull()
  expect(
    choices
      .filter((each) => each.getAttribute("aria-checked") === "true")
      .map((each) => each.textContent),
  ).toEqual(expect.arrayContaining(["All files", "Diff"]))
})

test("all and filtered marks reverse without changing excluded revisions", async () => {
  const { props, files } = render()
  await rtl.waitFor(() => expect(FakeCodeView.last?.items).toHaveLength(files.length))
  click("Mark all viewed")
  expect(viewedCount(props.taskId, props.view)).toBe(files.length)
  click("Reset viewed")
  expect(viewedCount(props.taskId, props.view)).toBe(0)
  const excluded = present(files.at(-1), "files.at(-1)")
  rtl.fireEvent.click(rtl.screen.getByRole("checkbox", { name: `Mark ${excluded.path} viewed` }))
  const first = present(files[0], "files[0]")
  rtl.fireEvent.change(rtl.screen.getByRole("searchbox", { name: "Filter files" }), {
    target: { value: first.path },
  })
  click("Mark filtered files viewed")
  expect(viewedCount(props.taskId, props.view)).toBe(2)
  click("Reset filtered files")
  expect(viewedCount(props.taskId, props.view)).toBe(1)
  expect(JSON.parse(localStorage.getItem("ql:review-viewed:updates") ?? "{}")[excluded.path]).toBe(
    excluded.stamp,
  )
  rtl.fireEvent.change(rtl.screen.getByRole("searchbox", { name: "Filter files" }), {
    target: { value: "" },
  })
  const slice = rtl.screen
    .getAllByRole("checkbox")
    .find((box) => /^Mark \d+ · /.test(box.getAttribute("aria-label") ?? "")) as HTMLInputElement
  rtl.fireEvent.click(slice)
  expect(slice.checked).toBe(true)
  rtl.fireEvent.click(slice)
  expect(slice.checked).toBe(false)
  click("Mark all viewed")
  expect(viewedCount(props.taskId, props.view)).toBe(files.length)
  const changed = {
    ...props.view,
    slices: props.view.slices.map((group) => ({
      ...group,
      files: group.files.map((file) =>
        file.path === first.path ? { ...file, stamp: "changed" } : file,
      ),
    })),
  }
  expect(viewedCount(props.taskId, changed)).toBe(files.length - 1)
})

test("all failed diffs terminate, preserve reasons, and explicit retries recover with the real parser", async () => {
  let repaired = false
  const load = mock(async (path: string) => {
    if (!repaired) throw new Error(`fixture unavailable: ${path}`)
    return patch(path)
  })
  const { files } = render({ loadDiff: load })
  await rtl.screen.findByText("The diffs could not be read")
  expect(load).toHaveBeenCalledTimes(files.length)
  expect(rtl.screen.queryByText(/^Reading .*files/)).toBeNull()
  const selected = present(files.at(-1), "files.at(-1)")
  rtl.fireEvent.click(
    present(document.querySelector(`.rw-file-go[title="${selected.path}"]`), "the file button"),
  )
  expect(document.querySelector(".rw-main")?.textContent).toContain(
    `fixture unavailable: ${selected.path}`,
  )
  repaired = true
  click("Retry failed files")
  await rtl.waitFor(() => expect(FakeCodeView.last?.items).toHaveLength(files.length))
  expect(rtl.screen.queryByText("The diffs could not be read")).toBeNull()
  expect(load).toHaveBeenCalledTimes(files.length * 2)
})

test("140-file loading leaves the first file interactive and queues the selected file next with four requests at most", async () => {
  const view = walkthroughView()
  view.slices = [
    {
      ...present(view.slices[0], "view.slices[0]"),
      files: Array.from({ length: 140 }, (_, i) => ({
        path: `src/f${i}.ts`,
        status: "A",
        additions: 1,
        deletions: 0,
        tasks: [],
      })),
    },
  ]
  const requested: string[] = [],
    release = new Map<string, () => void>()
  let active = 0,
    max = 0
  const { files } = render({
    view,
    loadDiff: async (path) => {
      requested.push(path)
      active++
      max = Math.max(active, max)
      if (requested.length <= 4) await new Promise<void>((resolve) => release.set(path, resolve))
      active--
      return patch(path)
    },
  })
  await rtl.waitFor(() => expect(requested).toHaveLength(4))
  rtl.fireEvent.click(
    present(document.querySelector('.rw-file-go[title="src/f139.ts"]'), "the file button"),
  )
  release.get("src/f0.ts")?.()
  await rtl.waitFor(() => expect(requested[4]).toBe("src/f139.ts"))
  await rtl.waitFor(() =>
    expect(FakeCodeView.last?.items.some((item) => item.id === "src/f0.ts")).toBe(true),
  )
  rtl.fireEvent.click(rtl.screen.getByRole("checkbox", { name: "Mark src/f0.ts viewed" }))
  expect(rtl.screen.getByTestId("review-progress").textContent).toContain("1 of 140 viewed")
  for (const done of release.values()) done()
  await rtl.waitFor(() => expect(FakeCodeView.last?.items).toHaveLength(files.length))
  expect(max).toBe(4)
})

test("same-revision diff reads survive selection and parent refresh while obsolete reads close", async () => {
  const view = walkthroughView()
  view.slices = [
    {
      ...present(view.slices[0], "view.slices[0]"),
      files: Array.from({ length: 6 }, (_, i) => ({
        path: `src/slow-${i}.ts`,
        status: "A",
        additions: 1,
        deletions: 0,
        tasks: [],
        stamp: `unchanged-${i}`,
      })),
    },
  ]
  const requests: {
    path: string
    signal: AbortSignal
    finish: () => void
    done: boolean
    revision?: string
    ignoreAbort: boolean
  }[] = []
  let active = 0,
    peak = 0
  const load = (path: string, signal?: AbortSignal, revision?: string) =>
    new Promise<string>((resolve, reject) => {
      if (!signal) throw new Error("The actual diff reader needs a cancellation signal")
      active++
      peak = Math.max(peak, active)
      let settled = false
      const finish = (aborted: boolean) => {
        if (settled) return
        settled = true
        request.done = true
        active--
        signal.removeEventListener("abort", abort)
        if (aborted) reject(new DOMException("Read cancelled", "AbortError"))
        else resolve(patch(path).replace("+hello\n", `+${revision}\n`))
      }
      const abort = () => {
        if (!request.ignoreAbort) finish(true)
      }
      const request = {
        path,
        signal,
        revision,
        finish: () => finish(false),
        done: false,
        ignoreAbort: false,
      }
      requests.push(request)
      signal.addEventListener("abort", abort, { once: true })
      if (signal.aborted) abort()
    })
  const { props, rerender, unmount } = render({ view, loadDiff: load })
  await rtl.waitFor(() => expect(requests).toHaveLength(4))
  const selected = "src/slow-5.ts"
  rtl.fireEvent.click(
    present(document.querySelector(`.rw-file-go[title="${selected}"]`), "the file button"),
  )
  const refreshed = {
    ...view,
    slices: view.slices.map((slice) => ({
      ...slice,
      files: slice.files.map((file) => ({ ...file })),
    })),
  }
  rerender(
    <ReviewWorkspace
      {...props}
      view={refreshed}
      comments={[...props.comments]}
      loadDiff={(path, signal, revision) => load(path, signal, revision)}
    />,
  )
  expect(requests.every((request) => !request.signal.aborted)).toBe(true)
  expect(requests).toHaveLength(4)
  present(requests[0], "requests[0]").finish()
  await rtl.waitFor(() => expect(requests[4]?.path).toBe(selected))
  present(requests[4], "requests[4]").finish()
  await rtl.waitFor(() =>
    expect(FakeCodeView.last?.items.some((item) => item.id === selected)).toBe(true),
  )
  expect(peak).toBe(4)
  expect(requests.filter((request) => request.path === selected)).toHaveLength(1)
  const obsolete = present(
    requests.find((request) => request.path === "src/slow-1.ts"),
    "the obsolete request",
  )
  obsolete.ignoreAbort = true
  const retained = requests.filter((request) => !request.done && request !== obsolete)
  const changed = {
    ...refreshed,
    slices: refreshed.slices.map((slice) => ({
      ...slice,
      files: slice.files.map((file) =>
        file.path === obsolete.path ? { ...file, stamp: "new-revision" } : file,
      ),
    })),
  }
  rerender(
    <ReviewWorkspace
      {...props}
      view={changed}
      loadDiff={(path, signal, revision) => load(path, signal, revision)}
    />,
  )
  await rtl.waitFor(() => expect(obsolete.signal.aborted).toBe(true))
  expect(retained.every((request) => !request.signal.aborted)).toBe(true)
  present(retained[0], "retained[0]").finish()
  await rtl.waitFor(() =>
    expect(
      requests.some(
        (request) => request.path === obsolete.path && request.revision === "new-revision",
      ),
    ).toBe(true),
  )
  const replacement = present(
    requests.find(
      (request) => request.path === obsolete.path && request.revision === "new-revision",
    ),
    "the replacement request",
  )
  replacement.finish()
  const rendered = () =>
    JSON.stringify(FakeCodeView.last?.items.find((item) => item.id === obsolete.path))
  await rtl.waitFor(() => expect(rendered()).toContain("new-revision"))
  await rtl.act(async () => obsolete.finish())
  expect(rendered()).toContain("new-revision")
  expect(rendered()).not.toContain("unchanged-1")
  expect(peak).toBe(4)
  const outstanding = requests.filter((request) => !request.done)
  unmount()
  expect(outstanding.every((request) => request.signal.aborted)).toBe(true)
})

for (const manual of ["wheel", "PageDown"] as const)
  test(`late preceding diffs keep an explicit selection revealed until manual ${manual}`, async () => {
    class ScrollIntentView extends FakeCodeView {
      getContainerElement() {
        return this.host
      }
      subscribeToScroll(_listener: () => void) {
        return () => {}
      }
    }
    loadDiffsFrom(
      async () => ({
        ...fakeDiffs,
        parsePatchFiles,
        CodeView: ScrollIntentView as unknown as typeof fakeDiffs.CodeView,
      }),
      null,
    )
    const view = walkthroughView()
    view.slices = [
      {
        ...present(view.slices[0], "view.slices[0]"),
        files: Array.from({ length: 6 }, (_, n) => ({
          path: `src/late-${n}.ts`,
          stamp: `version-${n}`,
          status: "A",
          additions: 1,
          deletions: 0,
          tasks: [],
        })),
      },
    ]
    const ready = new Map<string, () => void>()
    const { files } = render({
      view,
      loadDiff: (path) =>
        new Promise<string>((resolve) => {
          ready.set(path, () => resolve(patch(path)))
        }),
    })
    await rtl.waitFor(() => expect(ready.size).toBe(4))
    const selected = present(files[4], "files[4]").path
    rtl.fireEvent.click(
      present(document.querySelector(`.rw-file-go[title="${selected}"]`), "the file button"),
    )
    present(ready.get(present(files[0], "files[0]").path), "ready.get(files[0].path)")()
    await rtl.waitFor(() => expect(ready.has(selected)).toBe(true))
    present(ready.get(selected), "ready.get(selected)")()
    const scrolls = () =>
      FakeCodeView.last?.scrolled.filter((path) => path === selected).length ?? 0
    await rtl.waitFor(() => expect(scrolls()).toBeGreaterThan(0))
    const initially = scrolls()
    present(ready.get(present(files[1], "files[1]").path), "ready.get(files[1].path)")()
    await rtl.waitFor(() => expect(scrolls()).toBeGreaterThan(initially))
    const anchored = scrolls()
    if (manual === "wheel")
      rtl.fireEvent.wheel(
        present(present(FakeCodeView.last, "FakeCodeView.last").host, "FakeCodeView.last.host"),
      )
    else
      rtl.fireEvent.keyDown(
        present(present(FakeCodeView.last, "FakeCodeView.last").host, "FakeCodeView.last.host"),
        { key: manual },
      )
    present(ready.get(present(files[2], "files[2]").path), "ready.get(files[2].path)")()
    await rtl.waitFor(() =>
      expect(
        FakeCodeView.last?.items.some((item) => item.id === present(files[2], "files[2]").path),
      ).toBe(true),
    )
    expect(scrolls()).toBe(anchored)
    present(ready.get(present(files[3], "files[3]").path), "ready.get(files[3].path)")()
    await rtl.waitFor(() => expect(ready.has(present(files[5], "files[5]").path)).toBe(true))
    present(ready.get(present(files[5], "files[5]").path), "ready.get(files[5].path)")()
    await rtl.waitFor(() => expect(FakeCodeView.last?.items).toHaveLength(files.length))
    expect(scrolls()).toBe(anchored)
  })

test("full-source checks echoed revision and deleted-side marks retain exact text", async () => {
  const view = walkthroughView(),
    file = present(present(view.slices[0], "view.slices[0]").files[0], "view.slices[0].files[0]")
  file.status = "D"
  const loadSource = mock(
    async (request: { path: string; stamp: string; side: "old" | "new" }) => ({
      ...request,
      content: "removed first\nremoved second\n",
    }),
  )
  const onMark = mock((_mark: CodeMark) => {})
  render({ view, file: file.path, loadSource, onMark })
  await rtl.waitFor(() =>
    expect(FakeCodeView.last?.items.some((item) => item.id === file.path)).toBe(true),
  )
  await pickCodeView(rtl, "Full file")
  await rtl.waitFor(() => expect(loadSource).toHaveBeenCalledTimes(1))
  expect(loadSource.mock.calls[0]?.[0]).toEqual({
    path: file.path,
    stamp: file.stamp as string,
    side: "old",
  })
  const line = rtl.screen.getByLabelText(`Ask the agent about lines of ${file.path}`)
  rtl.fireEvent.change(line, { target: { value: "2" } })
  rtl.fireEvent.keyDown(line, { key: "Enter" })
  await rtl.waitFor(() => expect(onMark).toHaveBeenCalledTimes(1))
  expect(onMark.mock.calls[0]?.[0]).toMatchObject({
    path: file.path,
    side: "old",
    start: 2,
    end: 2,
    quote: "removed second",
  })
})

test("arbitrary source Markdown removes scripts, embeds and all remote media without workflow interpretation", () => {
  const html = sourceMarkdownHtml(
    '# Source\n\n![private](https://invalid.test/leak)\n\n<script>alert(1)</script><iframe src="https://invalid.test"></iframe><svg><image href="https://invalid.test/a"/></svg>\n\n```mermaid\ngraph LR; A-->B\n```',
  )
  const template = document.createElement("template")
  template.innerHTML = html
  expect(template.content.querySelector("script,iframe,img,svg,[src],[srcset]")).toBeNull()
  expect(template.content.textContent).toContain("graph LR")
})

test("a mismatched exact-source response is unavailable and never falls back to an unrelated diff", async () => {
  const view = walkthroughView()
  const file = view.slices[0]?.files[0]
  if (!file) throw new Error("Missing fixture file")
  render({
    view,
    file: file.path,
    loadSource: async (request) => ({
      ...request,
      stamp: "another-revision",
      content: "do not display this",
    }),
  })
  await rtl.waitFor(() => expect(FakeCodeView.last?.items.length).toBeGreaterThan(0))
  await pickCodeView(rtl, "Full file")
  expect((await rtl.screen.findByRole("alert")).textContent).toContain("file revision changed")
  expect(FakeCodeView.last?.items).toHaveLength(0)
  expect(document.body.textContent).not.toContain("do not display this")
})

test("literal pipe paths retain exact new/old marks in diff and full-file modes", async () => {
  for (const path of ["src/plain.ts", "src/literal|pipe.ts"])
    for (const mode of ["diff", "file"])
      for (const side of ["new", "old"] as const) {
        FakeCodeView.last = null
        const view = walkthroughView()
        const slice = view.slices[0]
        if (!slice) throw new Error("Missing fixture slice")
        view.slices = [
          {
            ...slice,
            files: [
              {
                path,
                status: side === "old" ? "D" : "A",
                additions: side === "old" ? 0 : 1,
                deletions: side === "old" ? 1 : 0,
                tasks: [],
                stamp: "literal-path",
              },
            ],
          },
        ]
        const removed = `diff --git a/${path} b/${path}\n--- a/${path}\n+++ /dev/null\n@@ -1 +0,0 @@\n-hello\n`
        const onMark = mock((_mark: CodeMark) => {})
        render({
          view,
          loadDiff: async () => (side === "old" ? removed : patch(path)),
          loadSource: async (request) => ({ ...request, content: "hello\n" }),
          onMark,
        })
        await rtl.waitFor(() => expect(FakeCodeView.last?.items).toHaveLength(1))
        if (mode === "file") {
          await pickCodeView(rtl, "Full file")
          await rtl.waitFor(() =>
            expect((FakeCodeView.last?.items[0] as { type?: string })?.type).toBe("file"),
          )
        }
        rtl.act(() => FakeCodeView.last?.press(path, 1, side === "old" ? "deletions" : "additions"))
        await rtl.waitFor(() => expect(onMark).toHaveBeenCalledTimes(1))
        expect(onMark.mock.calls[0]?.[0]).toMatchObject({
          path,
          side,
          start: 1,
          end: 1,
          quote: "hello",
        })
        rtl.cleanup()
      }
})
