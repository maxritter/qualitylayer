// The Code side while agents write: one read shared by everything that names the code, an opened file
// that stands still until the person asks for the newest, a version that can no longer be read replaced
// by the one there is, and where a comment on a line goes.

import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import type { WalkFile, Walkthrough } from "../../src/core/review/walkthrough.ts"
import type { TaskDetail } from "../../src/ui/api.ts"
import type { MarkRoute } from "../../src/ui/review-workspace/Host.tsx"
import type { CodeMark } from "../../src/ui/review-workspace/ReviewWorkspace.tsx"
import type { WalkthroughApi } from "../../src/ui/timeline/walkthrough-api.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { FakeCodeView, fakeDiffs } from "../helpers/fake-diffs.ts"
import { detail } from "../helpers/uiFixtures.ts"
import { walkthroughView } from "../helpers/walkthroughView.ts"

const rtl = await mountDom()
const { ReviewWorkspaceHost } = await import("../../src/ui/review-workspace/Host.tsx")
const { CodeSwitch } = await import("../../src/ui/review-workspace/CodeSwitch.tsx")
const { openReviewWorkspace } = await import("../../src/ui/review-workspace/open.ts")
const { loadDiffsFrom } = await import("../../src/ui/review-workspace/load.ts")
const { newerThan, takeFiles, findingsFor } = await import(
  "../../src/ui/review-workspace/freshness.ts"
)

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

const file = (path: string, version: string, over: Partial<WalkFile> = {}): WalkFile => ({
  path,
  status: "M",
  additions: null,
  deletions: null,
  stamp: `stamp-${version}`,
  content: `text-${version}`,
  tasks: [],
  ...over,
})

function change(files: WalkFile[], over: Partial<Walkthrough> = {}): Walkthrough {
  const base = walkthroughView()
  const [first] = base.slices
  if (!first) throw new Error("no slice")
  return {
    ...base,
    changeScope: { pending: [], workingFiles: [] },
    slices: [{ ...first, files }],
    decided: [],
    fixes: [],
    ...over,
  }
}

const patchOf = (path: string, revision = "") =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n+3 read ${revision}`

/** A task page: its switch, its code holder, and a server whose change the test moves. */
function page(first: Walkthrough, over: Partial<TaskDetail> = {}) {
  let now = first
  const task = detail({ id: "code-task", stage: "implement", ...over })
  const walkthrough = mock(async () => now)
  const fileDiff = mock(
    async (_id: string, path: string, options: { revision?: string } = {}): Promise<string> =>
      patchOf(path, options.revision),
  )
  const buildComment = mock(async (): Promise<unknown> => ({ comment: { id: "c1-a" } }))
  const putComments = mock(async () => [])
  const api = {
    walkthrough,
    fileDiff,
    buildComment,
    putComments,
    config: async () => ({ editor: "vscode" }),
    putConfig: async () => ({}),
    reviewFileSource: async () => ({}),
  } as unknown as WalkthroughApi
  const onMark = mock((_mark: CodeMark, _route: MarkRoute) => {})
  const reload = mock(() => {})
  const draw = (activity: number) => (
    <>
      <CodeSwitch taskId={task.id} word="Progress" />
      <ReviewWorkspaceHost
        task={task}
        api={api}
        activity={activity}
        reload={reload}
        onMark={onMark}
      />
    </>
  )
  const view = rtl.render(draw(0))
  let activity = 0
  return {
    task,
    view,
    walkthrough,
    fileDiff,
    buildComment,
    putComments,
    onMark,
    reload,
    /** The agent wrote: the server has a newer change and the page hears of it. */
    wrote: async (next: Walkthrough) => {
      now = next
      const reads = walkthrough.mock.calls.length
      activity++
      view.rerender(draw(activity))
      await rtl.waitFor(() => expect(walkthrough.mock.calls.length).toBeGreaterThan(reads))
      await rtl.act(async () => {})
    },
  }
}

const drawn = () =>
  [...document.querySelectorAll<HTMLElement>("section[data-file]")].map((e) => e.dataset.file)
const shownPatches = () => JSON.stringify(FakeCodeView.last?.items ?? [])
const row = (path: string) =>
  document.querySelector<HTMLButtonElement>(`.rw-file-go[title="${path}"]`) as HTMLButtonElement

describe("the switch on a stage", () => {
  test("it appears with the first changed file, counts them, and opens the code", async () => {
    const at = page(change([]))
    await rtl.waitFor(() => expect(at.walkthrough).toHaveBeenCalled())
    expect(at.view.queryByTestId("code-switch")).toBeNull()
    await at.wrote(change([file("src/a.ts", "1")]))
    const code = await at.view.findByRole("button", { name: "Code · 1 file" })
    expect(code.getAttribute("aria-pressed")).toBe("false")
    rtl.fireEvent.click(code)
    const workspace = await rtl.screen.findByTestId("review-workspace")
    // The same switch stands in the code's header and leads back.
    rtl.fireEvent.click(rtl.within(workspace).getByRole("button", { name: "Progress" }))
    expect(rtl.screen.queryByTestId("review-workspace")).toBeNull()
  })

  test("a file no record names counts too: an agent without edit hooks still has a Code side", async () => {
    const at = page(
      change([], { slices: [], untraced: [file("src/x.ts", "1", { untraced: true })] }),
    )
    await at.view.findByRole("button", { name: "Code · 1 file" })
  })
})

describe("while agents write", () => {
  test("the open file stays, a line says what is newer, and Show newest takes it", async () => {
    const at = page(change([file("src/a.ts", "1"), file("src/b.ts", "1")]))
    await at.view.findByTestId("code-switch")
    await rtl.act(async () => openReviewWorkspace(at.task.id))
    // One file at a time during the build: only what is read is loaded.
    await rtl.waitFor(() => expect(drawn()).toEqual(["src/a.ts"]))
    expect(at.fileDiff).toHaveBeenCalledTimes(1)
    expect(rtl.screen.queryByTestId("newer-version")).toBeNull()
    await at.wrote(change([file("src/a.ts", "2"), file("src/b.ts", "2"), file("src/c.ts", "1")]))
    const note = await rtl.screen.findByTestId("newer-version")
    expect(note.textContent).toBe("Newer version of 3 files · Show newest")
    expect(shownPatches()).toContain("read stamp-1")
    expect(row("src/a.ts").querySelector(".rw-new")).not.toBeNull()
    expect(row("src/c.ts")).toBeNull()
    rtl.fireEvent.click(rtl.within(note).getByRole("button", { name: "Show newest" }))
    await rtl.waitFor(() => expect(shownPatches()).toContain("read stamp-2"))
    expect(drawn()).toEqual(["src/a.ts"])
    expect(row("src/c.ts")).not.toBeNull()
    expect(rtl.screen.queryByTestId("newer-version")).toBeNull()
  })

  test("a commit of the same text is nothing new", async () => {
    const at = page(change([file("src/a.ts", "1")]))
    await at.view.findByTestId("code-switch")
    await rtl.act(async () => openReviewWorkspace(at.task.id))
    await rtl.waitFor(() => expect(drawn()).toEqual(["src/a.ts"]))
    await at.wrote(change([file("src/a.ts", "1", { stamp: "stamp-committed" })]))
    expect(rtl.screen.queryByTestId("newer-version")).toBeNull()
  })

  test("another file opens as it is now, while the rest stays as it was opened", async () => {
    const at = page(change([file("src/a.ts", "1"), file("src/b.ts", "1")]))
    await at.view.findByTestId("code-switch")
    await rtl.act(async () => openReviewWorkspace(at.task.id))
    await rtl.waitFor(() => expect(drawn()).toEqual(["src/a.ts"]))
    await at.wrote(change([file("src/a.ts", "2"), file("src/b.ts", "2")]))
    await rtl.screen.findByTestId("newer-version")
    rtl.fireEvent.click(row("src/b.ts"))
    await rtl.waitFor(() => expect(drawn()).toEqual(["src/b.ts"]))
    expect(shownPatches()).toContain("read stamp-2")
    expect(rtl.screen.getByTestId("newer-version").textContent).toContain("1 file ·")
  })

  test("a version that can no longer be read gives way to the one there is; Try again reads anew", async () => {
    const at = page(change([file("src/a.ts", "1")]))
    at.fileDiff.mockImplementation(async (_id, path, options = {}) => {
      if (options.revision === "stamp-1") throw new Error("The file revision changed.")
      return patchOf(path, options.revision)
    })
    await at.view.findByTestId("code-switch")
    await rtl.act(async () => openReviewWorkspace(at.task.id))
    const again = await rtl.screen.findByRole("button", { name: "Try again" })
    // The page has not heard of the edit yet: Try again asks for the change, not for the lost version.
    at.walkthrough.mockImplementation(async () => change([file("src/a.ts", "2")]))
    rtl.fireEvent.click(again)
    await rtl.waitFor(() => expect(shownPatches()).toContain("read stamp-2"))
    expect(rtl.screen.queryByRole("button", { name: "Try again" })).toBeNull()
  })
})

describe("a comment on a line", () => {
  const draft = { text: "Use the constant.", files: [], id: "d1" }
  async function marked(over: Partial<TaskDetail>) {
    const at = page(
      change([
        file("src/a.ts", "1", {
          parts: [
            {
              id: "p1",
              stamp: "part-1",
              path: "src/a.ts",
              status: "M",
              additions: null,
              deletions: null,
              kind: "working",
              label: "All edits",
            },
          ],
        }),
      ]),
      over,
    )
    await at.view.findByTestId("code-switch")
    await rtl.act(async () => openReviewWorkspace(at.task.id))
    await rtl.waitFor(() => expect(drawn()).toEqual(["src/a.ts"]))
    FakeCodeView.last?.press("src/a.ts", 3)
    await rtl.waitFor(() => expect(at.onMark).toHaveBeenCalled())
    return { at, route: at.onMark.mock.calls[0]?.[1] as MarkRoute }
  }

  test("while agents work it is stored and wakes the agent; without an open session it is queued", async () => {
    const { at, route } = await marked({ stage: "implement" })
    expect(route.keep).toBeUndefined()
    at.buildComment.mockImplementation(async () => ({
      comment: { id: "c1-a" },
      wake: { status: "delivered", runId: "r", mode: "injected" },
    }))
    expect(await route.send?.(draft)).toEqual({ status: "delivered", where: "conversation" })
    const [id, place, words] = at.buildComment.mock.calls[0] as unknown as [string, object, string]
    expect([id, words]).toEqual([at.task.id, "Use the constant."])
    expect(place).toMatchObject({ kind: "diff", id: "src/a.ts", line: 3 })
    at.buildComment.mockImplementation(async () => ({
      comment: { id: "c2-a" },
      wake: { status: "queued-for-external", canTakeOverInApp: false, copyCommand: "" },
    }))
    expect(await route.send?.(draft)).toEqual({ status: "queued", where: "conversation" })
    expect(at.putComments).not.toHaveBeenCalled()
  })

  test("at the final review it is a draft that goes with the decision, on the version shown", async () => {
    const { at, route } = await marked({
      stage: "verify",
      gate: { id: "g", target: "final", decision: "pending" } as TaskDetail["gate"],
    })
    expect(route.send).toBeUndefined()
    expect(await route.keep?.(draft)).toEqual({ status: "kept", where: "page" })
    const saved = at.putComments.mock.calls[0] as unknown as [string, string, unknown[]]
    expect(saved[1]).toBe("final")
    expect(saved[2].at(-1)).toMatchObject({
      remark: "Use the constant.",
      ask: "change",
      anchor: { file: "src/a.ts", side: "new", line: 3, stamp: "part-1" },
    })
    expect(at.buildComment).not.toHaveBeenCalled()
    const files = [new File(["x"], "x.png")]
    expect(await route.keep?.({ ...draft, files })).toMatchObject({ status: "failed" })
  })

  test("a comment stands under its line with where it is, and an answer of the agent", async () => {
    const comments = [
      {
        id: "c1",
        doc: "build",
        quote: "",
        remark: "Name it.",
        created: 1,
        build: { kind: "diff", id: "src/a.ts", line: 3 },
        delivered: true,
        pickedAt: 2,
        answer: "Renamed to limit.",
        answered: 3,
      },
    ] as unknown as TaskDetail["comments"]
    await marked({ stage: "implement", comments })
    const thread = await rtl.screen.findByTestId("comment-thread")
    expect(thread.textContent).toContain("You · line 3done")
    expect(thread.textContent).toContain("Name it.")
    expect(thread.textContent).toContain("Renamed to limit.")
  })
})

test("a pull request review shows each drafted comment on its line, and reads the reviewed commits", async () => {
  const reviewed = change([], {
    slices: [],
    decided: [file("src/a.ts", "1")],
    changeScope: { candidate: true, range: "f".repeat(40), pending: [], workingFiles: [] },
  })
  const at = page(reviewed, {
    stage: "verify",
    factoryRun: {
      status: "waiting-human",
      pinnedSpec: { kind: "review", blueprint: { stages: {} } },
      attempts: [
        {
          attemptId: "a1",
          gates: [],
          output:
            "## Summary\nOne thing to fix.\n\n### `src/a.ts:3` blocks the merge\nThe limit is wrong.\n",
        },
      ],
    } as unknown as TaskDetail["factoryRun"],
  })
  await at.view.findByRole("button", { name: "Code · 1 file" })
  await rtl.act(async () => openReviewWorkspace(at.task.id))
  const thread = await rtl.screen.findByTestId("draft-thread")
  expect(thread.textContent).toContain("The limit is wrong.")
  expect(thread.textContent).toContain("not posted")
  expect(rtl.within(thread).getByRole("button", { name: "Copy" })).toBeTruthy()
  expect(at.fileDiff.mock.calls[0]?.[2]).toMatchObject({ checked: "f".repeat(40) })
  // Someone else's code: nothing here is sent to an agent.
  FakeCodeView.last?.press("src/a.ts", 3)
  expect(at.onMark).not.toHaveBeenCalled()
})

describe("what is newer", () => {
  const shown = change([file("a", "1"), file("b", "1"), file("gone", "1")])
  const latest = change([file("a", "2"), file("b", "1"), file("new", "1")])

  test("changed, added and removed files are told apart by what they hold", () => {
    expect(newerThan(shown, latest)).toEqual({ changed: ["a"], added: ["new"], removed: ["gone"] })
    expect(newerThan(shown, shown)).toEqual({ changed: [], added: [], removed: [] })
  })

  test("taking files replaces only those, and drops one that left the change", () => {
    const taken = takeFiles(shown, latest, ["a", "gone"])
    expect(taken.slices[0]?.files.map((each) => [each.path, each.content])).toEqual([
      ["a", "text-2"],
      ["b", "text-1"],
    ])
  })

  test("findings are today's, except on text shown as it was", () => {
    const finding = (path: string, what: string) =>
      ({ id: what, by: "Tests", file: path, line: 1, what, state: "open" }) as const
    const before = { ...shown, findings: [finding("a", "old a"), finding("b", "old b")] }
    const now = { ...latest, findings: [finding("a", "new a"), finding("b", "new b")] }
    const newer = newerThan(before, now)
    expect(findingsFor(before, now, newer)?.map((each) => each.what)).toEqual(["new b", "old a"])
  })
})
