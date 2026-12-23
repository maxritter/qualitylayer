// The Review workspace (review-workspace/ReviewWorkspace.tsx) with a stand-in diff viewer: the tree
// lists the change's files step by step, the progress counts what this person marked viewed (kept
// per task, unread again when a file changes), a viewed file folds, j / k / v work, Esc closes, a file
// whose diff cannot be read says so, and a viewer that cannot load says what to do instead.

import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import type { CodeMark } from "../../src/ui/review-workspace/ReviewWorkspace.tsx"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { FakeCodeView, fakeDiffs } from "../helpers/fake-diffs.ts"
import { walkthroughView } from "../helpers/walkthroughView.ts"

const rtl: Rtl = await mountDom()
const { ReviewWorkspace, viewedCount } = await import(
  "../../src/ui/review-workspace/ReviewWorkspace.tsx"
)
const { loadDiffsFrom } = await import("../../src/ui/review-workspace/load.ts")
const { findingNotes } = await import("../../src/ui/review-workspace/line-notes.ts")
afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))
beforeEach(() => {
  localStorage.clear()
  FakeCodeView.last = null
  loadDiffsFrom(async () => fakeDiffs, null)
})

const patchOf = (path: string) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n`

async function open(props: Partial<Parameters<typeof ReviewWorkspace>[0]> = {}) {
  const onClose = mock(() => {})
  const view = walkthroughView()
  rtl.render(
    <ReviewWorkspace
      taskId="t-1"
      title="Agents never lost"
      view={view}
      comments={[]}
      deciding
      loadDiff={async (path) => patchOf(path)}
      file={null}
      onClose={onClose}
      {...props}
    />,
  )
  const files = view.slices.flatMap((s) => s.files)
  await rtl.waitFor(() => expect(FakeCodeView.last?.items.length).toBe(files.length))
  return { onClose, view, files }
}

const rows = () => [...document.querySelectorAll<HTMLButtonElement>(".rw-row")]

describe("the tree and the progress", () => {
  test("the files stand step by step, each with its +/−, and nothing is viewed yet", async () => {
    const { files } = await open()
    expect(rtl.screen.getByRole("dialog", { name: "Review the code" })).toBeTruthy()
    expect(rows().map((r) => r.querySelector<HTMLButtonElement>(".rw-file-go")?.title)).toEqual(
      files.map((f) => f.path),
    )
    expect(document.querySelector(".rw-gh")?.textContent).toMatch(/^1 · /)
    expect(rows()[0]?.textContent).toContain(`+${files[0]?.additions}`)
    expect(rtl.screen.getByTestId("review-progress").textContent).toContain(
      `0 of ${files.length} viewed`,
    )
  })

  test("Viewed folds the file, ticks it in the tree, moves the progress and is kept for the task", async () => {
    const { view, files } = await open()
    const first = files[0]?.path as string
    // The file's header, with its Viewed box, renders once the code view has drawn its items.
    const box = await rtl.waitFor(() => {
      const found = document.querySelector<HTMLInputElement>(".rw-viewed input")
      if (found === null) throw new Error("no Viewed box")
      return found
    })
    rtl.fireEvent.click(box)
    await rtl.waitFor(() =>
      expect(FakeCodeView.last?.items.find((i) => i.id === first)?.collapsed).toBe(true),
    )
    expect(rows()[0]?.className).toContain("viewed")
    expect(rtl.screen.getByTestId("review-progress").textContent).toContain(
      `1 of ${files.length} viewed`,
    )
    expect(viewedCount("t-1", view)).toBe(1)
    expect(viewedCount("t-2", view)).toBe(0)
  })

  test("a file that changed since it was marked is unread again", async () => {
    const { view, files } = await open()
    const first = files[0]?.path as string
    localStorage.setItem("ql:review-viewed:t-1", JSON.stringify({ [first]: "1-1" }))
    expect(viewedCount("t-1", view)).toBe(0)
  })

  test("a commit of the same text keeps the mark, though the version read is another one", async () => {
    const view = walkthroughView()
    const file = view.slices[0]?.files[0]
    if (file === undefined) throw new Error("no file")
    Object.assign(file, { stamp: "working", content: "blob-1" })
    localStorage.setItem("ql:review-viewed:t-1", JSON.stringify({ [file.path]: "blob-1" }))
    expect(viewedCount("t-1", view)).toBe(1)
    file.stamp = "committed"
    expect(viewedCount("t-1", view)).toBe(1)
    file.content = "blob-2"
    expect(viewedCount("t-1", view)).toBe(0)
  })

  test("a fix that edits a line in place unmarks the file: the mark holds its content, not its counts", async () => {
    const view = walkthroughView()
    const file = view.slices[0]?.files[0]
    if (file === undefined) throw new Error("no file")
    file.stamp = "aaaa"
    localStorage.setItem("ql:review-viewed:t-1", JSON.stringify({ [file.path]: "aaaa" }))
    expect(viewedCount("t-1", view)).toBe(1)
    file.stamp = "bbbb"
    expect(viewedCount("t-1", view)).toBe(0)
  })
})

describe("marking a line", () => {
  const withLine = async (path: string) => `${patchOf(path)}+3 const limit = 10`

  test("a line pressed in the code view is marked for the quick field with its text", async () => {
    const onMark = mock((_mark: CodeMark) => {})
    const { files } = await open({ loadDiff: withLine, onMark })
    const path = files[0]?.path as string
    FakeCodeView.last?.press(path, 3)
    await rtl.waitFor(() => expect(onMark).toHaveBeenCalledTimes(1))
    expect(onMark.mock.calls[0]?.[0]).toMatchObject({
      path,
      side: "new",
      start: 3,
      end: 3,
      quote: "const limit = 10",
    })
  })

  for (const range of [" \t3 - 3 ", "3\u00a0–\u00a03"])
    test(`the line field accepts its whitespace-delimited range ${JSON.stringify(range)}`, async () => {
      const onMark = mock((_mark: CodeMark) => {})
      const { files } = await open({ loadDiff: withLine, onMark })
      const path = files[0]?.path as string
      const input = await rtl.screen.findByLabelText(`Ask the agent about lines of ${path}`)
      rtl.fireEvent.change(input, { target: { value: range } })
      rtl.fireEvent.keyDown(input, { key: "Enter" })
      await rtl.waitFor(() => expect(onMark).toHaveBeenCalledTimes(1))
      expect(onMark.mock.calls[0]?.[0]).toMatchObject({ path, side: "new", start: 3, end: 3 })
      expect(FakeCodeView.last?.selected).toMatchObject({ id: path, range: { start: 3, end: 3 } })
    })

  test("the keyboard marks a line from the file header, without a pointer", async () => {
    const onMark = mock((_mark: CodeMark) => {})
    const { files } = await open({ loadDiff: withLine, onMark })
    const path = files[0]?.path as string
    // The file header, with its line field, renders once the code view has drawn its items.
    const input = await rtl.screen.findByLabelText(
      `Ask the agent about lines of ${path}`,
      {},
      { timeout: 5000 },
    )
    rtl.fireEvent.change(input, { target: { value: "3" } })
    rtl.fireEvent.keyDown(input, { key: "Enter" })
    await rtl.waitFor(() => expect(onMark).toHaveBeenCalledTimes(1))
    expect(onMark.mock.calls[0]?.[0]).toMatchObject({ path, side: "new", start: 3, end: 3 })
  })
})

describe("finishing the code review", () => {
  const drafts = (path: string) =>
    [
      {
        id: "c",
        doc: "final",
        quote: "",
        created: 1,
        remark: "Use the constant.",
        anchor: { file: path, side: "new", line: 2 },
        ask: "change",
      },
      {
        id: "q",
        doc: "final",
        quote: "",
        created: 1,
        remark: "Why?",
        anchor: { file: path, side: "new", line: 3 },
        ask: "question",
        delivered: true,
        answer: "Because.",
      },
    ] as never

  test("Finish returns directly without sending drafts or marking unread files viewed", async () => {
    const view = walkthroughView()
    const path = view.slices[0]?.files[0]?.path as string
    const { onClose } = await open({ view, comments: drafts(path) })
    const read = viewedCount("t-1", view)
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Finish code review · 1 request" }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(viewedCount("t-1", view)).toBe(read)
    expect(rtl.screen.queryByRole("dialog", { name: "Finish code review" })).toBeNull()
  })

  test("Escape returns directly without opening a finish menu", async () => {
    const view = walkthroughView()
    const path = view.slices[0]?.files[0]?.path as string
    const { onClose } = await open({ view, comments: drafts(path) })
    rtl.fireEvent.keyDown(window, { key: "Escape" })
    expect(rtl.screen.queryByRole("dialog", { name: "Finish code review" })).toBeNull()
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe("what the agents found, on the lines", () => {
  const findingsOn = (path: string) => [
    {
      id: "fixed",
      by: "Second opinion · Codex",
      file: path,
      line: 2,
      what: "A failed request is metered.",
      state: "fixed" as const,
    },
    {
      id: "kept",
      by: "Security review",
      file: path,
      line: 3,
      what: "The plan is cached per account.",
      state: "kept" as const,
      reason: "Plans change only at the period boundary.",
    },
    {
      id: "open",
      by: "Another reviewer · Codex",
      file: path,
      line: 4,
      what: "A throwing handler skips metering.",
      state: "open" as const,
    },
  ]

  test("each finding is a thread on its line; disagreements and open ones are in Look first", async () => {
    const view = walkthroughView()
    const path = view.slices[0]?.files[0]?.path as string
    await open({ view, notes: findingNotes(findingsOn(path)), onFinding: async () => {} })
    const threads = await rtl.screen.findAllByTestId("finding-thread")
    expect(threads.map((t) => t.querySelector(".rw-ftag")?.textContent)).toEqual([
      "fixed",
      "needs you",
      "needs you",
    ])
    expect(threads[1]?.textContent).toContain("The reviewer still disagrees, so this one is yours.")
    const look = document.querySelector(".rw-gh.look")
    expect(look?.textContent).toBe("Look first2")
  })

  test("Agree with the build dismisses with the build's reason; Not a problem asks why; Make it a change request adopts", async () => {
    const view = walkthroughView()
    const path = view.slices[0]?.files[0]?.path as string
    const onFinding = mock(async (..._args: unknown[]) => {})
    await open({ view, notes: findingNotes(findingsOn(path)), onFinding })
    await rtl.screen.findAllByTestId("finding-thread")
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Agree with the build" }))
    await rtl.waitFor(() => expect(onFinding).toHaveBeenCalledTimes(1))
    expect(onFinding.mock.calls[0]?.slice(1)).toEqual([
      "dismissed",
      "Plans change only at the period boundary.",
    ])
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Not a problem…" }))
    rtl.fireEvent.change(rtl.screen.getByLabelText("Why it is not a problem"), {
      target: { value: "The error middleware meters failures." },
    })
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Save" }))
    await rtl.waitFor(() => expect(onFinding).toHaveBeenCalledTimes(2))
    expect(onFinding.mock.calls[1]?.slice(1)).toEqual([
      "dismissed",
      "The error middleware meters failures.",
    ])
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Reopen" }))
    await rtl.waitFor(() => expect(onFinding).toHaveBeenCalledTimes(3))
    expect(onFinding.mock.calls[2]?.slice(1)).toEqual(["adopted", undefined])
  })

  test("while agents work, findings only say where they stand and ask nothing of the person", async () => {
    const view = walkthroughView()
    const path = view.slices[0]?.files[0]?.path as string
    const noted = { ...findingsOn(path)[2], id: "small", line: 5, state: "noted" as const }
    const notes = findingNotes([...findingsOn(path), noted as never])
    const tags = (threads: HTMLElement[]) =>
      threads.map((t) => t.querySelector(".rw-ftag")?.textContent)
    await open({ view, deciding: false, fixing: true, notes })
    const threads = await rtl.screen.findAllByTestId("finding-thread")
    expect(tags(threads)).toEqual(["fixed", "agents are on it", "agents are on it", "noted"])
    for (const thread of threads) expect(thread.querySelector("button")).toBeNull()
    expect(document.querySelector(".rw-gh.look")).toBeNull()
    // Nobody fixes a finished review's findings: they are open.
    rtl.cleanup()
    await open({ view, deciding: false, notes })
    expect(tags(await rtl.screen.findAllByTestId("finding-thread"))).toEqual([
      "fixed",
      "open",
      "open",
      "noted",
    ])
  })

  test("a file the page names leads back to it; for any other file nothing is offered", async () => {
    const view = walkthroughView()
    const path = view.slices[0]?.files[0]?.path as string
    const show = mock((_path: string) => undefined)
    const onClose = mock(() => undefined)
    await open({ view, word: "Result", shown: { files: [path], show }, onClose })
    const back = await rtl.screen.findAllByRole("button", { name: "Shown in the result" })
    expect(back).toHaveLength(1)
    rtl.fireEvent.click(back[0] as HTMLElement)
    expect(onClose).toHaveBeenCalledTimes(1)
    await rtl.waitFor(() => expect(show).toHaveBeenCalledWith(path))
  })

  test("a file in two parts shows a finding on its newest text, once", async () => {
    const view = walkthroughView()
    const file = view.slices[0]?.files[0]
    if (file === undefined) throw new Error("no file")
    const part = (id: string) => ({
      id,
      stamp: id,
      path: file.path,
      status: "M",
      additions: 1,
      deletions: 0,
      kind: "commit" as const,
      label: id,
    })
    file.parts = [part("one"), part("two")]
    rtl.render(
      <ReviewWorkspace
        taskId="t-1"
        title="x"
        view={view}
        comments={[]}
        notes={findingNotes([findingsOn(file.path)[2] as never])}
        deciding
        loadDiff={async (path) =>
          path === file.path ? patchOf(path) + patchOf(path) : patchOf(path)
        }
        file={null}
        onClose={() => {}}
      />,
    )
    await rtl.waitFor(() =>
      expect(FakeCodeView.last?.items.map((item) => item.annotations?.length ?? 0)).toContain(1),
    )
    const annotated = FakeCodeView.last?.items.filter((item) => item.annotations?.length)
    expect(annotated?.map((item) => item.id)).toEqual([JSON.stringify([file.path, "two"])])
  })
})

describe("moving through the change", () => {
  test("tree selection and explicit Previous/Next follow canonical order; character keys do not change it", async () => {
    const { files } = await open()
    const [a, b] = files.map((f) => f.path)
    rtl.fireEvent.click(rows()[1]?.querySelector(".rw-file-go") as HTMLElement)
    expect(FakeCodeView.last?.scrolled.at(-1)).toBe(b)
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Previous" }))
    expect(FakeCodeView.last?.scrolled.at(-1)).toBe(a)
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Next" }))
    expect(FakeCodeView.last?.scrolled.at(-1)).toBe(b)
    rtl.fireEvent.keyDown(window, { key: "v" })
    expect(rows()[1]?.className).not.toContain("viewed")
    rtl.fireEvent.click(rtl.screen.getByRole("checkbox", { name: `Mark ${b} viewed` }))
    await rtl.waitFor(() => expect(rows()[1]?.className).toContain("viewed"))
  })

  test("⌘K and the other chords are the App's: the walk's k, j and v ignore them", async () => {
    const { files } = await open()
    const b = files[1]?.path
    rtl.fireEvent.click(rows()[1]?.querySelector(".rw-file-go") as HTMLElement)
    expect(FakeCodeView.last?.scrolled.at(-1)).toBe(b)
    rtl.fireEvent.keyDown(window, { key: "k", metaKey: true })
    rtl.fireEvent.keyDown(window, { key: "k", ctrlKey: true })
    rtl.fireEvent.keyDown(window, { key: "v", metaKey: true })
    expect(FakeCodeView.last?.scrolled.at(-1)).toBe(b)
    await rtl.waitFor(() => expect(rows()[1]?.className).not.toContain("viewed"))
  })

  test("opened at a file, it goes there once that file is drawn", async () => {
    const { files } = await open({ file: "src/ui/Stopped.tsx" })
    expect(files.some((f) => f.path === "src/ui/Stopped.tsx")).toBe(true)
    await rtl.waitFor(() => expect(FakeCodeView.last?.scrolled).toContain("src/ui/Stopped.tsx"))
  })

  test("Esc closes it", async () => {
    const { onClose } = await open()
    rtl.fireEvent.keyDown(window, { key: "Escape" })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe("the header's way out", () => {
  // DOCUMENT_POSITION_FOLLOWING: the other node comes later in the document.
  const after = (first: Element, second: Element) =>
    (first.compareDocumentPosition(second) & 4) !== 0

  test("no back link; Exit is the filled button after the viewed count and closes like Esc", async () => {
    const { onClose } = await open({ deciding: false })
    expect(rtl.screen.queryByRole("button", { name: "The change" })).toBeNull()
    const exit = rtl.screen.getByRole("button", { name: "Exit" })
    expect(exit.className).toContain("primary")
    expect(exit.querySelector("svg")).not.toBeNull()
    expect(after(rtl.screen.getByTestId("review-progress"), exit)).toBe(true)
    expect(exit.parentElement?.lastElementChild).toBe(exit)
    rtl.fireEvent.click(exit)
    expect(onClose).toHaveBeenCalledTimes(1)
    rtl.fireEvent.keyDown(window, { key: "Escape" })
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  test("the switch names the stage's other side and leads back to it", async () => {
    const { onClose, files } = await open({ word: "Result" })
    const code = rtl.screen.getByRole("button", { name: `Code · ${files.length} files` })
    expect(code.getAttribute("aria-pressed")).toBe("true")
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Result" }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  test("while a decision waits Finish code review is the exit: the one filled button, no second Exit", async () => {
    const { onClose } = await open({ deciding: true })
    expect(rtl.screen.queryByRole("button", { name: "The change" })).toBeNull()
    expect(rtl.screen.queryByRole("button", { name: "Exit" })).toBeNull()
    expect(rtl.screen.getByRole("button", { name: "Finish code review" }).className).toContain(
      "primary",
    )
    expect(
      rtl.screen
        .getByRole("dialog", { name: "Review the code" })
        .querySelectorAll(".rw-top .primary"),
    ).toHaveLength(1)
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Finish code review" }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe("when a diff or the viewer is missing", () => {
  test("a file whose diff cannot be read is marked unread in the tree; the others are drawn", async () => {
    const view = walkthroughView()
    const files = view.slices.flatMap((s) => s.files)
    const bad = files[0]?.path as string
    rtl.render(
      <ReviewWorkspace
        taskId="t-1"
        title="x"
        view={view}
        comments={[]}
        deciding
        loadDiff={async (path) => {
          if (path === bad) throw new Error("Git could not read the file")
          return patchOf(path)
        }}
        file={null}
        onClose={() => {}}
      />,
    )
    await rtl.waitFor(() => expect(FakeCodeView.last?.items.length).toBe(files.length - 1))
    expect(rows()[0]?.textContent).toContain("unavailable")
  })

  test("a viewer that cannot be fetched says what to do instead", async () => {
    loadDiffsFrom(async () => {
      throw new Error("offline")
    }, null)
    rtl.render(
      <ReviewWorkspace
        taskId="t-1"
        title="x"
        view={walkthroughView()}
        comments={[]}
        deciding
        loadDiff={async (path) => patchOf(path)}
        file={null}
        onClose={() => {}}
      />,
    )
    expect((await rtl.screen.findByRole("alert")).textContent).toContain(
      "The diff viewer could not be loaded",
    )
  })
})
