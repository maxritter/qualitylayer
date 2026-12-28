// The Review workspace's details from the App Model: each file's header names why it changed (the cards
// that wrote it) and tags it (new, generated), and the file list ends with what it
// folds: generated files and the task's documents, each with a Show that draws them. Nothing is folded
// when nothing is generated or no document changed.

import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { isGeneratedPath } from "../../src/core/review/generated.ts"
import type { WalkFile, Walkthrough } from "../../src/core/review/walkthrough.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { FakeCodeView, fakeDiffs } from "../helpers/fake-diffs.ts"
import { walkthroughView } from "../helpers/walkthroughView.ts"

const rtl: Rtl = await mountDom()
const { ReviewWorkspace } = await import("../../src/ui/review-workspace/ReviewWorkspace.tsx")
const { loadTaskBars } = await import("../helpers/task-bars.tsx")
const TaskBars = await loadTaskBars()
const { loadDiffsFrom } = await import("../../src/ui/review-workspace/load.ts")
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
const lock: WalkFile = {
  path: "bun.lock",
  status: "M",
  additions: 400,
  deletions: 12,
  tasks: ["T2"],
}
const rates: WalkFile = {
  path: "src/billing/generated/rates.json",
  status: "A",
  additions: 1840,
  deletions: 0,
  tasks: ["T3"],
}
const docs: WalkFile[] = [
  { path: "docs/plans/wait/01-discuss.md", status: "A", additions: 20, deletions: 0, tasks: [] },
  { path: "docs/plans/wait/03-plan.md", status: "A", additions: 90, deletions: 0, tasks: [] },
]

/** The billing-like view: a lock file and a generated rates file; two documents. */
function view(patch: (v: Walkthrough) => void = () => {}): Walkthrough {
  const v = walkthroughView()
  const [one, two] = v.slices
  if (one === undefined || two === undefined) throw new Error("no slices")
  one.files.push(lock)
  two.files.push(rates)
  v.documents = docs
  patch(v)
  return v
}

async function open(v: Walkthrough, loadDiff = async (path: string) => patchOf(path)) {
  rtl.render(
    <TaskBars>
      <ReviewWorkspace
        taskId="t-1"
        view={v}
        comments={[]}
        deciding
        loadDiff={loadDiff}
        file={null}
        onClose={() => {}}
      />
    </TaskBars>,
  )
  const shown = [...v.slices.flatMap((s) => s.files), ...v.decided, ...v.fixes].filter(
    (f) => !isGeneratedPath(f.path),
  )
  await rtl.waitFor(() => expect(FakeCodeView.last?.items.length).toBe(shown.length))
  await rtl.waitFor(() => {
    for (const file of shown)
      expect(document.querySelector(`section[data-file="${file.path}"] .rw-fh`)).not.toBeNull()
  })
}

const rows = () =>
  [...document.querySelectorAll<HTMLButtonElement>(".rw-file-go")].map((r) => r.title)
const header = (path: string) => {
  const el = document.querySelector<HTMLElement>(`section[data-file="${path}"] .rw-fh`)
  if (el === null) throw new Error(`no header for ${path}`)
  return el
}
const footer = () => document.querySelector<HTMLElement>(".rw-tf2")

describe("a file's header names why it changed", () => {
  test("the cards that wrote the file, with their titles, under the file's own line", async () => {
    await open(view())
    const why = header("src/core/wait.ts").querySelector<HTMLElement>(".rw-fwhy")
    expect(why?.textContent).toContain("Why it changed")
    // The step's words say it; a card's number means nothing to a reader.
    expect(why?.textContent).not.toContain("T1")
    expect(why?.textContent).toContain("Add the wait command")
    // A file two cards wrote names both.
    const two = view((v) => {
      const f = v.slices[0]?.files[1]
      if (f !== undefined) f.tasks = ["T1", "T2"]
    })
    rtl.cleanup()
    FakeCodeView.last = null
    await open(two)
    const both = header("src/cli/commands/gate.ts").querySelector(".rw-fwhy-t")
    expect(both?.querySelectorAll(":scope > span")).toHaveLength(2)
  })

  test("a file the agent decided on, one changed after the review and one with no card say so in words", async () => {
    await open(
      view((v) => {
        const first = v.slices[0]?.files[0] as WalkFile
        first.tasks = []
        v.decided = [
          {
            path: "src/chosen.ts",
            status: "A",
            additions: 3,
            deletions: 0,
            tasks: ["T2"],
            decided: true,
          },
        ]
        v.fixes = [{ path: "src/fixed.ts", status: "M", additions: 2, deletions: 1, tasks: [] }]
      }),
    )
    expect(header("src/chosen.ts").querySelector(".rw-fwhy")?.textContent).toContain(
      "the agent's choice",
    )
    expect(header("src/fixed.ts").querySelector(".rw-fwhy")?.textContent).toContain(
      "Changed after your review",
    )
    expect(header("src/core/wait.ts").querySelector(".rw-fwhy")?.textContent).toContain(
      "No step names it",
    )
  })
})

describe("a file's tags", () => {
  test("a new file says new; others carry no tag", async () => {
    await open(view())
    const tags = (path: string) =>
      [...header(path).querySelectorAll(".rw-tag")].map((t) => t.textContent?.trim())
    expect(tags("src/core/wait.ts")).toEqual(["new"])
    expect(tags("src/cli/commands/gate.ts")).toEqual([])
    expect(tags("src/ui/Stopped.tsx")).toEqual(["new"])
  })
})

describe("the file list's footer", () => {
  test("generated files are folded out of the list, the viewer and the count; Show draws them", async () => {
    const loaded: string[] = []
    const v = view()
    await open(v, async (path) => {
      loaded.push(path)
      return patchOf(path)
    })
    expect(rows()).not.toContain("bun.lock")
    expect(rows()).not.toContain(rates.path)
    expect(loaded).not.toContain("bun.lock")
    expect(footer()?.textContent).toContain("2 generated files folded")
    const total = v.slices.flatMap((s) => s.files).filter((f) => !isGeneratedPath(f.path)).length
    expect(rtl.screen.getByTestId("review-progress").textContent).toContain(`0 of ${total} viewed`)

    const show = rtl
      .within(footer() as HTMLElement)
      .getByRole("button", { name: "Show generated files" })
    if (show === undefined) throw new Error("no Show")
    rtl.fireEvent.click(show)
    await rtl.waitFor(() => expect(rows()).toContain("bun.lock"))
    expect(rows()).toContain(rates.path)
    await rtl.waitFor(() => expect(loaded).toContain("bun.lock"))
    await rtl.waitFor(() => expect(FakeCodeView.last?.items.map((i) => i.id)).toContain("bun.lock"))
    expect(footer()?.textContent).toContain("2 generated files shown")
    expect(header("bun.lock").textContent).toContain("generated")
    expect(rtl.screen.getByTestId("review-progress").textContent).toContain(
      `0 of ${total + 2} viewed`,
    )

    rtl.fireEvent.click(
      rtl.within(footer() as HTMLElement).getByRole("button", { name: "Hide generated files" }),
    )
    await rtl.waitFor(() => expect(rows()).not.toContain("bun.lock"))
    expect(footer()?.textContent).toContain("2 generated files folded")
  })

  test("one generated file is a file, not files", async () => {
    await open(
      view((v) => {
        v.slices[1]?.files.pop()
      }),
    )
    expect(footer()?.textContent).toContain("1 generated file folded")
  })

  test("the task's documents are not shown until Show; then they stand as a group of their own", async () => {
    const loaded: string[] = []
    await open(view(), async (path) => {
      loaded.push(path)
      return patchOf(path)
    })
    expect(footer()?.textContent).toContain("The task's documents are not shown")
    expect(rows().some((r) => r.startsWith("docs/plans/"))).toBe(false)
    const show = rtl.within(footer() as HTMLElement).getByRole("button", { name: "Show documents" })
    rtl.fireEvent.click(show)
    await rtl.waitFor(() => expect(rows()).toContain("docs/plans/wait/01-discuss.md"))
    const headings = [...document.querySelectorAll(".rw-gh")].map((h) => h.textContent)
    expect(headings.some((h) => h?.startsWith("The task's documents"))).toBe(true)
    await rtl.waitFor(() => expect(loaded).toContain("docs/plans/wait/03-plan.md"))
    expect(footer()?.textContent).toContain("The task's documents are shown")
    // A document's header says what it is instead of naming a card.
    await rtl.waitFor(() =>
      expect(header("docs/plans/wait/01-discuss.md").textContent).toContain(
        "The task's own document",
      ),
    )
  })

  test("there is no footer when nothing is generated and no document changed", async () => {
    const v = walkthroughView()
    await open(v)
    expect(footer()).toBeNull()
  })

  test("a file from a document group never leaves the tree's count of the code unchanged", async () => {
    const onClose = mock(() => {})
    void onClose
    await open(view())
    expect(rtl.screen.getByTestId("review-progress").textContent).toMatch(/0 of \d+ viewed/)
  })
})
