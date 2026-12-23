// A file on its own: anything on the task page can ask for the Review workspace at one file (a Files
// row, a Conversation chip, a file ⌘K lists), at any stage. The task page holds the workspace, reads
// the change when it is asked, and opens at that file; an unavailable target keeps its notice without
// opening an unrelated file. Each file's header has its mark and Open in the editor the person chose.

import { afterAll, afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { FakeCodeView, fakeDiffs } from "../helpers/fake-diffs.ts"
import { walkthroughView } from "../helpers/walkthroughView.ts"

const rtl: Rtl = await mountDom()
const { ReviewWorkspaceHost } = await import("../../src/ui/review-workspace/Host.tsx")
const { openReviewWorkspace } = await import("../../src/ui/review-workspace/open.ts")
const { changedFileOf } = await import("../../src/ui/review-workspace/target.ts")
const { Say, OpensContext } = await import("../../src/ui/agent-window/conversation/Say.tsx")
const { taskConversationActions } = await import(
  "../../src/ui/agent-window/conversation/actions.ts"
)
const { loadDiffsFrom } = await import("../../src/ui/review-workspace/load.ts")
const { createDemoApi } = await import("../../src/ui/demo/api.ts")
const { DEMO_TASK_ID } = await import("../../src/ui/demo/task/index.ts")
const { DEMO_DIFF_FILE } = await import("../../src/ui/demo/task/walkthrough.ts")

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

const OTHER = "services/aggregator/src/window.ts"
const BILLING = "services/billing/src/alert-email.ts"

async function host(
  options: {
    walkthrough?: () => Promise<unknown>
    mounted?: boolean
    fileDiff?: (id: string, path: string) => Promise<string>
  } = {},
) {
  const demo = createDemoApi(() => {}, "plan", {}, "verify")
  const task = await demo.api.task(DEMO_TASK_ID)
  const own = demo.api.walkthrough
  const read = mock(options.walkthrough ?? (() => own?.(DEMO_TASK_ID)))
  const openIn = mock(async (_id: string, _editor: string, _file: string) => {})
  const api = Object.assign(demo.api, { walkthrough: read, openIn })
  if (options.fileDiff) api.fileDiff = options.fileDiff
  const draw = () =>
    rtl.render(<ReviewWorkspaceHost task={task} api={api} activity={0} reload={undefined} />)
  const view = options.mounted === false ? null : draw()
  return { view, draw, task, api, read, openIn }
}

const workspace = () => rtl.screen.findByTestId("review-workspace")
const current = () =>
  document.querySelector('.rw-file-go[aria-current="true"]')?.getAttribute("title")

describe("which file is meant", () => {
  test("a Conversation basename resolves only one owned file, with exact-path precedence", () => {
    const hook = "src/cli/commands/hook.ts"
    expect(changedFileOf([hook, "src/cli/commands/question.ts"], "hook.ts")).toBe(hook)
    expect(changedFileOf([hook, "tests/hook.ts"], "hook.ts")).toBeNull()
    expect(changedFileOf(["hook.ts", hook], "hook.ts")).toBe("hook.ts")
    expect(changedFileOf(["src/unrelated.ts"], "hook.ts")).toBeNull()
  })
  test("a path as the project writes it, with ./, or absolute, is the changed file it ends with", () => {
    const changed = ["src/a.ts", "app/src/a.ts", "README.md"]
    expect(changedFileOf(changed, "src/a.ts")).toBe("src/a.ts")
    expect(changedFileOf(changed, "./src/a.ts")).toBe("src/a.ts")
    expect(changedFileOf(changed, "/Users/me/work/repo/app/src/a.ts")).toBe("app/src/a.ts")
    expect(changedFileOf(changed, "C:\\repo\\README.md")).toBe("README.md")
    expect(changedFileOf(changed, "src/b.ts")).toBeNull()
    expect(changedFileOf(changed, null)).toBeNull()
    // A name that merely ends the same way is not the file.
    expect(changedFileOf(changed, "/repo/xsrc/a.ts")).toBeNull()
  })
})

test("an unreadable walkthrough stays an explicit retryable error and never becomes empty success", async () => {
  let failed = true
  const { task, read } = await host({
    walkthrough: async () => {
      if (failed) throw new Error("Owned patch unavailable")
      return walkthroughView()
    },
  })
  rtl.act(() => openReviewWorkspace(task.id, null))
  const alert = await rtl.screen.findByRole("alert")
  expect(alert.textContent).toContain("Couldn't load changes")
  expect(rtl.screen.queryByText("No changes against the base yet.")).toBeNull()
  expect(rtl.screen.queryByText("0 of 0 viewed")).toBeNull()
  expect((rtl.screen.getByRole("button", { name: "Exit" }) as HTMLButtonElement).disabled).toBe(
    false,
  )
  expect(rtl.screen.queryByRole("button", { name: "The change" })).toBeNull()
  failed = false
  rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Try again" }))
  await rtl.waitFor(() => expect(FakeCodeView.last?.items.length).toBeGreaterThan(0))
  expect(read).toHaveBeenCalledTimes(2)
})

test("the actual Implement Conversation chip opens its uniquely owned hook path through the host", async () => {
  const own = walkthroughView()
  const file = own.slices[0]?.files[1]
  if (!file) throw new Error("missing fixture file")
  file.path = "src/cli/commands/hook.ts"
  const { task } = await host({
    walkthrough: async () => own,
    fileDiff: async (_id, path) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n`,
  })
  task.stage = "implement"
  task.gate = null
  const go = mock(() => {})
  const actions = taskConversationActions(go, { view: "task", id: task.id, doc: "02-implement.md" })
  const view = rtl.render(
    <OpensContext value={{ file: (path) => actions.openFile?.(task.id, path) }}>
      <Say text="Inspect `hook.ts` next." />
    </OpensContext>,
  )
  rtl.fireEvent.click(view.getByRole("button", { name: "Open hook.ts" }))
  await workspace()
  await rtl.waitFor(() => expect(FakeCodeView.last?.scrolled).toContain(file.path))
  expect(current()).toBe(file.path)
  expect(rtl.screen.queryByTestId("review-missing")).toBeNull()
  expect(go).not.toHaveBeenCalled()
})

describe("the workspace on the task page", () => {
  test("the page reads the change once, and nothing is drawn until the workspace is asked for", async () => {
    const { read } = await host()
    await rtl.waitFor(() => expect(read).toHaveBeenCalledTimes(1))
    expect(document.querySelector('[data-testid="review-workspace"]')).toBeNull()
  })

  test("asked at a file, it opens at that file without reading the change again", async () => {
    const { read } = await host()
    await rtl.act(async () => openReviewWorkspace(DEMO_TASK_ID, DEMO_DIFF_FILE))
    await workspace()
    await rtl.waitFor(() => expect(FakeCodeView.last?.scrolled).toContain(DEMO_DIFF_FILE))
    expect(current()).toBe(DEMO_DIFF_FILE)
    expect(read).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[data-testid="review-missing"]')).toBeNull()
  })

  test("asked with an absolute path, it opens at the changed file that path ends with", async () => {
    await host()
    await rtl.act(async () => openReviewWorkspace(DEMO_TASK_ID, `/Users/me/work/${OTHER}`))
    await workspace()
    await rtl.waitFor(() => expect(FakeCodeView.last?.scrolled).toContain(OTHER))
    expect(current()).toBe(OTHER)
  })

  test("asked at no file, it opens at the first", async () => {
    await host()
    await rtl.act(async () => openReviewWorkspace(DEMO_TASK_ID))
    await workspace()
    const first = document.querySelector(".rw-file-go")?.getAttribute("title")
    expect(current()).toBe(first as string)
    expect(FakeCodeView.last?.scrolled ?? []).toEqual([])
  })

  test("a file outside the change keeps its notice without selecting an unrelated file", async () => {
    await host()
    await rtl.act(async () => openReviewWorkspace(DEMO_TASK_ID, "docs/untouched.md"))
    await workspace()
    const note = await rtl.screen.findByTestId("review-missing")
    expect(note.textContent).toContain("docs/untouched.md is not part of this change")
    expect(current()).toBeUndefined()
    expect(FakeCodeView.last?.items ?? []).toEqual([])
  })

  test("a task with no changes opens an empty workspace that says so", async () => {
    const empty = { ...walkthroughView(), slices: [], decided: [], fixes: [] }
    empty.totals = { ...empty.totals, files: 0, additions: 0, deletions: 0 }
    await host({ walkthrough: async () => empty })
    await rtl.act(async () => openReviewWorkspace(DEMO_TASK_ID, "src/a.ts"))
    expect((await rtl.screen.findByTestId("review-empty")).textContent).toContain(
      "No changes against the base yet",
    )
    expect(document.querySelector(".rw-row")).toBeNull()
  })

  test("an ask for another task is not this page's", async () => {
    await host()
    await rtl.act(async () => openReviewWorkspace("other-task", "src/a.ts"))
    expect(document.querySelector('[data-testid="review-workspace"]')).toBeNull()
  })

  test("a page that was still opening takes an ask made a moment before it mounted", async () => {
    const { draw } = await host({ mounted: false })
    openReviewWorkspace(DEMO_TASK_ID, OTHER)
    await rtl.act(async () => {
      draw()
    })
    await workspace()
    await rtl.waitFor(() => expect(current()).toBe(OTHER))
  })

  test("an ask nobody took is let go: a page that opens later does not pop the workspace up", async () => {
    const { draw } = await host({ mounted: false })
    const now = spyOn(Date, "now")
    const real = Date.now()
    now.mockReturnValue(real)
    openReviewWorkspace(DEMO_TASK_ID, OTHER)
    now.mockReturnValue(real + 10_000)
    await rtl.act(async () => {
      draw()
    })
    now.mockRestore()
    expect(document.querySelector('[data-testid="review-workspace"]')).toBeNull()
  })

  test("Esc closes it, and the next ask opens it at another file", async () => {
    await host()
    await rtl.act(async () => openReviewWorkspace(DEMO_TASK_ID, OTHER))
    await workspace()
    rtl.fireEvent.keyDown(window, { key: "Escape" })
    await rtl.waitFor(() =>
      expect(document.querySelector('[data-testid="review-workspace"]')).toBeNull(),
    )
    await rtl.act(async () => openReviewWorkspace(DEMO_TASK_ID, DEMO_DIFF_FILE))
    await workspace()
    await rtl.waitFor(() => expect(current()).toBe(DEMO_DIFF_FILE))
  })
})

describe("a file's mark and Open", () => {
  test("the tree and the header carry the file's mark", async () => {
    await host()
    await rtl.act(async () => openReviewWorkspace(DEMO_TASK_ID, DEMO_DIFF_FILE))
    await workspace()
    const row = document.querySelector(`.rw-file-go[title="${DEMO_DIFF_FILE}"]`) as HTMLElement
    expect(row.querySelector(".q-fic")?.getAttribute("data-kind")).toBe("ts")
    await rtl.waitFor(() =>
      expect(
        document.querySelector(`[data-file="${DEMO_DIFF_FILE}"] .q-fic`)?.getAttribute("data-kind"),
      ).toBe("ts"),
    )
  })

  test("Open on a header opens that file in the editor the setting names, with its mark", async () => {
    const { api, task, openIn } = await host()
    await api.putConfig({ editor: "cursor" })
    await rtl.act(async () => openReviewWorkspace(DEMO_TASK_ID, DEMO_DIFF_FILE))
    await workspace()
    const button = (
      await rtl.screen.findAllByRole("button", {
        name: `Open ${DEMO_DIFF_FILE} in Cursor`,
      })
    )[0] as HTMLElement
    expect(button.querySelector('[data-agent-mark="cursor"]')).not.toBeNull()
    rtl.fireEvent.click(button)
    await rtl.waitFor(() => expect(openIn).toHaveBeenCalledWith(task.id, "cursor", DEMO_DIFF_FILE))
  })

  test("with no choice made it is VS Code, with its own mark", async () => {
    await host()
    await rtl.act(async () => openReviewWorkspace(DEMO_TASK_ID, DEMO_DIFF_FILE))
    await workspace()
    const button = (
      await rtl.screen.findAllByRole("button", {
        name: `Open ${DEMO_DIFF_FILE} in VS Code`,
      })
    )[0] as HTMLElement
    expect(button.querySelector('[data-editor-mark="vscode"]')).not.toBeNull()
  })
})

describe("the tree's filter", () => {
  test("narrows the files by words in their path, drops empty slices and says when nothing is left", async () => {
    await host()
    await rtl.act(async () => openReviewWorkspace(DEMO_TASK_ID))
    await workspace()
    const all = document.querySelectorAll(".rw-row").length
    const filter = rtl.screen.getByRole("searchbox", { name: "Filter files" })
    rtl.fireEvent.change(filter, { target: { value: "alert-email" } })
    const rows = [...document.querySelectorAll<HTMLElement>(".rw-row")]
    expect(rows.map((row) => row.querySelector<HTMLButtonElement>(".rw-file-go")?.title)).toEqual([
      BILLING,
    ])
    expect(document.querySelectorAll(".rw-group")).toHaveLength(1)
    expect(all).toBeGreaterThan(rows.length)
    rtl.fireEvent.change(filter, { target: { value: "no such file" } })
    expect(document.querySelectorAll(".rw-row")).toHaveLength(0)
    expect(document.querySelector(".rw-none")?.textContent).toContain("No changed file matches")
    rtl.fireEvent.change(filter, { target: { value: "" } })
    expect(document.querySelectorAll(".rw-row")).toHaveLength(all)
  })
})

describe("Finish code review", () => {
  test("closes directly without opening a second dialog", async () => {
    await host()
    await rtl.act(async () => openReviewWorkspace(DEMO_TASK_ID))
    const dialog = await workspace()
    const button = rtl.within(dialog).getByRole("button", { name: /^Finish code review/ })
    button.focus()
    rtl.fireEvent.click(button)
    await rtl.waitFor(() =>
      expect(document.querySelector('[aria-label="Finish code review"][role="dialog"]')).toBeNull(),
    )
    await rtl.waitFor(() =>
      expect(document.querySelector('[data-testid="review-workspace"]')).toBeNull(),
    )
  })
})
