// The View menu of the open code: every group is named, and what applies now wears a check.

import { afterAll, afterEach, expect, test } from "bun:test"
import type { Reading } from "../../src/ui/review-workspace/CodeTools.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { CodeTools } = await import("../../src/ui/review-workspace/CodeTools.tsx")
const { FileHeader } = await import("../../src/ui/review-workspace/FileHeader.tsx")
const { loadTaskBars } = await import("../helpers/task-bars.tsx")
const TaskBars = await loadTaskBars()

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const nothing = () => {}
const reading: Reading = {
  ...{ index: 0, count: 3, onGo: nothing, only: false, onOnly: nothing, mode: "diff" },
  ...{ onMode: nothing, layout: { split: false, fits: true, choose: nothing }, markdown: false },
  ...{ format: "source", onFormat: nothing, modified: true, tree: true, onTree: nothing },
  ...{ rounds: undefined, sinceRound: null, onSinceRound: nothing },
  ...{ hasDiagrams: true, diagrams: false, onDiagrams: nothing },
}

test("each group has its name, and a check stands at what applies", async () => {
  const view = rtl.render(
    <TaskBars>
      <CodeTools viewed={0} total={3} newer={0} onNewest={nothing} reading={reading} />
    </TaskBars>,
  )
  rtl.fireEvent.click(view.getByTestId("code-view"))
  const menu = rtl.within(await rtl.screen.findByRole("menu"))
  const groups = menu.getAllByRole("group")
  expect(groups.map((group) => group.querySelector("p")?.textContent)).toEqual([
    ...["Files", "Show", "Layout", "Beside it"],
  ])
  const rows = groups.flatMap((group) => [...group.querySelectorAll("[role^=menuitem]")])
  const checked = rows.filter((row) => row.querySelector(".lucide-check") !== null)
  expect(checked.map((row) => row.textContent)).toEqual([
    ...["All files", "Diff", "Unified", "File tree"],
  ])
  expect(checked).toEqual(rows.filter((row) => row.getAttribute("aria-checked") === "true"))
})

test("a file's folder shortens in front of its slash, so it never runs into the name", () => {
  const header = (path: string) =>
    rtl.render(
      <FileHeader
        file={{ path, status: "M", additions: 1, deletions: 0, tasks: [] }}
        why={{ tasks: [], note: "" }}
        controls={null}
      />,
    ).container
  const deep = header("services/gateway/src/middleware.ts").querySelector(".rw-path-dir")
  // Only the part before the slash can be cut (workspace.css).
  expect(deep?.querySelector("span")?.textContent).toBe("services/gateway/src")
  expect(deep?.textContent).toBe("services/gateway/src/")
  rtl.cleanup()
  expect(header("README.md").querySelector(".rw-path-dir")).toBeNull()
})
