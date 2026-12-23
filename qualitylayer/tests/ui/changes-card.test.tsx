// The Files tab's branch and changes card: its branch and pull request, the changes with their marks
// and counts, Review the code, and Open in the editor the person chose. Every state of it: clean,
// changes, a large file, no pull request, a pull request with checks, a read that failed.

import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import type { Config } from "../../src/core/config-values.ts"
import type { PullRequestLife } from "../../src/core/ship/pr-words.ts"
import type { Changes } from "../../src/ui/api.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { detail } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { ChangesCard } = await import("../../src/ui/files/ChangesCard.tsx")
const { Toaster } = await import("sonner")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const file = (path: string, additions: number, deletions: number) => ({
  path,
  status: "M",
  additions,
  deletions,
})

const FILES = [
  file("services/invoicing/src/proration.ts", 142, 31),
  file("services/invoicing/src/usage.ts", 88, 12),
  file("gateway/meter.go", 46, 9),
  file("billing/limits.ts", 61, 4),
  file("tests/invoicing/proration.test.ts", 75, 0),
]

const changes = (patch: Partial<Changes> = {}): Changes => ({
  base: "abc",
  head: "def",
  files: FILES,
  commits: [],
  uncommitted: [],
  diff: "",
  ...patch,
})

const life = (over: Partial<PullRequestLife> = {}): PullRequestLife =>
  ({
    url: "https://github.com/acme/web/pull/88",
    number: 88,
    state: "open",
    head: "abc",
    base: "main",
    branch: "rotate-api-keys",
    checks: [{ name: "CI", result: "passed", detail: "success" }],
    threads: [],
    changesRequested: false,
    reviewers: [],
    stats: null,
    readAt: 1,
    followed: true,
    waiting: {
      threads: 0,
      threadIds: [],
      failing: 0,
      changes: false,
      fixReady: false,
      left: false,
      since: null,
    },
    ...over,
  }) as PullRequestLife

function stubApi(read: Changes | Error = changes(), editor: Config["editor"] = "vscode") {
  return {
    changes: mock(async () => {
      if (read instanceof Error) throw read
      return read
    }),
    config: mock(async () => ({ editor }) as Config),
    putConfig: mock(async () => ({}) as Config),
    openIn: mock(async () => undefined),
  }
}

async function drawn(
  api = stubApi(),
  task = detail({ branch: "feat/usage-billing" }),
  onReview = mock((_file: string | null) => {}),
) {
  const view = rtl.render(
    <>
      <ChangesCard task={task} api={api} version={0} onReview={onReview} />
      <Toaster />
    </>,
  )
  return { view, api, task, onReview }
}

const card = () => rtl.screen.getByTestId("changes-card")
const rowNames = () =>
  [...card().querySelectorAll<HTMLButtonElement>(".chg-files button")].map((b) => b.title)

describe("the branch row", () => {
  test("names the branch and, with no pull request, says so", async () => {
    await drawn()
    expect(rtl.screen.getByTestId("card-branch").textContent).toBe("feat/usage-billing")
    expect(card().textContent).toContain("no pull request yet")
    expect(rtl.screen.queryByTestId("card-pull-request")).toBeNull()
  })

  test("a pull request shows its number as a link and where its checks stand", async () => {
    for (const [checks, words] of [
      [[{ name: "CI", result: "passed", detail: "x" }], "checks passed"],
      [[{ name: "CI", result: "failed", detail: "x" }], "a check failed"],
      [[{ name: "CI", result: "running", detail: "x" }], "checks running"],
    ] as const) {
      await drawn(stubApi(), detail({ pullRequest: life({ checks: [...checks] }) }))
      const note = rtl.screen.getByTestId("card-pull-request")
      expect(note.textContent).toContain("#88")
      expect(note.textContent).toContain(words)
      expect(note.querySelector("a")?.getAttribute("href")).toBe(
        "https://github.com/acme/web/pull/88",
      )
      expect(card().textContent).not.toContain("no pull request yet")
      rtl.cleanup()
    }
  })

  test("a merged pull request says merged", async () => {
    await drawn(stubApi(), detail({ pullRequest: life({ state: "merged" }) }))
    expect(rtl.screen.getByTestId("card-pull-request").textContent).toContain("merged")
  })

  test("a task with no branch yet does not invent one", async () => {
    await drawn(stubApi(), detail({ branch: null }))
    expect(rtl.screen.queryByTestId("card-branch")).toBeNull()
    expect(card().textContent).toContain("No branch yet")
  })
})

describe("the changes", () => {
  test("none yet: the card says so and offers no review", async () => {
    await drawn(stubApi(changes({ files: [] })))
    await rtl.screen.findByTestId("changes-clean")
    expect(rtl.screen.queryByText("Review the code")).toBeNull()
    expect(rtl.screen.getByRole("button", { name: "Open in VS Code" })).toBeTruthy()
    // Nothing to view, so no View changes beside Open.
    expect(rtl.screen.queryByTestId("card-view-changes")).toBeNull()
  })

  test("reading the changes is said while they are read", async () => {
    const api = stubApi()
    api.changes = mock(() => new Promise<Changes>(() => {}))
    await drawn(api)
    expect(rtl.screen.getByRole("status").textContent).toContain("Reading the changes")
  })

  test("the totals, and the first three files with a mark each and their counts", async () => {
    await drawn()
    const line = await rtl.screen.findByTestId("changes-line")
    expect(line.textContent).toContain("5 changed files")
    expect(line.querySelector(".chg-add")?.textContent).toBe("+412")
    expect(line.querySelector(".chg-del")?.textContent).toBe("−56")
    expect(rowNames()).toEqual(FILES.slice(0, 3).map((f) => f.path))
    const first = card().querySelector(".chg-files button") as HTMLElement
    expect(first.querySelector(".q-fic")?.getAttribute("data-kind")).toBe("ts")
    expect(first.querySelector(".chg-add")?.textContent).toBe("+142")
    expect(first.querySelector(".chg-del")?.textContent).toBe("−31")
    expect(first.querySelector(".chg-dir")?.textContent).toBe("services/invoicing/src/")
    expect(first.querySelector(".chg-name")?.textContent).toBe("proration.ts")
  })

  test("Show all lists every file, and Show fewer goes back", async () => {
    await drawn()
    rtl.fireEvent.click(await rtl.screen.findByRole("button", { name: "Show all 5 files" }))
    expect(rowNames()).toHaveLength(5)
    // A file that removed nothing shows no minus.
    const last = card().querySelectorAll(".chg-files button")[4] as HTMLElement
    expect(last.querySelector(".chg-del")?.textContent).toBe("")
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Show fewer" }))
    expect(rowNames()).toHaveLength(3)
  })

  test("65 files all stay in one list the card scrolls inside, and the totals count them all", async () => {
    const many = Array.from({ length: 65 }, (_, at) => file(`src/part-${at}.ts`, at + 1, 1))
    await drawn(stubApi(changes({ files: many })))
    rtl.fireEvent.click(await rtl.screen.findByRole("button", { name: "Show all 65 files" }))
    expect(card().querySelectorAll(".chg-files")).toHaveLength(1)
    expect(rowNames()).toHaveLength(65)
    expect(rtl.screen.getByTestId("changes-line").textContent).toContain("65 changed files")
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Show fewer" }))
    expect(rowNames()).toHaveLength(3)
  })

  test("a new file nobody could count is a large file, without counts, and out of the totals", async () => {
    await drawn(
      stubApi(
        changes({
          files: [file("a.ts", 10, 2)],
          untracked: ["assets/replay.mov", "notes.md"],
          untrackedLines: { "notes.md": 6 },
        }),
      ),
    )
    const line = await rtl.screen.findByTestId("changes-line")
    expect(line.textContent).toContain("3 changed files")
    expect(line.querySelector(".chg-add")?.textContent).toBe("+16")
    const rows = [...card().querySelectorAll<HTMLElement>(".chg-files button")]
    const large = rows.find((row) => row.title === "assets/replay.mov")
    expect(large?.textContent).toContain("large file")
    expect(large?.querySelector(".chg-add")).toBeNull()
    expect(large?.querySelector(".chg-del")).toBeNull()
  })

  test("the task's own plan folder is not among the changes", async () => {
    await drawn(
      stubApi(
        changes({
          files: [file("docs/plans/x/02-implement.md", 30, 0), file("src/a.ts", 5, 1)],
        }),
      ),
    )
    const line = await rtl.screen.findByTestId("changes-line")
    expect(line.textContent).toContain("1 changed file")
    expect(rowNames()).toEqual(["src/a.ts"])
  })

  test("a read that fails says so and tries again on the person's word", async () => {
    const api = stubApi(new Error("git stopped"))
    await drawn(api)
    const alert = await rtl.screen.findByRole("alert")
    expect(alert.textContent).toContain("could not be read")
    rtl.fireEvent.click(rtl.within(alert).getByRole("button", { name: "Try again" }))
    await rtl.waitFor(() => expect(api.changes.mock.calls.length).toBeGreaterThan(1))
  })

  test("git saying it could not count is a failed read, not an empty change", async () => {
    await drawn(stubApi(changes({ files: [], error: "fatal: bad revision" })))
    expect((await rtl.screen.findByRole("alert")).textContent).toContain("could not be read")
    expect(rtl.screen.queryByTestId("changes-clean")).toBeNull()
  })

  test("Review the code and each file ask for the workspace, at the first file or at that one", async () => {
    const { onReview } = await drawn()
    rtl.fireEvent.click(await rtl.screen.findByTestId("changes-line"))
    expect(onReview).toHaveBeenLastCalledWith(null)
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Review gateway/meter.go" }))
    expect(onReview).toHaveBeenLastCalledWith("gateway/meter.go")
  })

  test("View changes stands on the branch row, left of Open, with the diff mark, and opens the viewer at its first file", async () => {
    const { api, onReview } = await drawn()
    const view = await rtl.screen.findByTestId("card-view-changes")
    // On the branch row, directly before the Open split button, with its mark and its words.
    const row = view.closest(".chg-row")
    expect(row?.contains(rtl.screen.getByTestId("open-in"))).toBe(true)
    expect(view.nextElementSibling).toBe(rtl.screen.getByTestId("open-in"))
    expect(view.querySelector("svg")).not.toBeNull()
    expect(view.textContent).toBe("View changes")
    expect(rtl.screen.getByRole("button", { name: "View changes" })).toBe(view)
    // The changes line keeps its text, and there is no second editor button beside it.
    expect(rtl.screen.getByTestId("changes-line").textContent).toContain("View 5 changed files")
    expect(rtl.screen.getAllByRole("button", { name: /^Open in VS Code$/ })).toHaveLength(1)
    // A file row and this button open the same viewer; this one at the first file, not an editor.
    rtl.fireEvent.click(view)
    expect(onReview).toHaveBeenCalledTimes(1)
    expect(onReview).toHaveBeenLastCalledWith(null)
    expect(api.openIn).not.toHaveBeenCalled()
  })

  test("while the changes are read, or cannot be, there is nothing to view", async () => {
    const reading = stubApi()
    reading.changes = mock(() => new Promise<Changes>(() => {}))
    await drawn(reading)
    expect(rtl.screen.queryByTestId("card-view-changes")).toBeNull()
    rtl.cleanup()
    await drawn(stubApi(new Error("offline")))
    await rtl.screen.findByRole("alert")
    expect(rtl.screen.queryByTestId("card-view-changes")).toBeNull()
  })

  test("the card has no Details fold, even when the read carries a change scope", async () => {
    const scope = {
      pending: [
        {
          path: "gateway/meter.go",
          reason: "Present before this build; not attributed to this workflow.",
        },
      ],
      workingFiles: ["gateway/meter.go"],
      localOnlyFiles: ["gateway/meter.go"],
    }
    await drawn(stubApi(changes({ changeScope: scope })))
    await rtl.screen.findByTestId("changes-line")
    expect(card().querySelector("details")).toBeNull()
    expect(rtl.screen.queryByText("Details")).toBeNull()
    expect(card().textContent).not.toContain("Viewed covers")
    expect(card().textContent).not.toContain("not attributed to this workflow")
    expect(card().textContent).not.toContain("Clear saved change history")
  })
})

describe("Open in", () => {
  test("Open opens the checkout in the editor the setting names", async () => {
    const { api, task } = await drawn(stubApi(changes(), "zed"))
    await rtl.waitFor(() =>
      expect(rtl.screen.getByRole("button", { name: "Open in Zed" })).toBeTruthy(),
    )
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Open in Zed" }))
    await rtl.waitFor(() => expect(api.openIn).toHaveBeenCalledWith(task.id, "zed", "."))
    expect(await rtl.screen.findByText("Opened the checkout in Zed")).toBeTruthy()
  })

  test("the menu lists every place in the one list, with a check on the chosen one", async () => {
    await drawn(stubApi(changes(), "cursor"))
    await rtl.waitFor(() =>
      expect(rtl.screen.getByRole("button", { name: "Open in Cursor" })).toBeTruthy(),
    )
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Open in…" }))
    const items = await rtl.screen.findAllByRole("menuitem")
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      "VS Code",
      "Cursor",
      "Zed",
      "Finder",
      "Terminal",
      "Custom editor",
    ])
    // Each has its mark; only the chosen one has the check after it.
    expect(items.map((item) => item.querySelectorAll("svg").length)).toEqual([1, 2, 1, 1, 1, 1])
  })

  test("choosing a place opens there and keeps it as the setting", async () => {
    const { api, task } = await drawn()
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Open in…" }))
    rtl.fireEvent.click(await rtl.screen.findByRole("menuitem", { name: "Terminal" }))
    await rtl.waitFor(() => expect(api.openIn).toHaveBeenCalledWith(task.id, "terminal", "."))
    expect(api.putConfig).toHaveBeenCalledWith({ editor: "terminal" })
    await rtl.waitFor(() =>
      expect(rtl.screen.getByRole("button", { name: "Open in Terminal" })).toBeTruthy(),
    )
  })

  test("an editor that cannot start says why, and nothing else changes", async () => {
    const api = stubApi()
    api.openIn = mock(async () => {
      throw new Error("The editor could not be started.")
    })
    await drawn(api)
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Open in VS Code" }))
    expect(await rtl.screen.findByText("The editor could not be started.")).toBeTruthy()
    expect(api.putConfig).not.toHaveBeenCalled()
  })
})

describe("in the Files tab", () => {
  const stub = () => ({
    openFile: mock(async () => undefined),
    taskArtifacts: mock(async () => null as never),
    taskRecords: mock(async () => []),
  })

  test("the card stands between the task folder and the documents, from the demo's own change", async () => {
    const { FilesTab } = await import("../../src/ui/docs/FilesTab.tsx")
    const { createDemoApi } = await import("../../src/ui/demo/api.ts")
    const { demoTask } = await import("../../src/ui/demo/task/index.ts")
    const demo = createDemoApi(() => {}, "plan", {}, "verify")
    rtl.render(
      <FilesTab
        task={demoTask("verify")}
        view="03-verify.md"
        onOpen={() => {}}
        api={demo.api}
        onCopy={mock()}
      />,
    )
    const line = await rtl.screen.findByTestId("changes-line")
    const { files } = await demo.api.changes(demoTask("verify").id)
    expect(line.textContent).toContain(`${files.length} changed files`)
    const tab = rtl.screen.getByTestId("files-tab")
    const order = [...tab.children].map((el) => el.getAttribute("data-testid") ?? el.className)
    expect(order.indexOf("changes-card")).toBeGreaterThan(order.indexOf("ir-files-name"))
    expect(order.indexOf("changes-card")).toBeLessThan(order.indexOf("documents"))
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: /^Show all/ }))
    const card = rtl.screen.getByTestId("changes-card")
    for (const { path } of files) expect(card.textContent).toContain(path)
  })

  test("an api that cannot read the change draws no card", async () => {
    const { FilesTab } = await import("../../src/ui/docs/FilesTab.tsx")
    const { demoTask } = await import("../../src/ui/demo/task/index.ts")
    rtl.render(
      <FilesTab task={demoTask("verify")} view="03-verify.md" onOpen={() => {}} api={stub()} />,
    )
    await rtl.screen.findByTestId("documents")
    expect(rtl.screen.queryByTestId("changes-card")).toBeNull()
  })
})

describe("reading again", () => {
  /** An IntersectionObserver the test drives: the card is on screen, or it is not. */
  function watching() {
    const seen: ((entries: { isIntersecting: boolean }[]) => void)[] = []
    const was = globalThis.IntersectionObserver
    globalThis.IntersectionObserver = class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        seen.push(callback)
      }
      observe() {}
      disconnect() {}
    } as never
    return {
      show: (on: boolean) =>
        rtl.act(() => {
          for (const callback of seen) callback([{ isIntersecting: on }])
        }),
      restore: () => {
        globalThis.IntersectionObserver = was
      },
    }
  }

  test("the task changing is read again while the card is on screen, not while it is hidden", async () => {
    const screen = watching()
    try {
      const api = stubApi()
      const task = detail({ branch: "feat/usage-billing" })
      const draw = (version: number) => (
        <ChangesCard task={task} api={api} version={version} onReview={() => {}} />
      )
      const view = rtl.render(draw(1))
      await rtl.screen.findByTestId("changes-line")
      expect(api.changes).toHaveBeenCalledTimes(1)
      view.rerender(draw(2))
      await rtl.waitFor(() => expect(api.changes).toHaveBeenCalledTimes(2))
      // The Files tab is not the one in view: the task goes on changing, nothing is read.
      await screen.show(false)
      view.rerender(draw(3))
      view.rerender(draw(4))
      await rtl.act(async () => {})
      expect(api.changes).toHaveBeenCalledTimes(2)
      // Back on screen: the newest state is read once.
      await screen.show(true)
      view.rerender(draw(4))
      await rtl.waitFor(() => expect(api.changes).toHaveBeenCalledTimes(3))
    } finally {
      screen.restore()
    }
  })
})

for (const [stage, verifyMode] of [
  ["implement", null],
  ["verify", "checking"],
  ["verify", "yours"],
] as const) {
  test(`${stage}${verifyMode ? ` (${verifyMode})` : ""} Files entry opens the same workspace from its contextual link`, async () => {
    const { view, onReview } = await drawn(stubApi(), detail({ stage, verifyMode }))
    const row = await view.findByTestId("changes-line")
    expect(row.textContent).toContain("changed file")
    await rtl.fireEvent.click(row)
    expect(onReview.mock.calls).toEqual([[null]])
  })
}
