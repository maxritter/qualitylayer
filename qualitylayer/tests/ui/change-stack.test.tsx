import { afterEach, describe, expect, test } from "bun:test"
import * as rtl from "@testing-library/react"
import { Window } from "happy-dom"
import type { Walkthrough } from "../../src/core/review/walkthrough.ts"
import { ReviewWorkspace } from "../../src/ui/review-workspace/ReviewWorkspace.tsx"
import { SliceFlowGraph } from "../../src/ui/steps/verify/SliceFlowGraph.tsx"

const win = new Window({ url: "http://localhost/" })
for (const key of [
  "window",
  "document",
  "Element",
  "HTMLElement",
  "HTMLInputElement",
  "Node",
  "CustomEvent",
  "Event",
  "MutationObserver",
  "localStorage",
  "getComputedStyle",
]) {
  Object.defineProperty(globalThis, key, {
    value: (win as unknown as Record<string, unknown>)[key],
    configurable: true,
    writable: true,
  })
}

afterEach(() => {
  rtl.cleanup()
  localStorage.clear()
})

const SAMPLE_WALK: Walkthrough = {
  acceptance: { run: "it1", mode: "scripted", steps: [] },
  totals: { commits: 3, files: 3, additions: 42, deletions: 4, slices: 2, tasks: 3 },
  counted: true,
  why: { sentence: "Route approved terminal builds directly." },
  changed: "",
  points: [
    { n: 1, outcome: "Saves route", status: "passed", proof: "passes", evidence: null },
    { n: 2, outcome: "Honours route", status: "passed", proof: "passes", evidence: null },
  ],
  columns: [[{ n: 1, after: null }], [{ n: 2, after: null }]],
  rounds: [
    { n: 1, revision: "aaaa111", files: ["src/handoff.ts"] },
    { n: 2, revision: "bbbb222", files: [] },
  ],
  slices: [
    {
      n: 1,
      title: "Persist approved build route",
      summary: "Stores chosen build target on the `gate` record.",
      points: [1],
      tasks: [{ id: "T1", title: "Store build route", done: true }],
      decisions: ["Kept the route inside the gate JSON."],
      files: [
        {
          path: "src/store.ts",
          status: "M",
          additions: 12,
          deletions: 1,
          tasks: ["T1"],
          note: "persists approved build route",
        },
      ],
      additions: 12,
      deletions: 1,
      commits: 1,
    },
    {
      n: 2,
      title: "Route handoff in next",
      summary: "Honours saved build route for exact revision and session.",
      dependsOn: [1],
      dependsReason: "reads the saved route field",
      points: [2],
      tasks: [{ id: "T2", title: "Resolve build route", done: true }],
      decisions: [],
      files: [
        {
          path: "src/handoff.ts",
          status: "A",
          additions: 30,
          deletions: 3,
          tasks: ["T2"],
          note: "verifies sessionKey and gate revision",
        },
      ],
      additions: 30,
      deletions: 3,
      commits: 2,
    },
  ],
  planDecisions: [],
  decided: [],
  fixes: [],
  notDoing: { plan: [], otherFiles: [], otherCommits: [] },
  checked: { lanes: [] },
  ship: { branch: "feat/handover", base: "main", pr: null, shipped: false },
}

describe("The change step by step in the code", () => {
  test("SliceFlowGraph renders wave columns, updates selected slice detail, and opens Code at slice", () => {
    const jumps: Array<{ slice: number; file?: string | null }> = []
    const view = rtl.render(
      <SliceFlowGraph
        walk={SAMPLE_WALK}
        onOpenSlice={(slice, file) => jumps.push({ slice, file })}
      />,
    )
    expect(view.getAllByTestId("slice-flow-wave")).toHaveLength(2)
    rtl.fireEvent.click(view.getByTestId("slice-flow-node-2"))
    expect(view.getByTestId("slice-flow-detail").textContent).toContain("Route handoff in next")
    expect(view.getByTestId("slice-flow-detail").textContent).toContain(
      "reads the saved route field",
    )
    rtl.fireEvent.click(view.getByRole("button", { name: "Open in Code" }))
    expect(jumps).toEqual([{ slice: 2, file: "src/handoff.ts" }])
  })

  test("ReviewWorkspace supports initialSlice, the step's banner, Focus, the round delta and Change flow", () => {
    const diffsAsked: Array<{ path: string; since?: string }> = []
    const view = rtl.render(
      <ReviewWorkspace
        taskId="t-1"
        title="Handover"
        view={SAMPLE_WALK}
        comments={[]}
        deciding={false}
        file="src/handoff.ts"
        initialSlice={2}
        loadDiff={async (path, _sig, _rev, since) => {
          diffsAsked.push({ path, since })
          return `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n+ok\n`
        }}
        word="Result"
        onClose={() => undefined}
      />,
    )
    expect(view.getByTestId("review-slice-scope").textContent).toContain("Only step 2")
    expect(view.getByTestId("review-slice-banner").textContent).toContain("Route handoff in next")
    expect(view.getByTestId("review-slice-banner").textContent).toContain("Builds on step 1")
    // The page behind it names none of these files, so no way back to one is promised.
    expect(view.queryByRole("button", { name: "Shown in the result" })).toBeNull()

    // Focus mode toggles .rw-focused cleanly
    const focusBtn = view.getByRole("button", { name: "Focus" })
    rtl.fireEvent.click(focusBtn)
    expect(view.getByTestId("review-workspace").classList.contains("rw-focused")).toBe(true)

    // Inline Change flow view opens and jumps back to step 1
    rtl.fireEvent.click(view.getByRole("button", { name: "Change flow" }))
    expect(view.getByTestId("review-diagrams-pane")).toBeTruthy()
    rtl.fireEvent.click(view.getByTestId("slice-flow-node-1"))
    rtl.fireEvent.click(view.getByRole("button", { name: "Open in Code" }))
    expect(view.queryByTestId("review-diagrams-pane")).toBeNull()
    expect(view.getByTestId("review-slice-scope").textContent).toContain("Only step 1")

    // The step's own sentence reads as text, as it does in the change flow.
    const said = view.getByText(/Stores chosen build target/)
    expect(said.textContent).toBe("Stores chosen build target on the gate record.")
    expect(said.querySelector("code")?.textContent).toBe("gate")

    // Round delta control is present because SAMPLE_WALK has 2 rounds
    const sinceBtn = view.getByRole("button", { name: /Since R1/ })
    rtl.fireEvent.click(sinceBtn)
    expect(sinceBtn.getAttribute("aria-pressed")).toBe("true")
  })
})
