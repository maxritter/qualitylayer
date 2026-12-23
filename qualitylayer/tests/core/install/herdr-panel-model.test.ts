import { describe, expect, test } from "bun:test"
// @ts-expect-error the Herdr panel's plain ES module, without type declarations
import * as panel from "../../../src/workflow/mod/herdr/model.js"

describe("the Herdr panel's pure helpers", () => {
  test("it opens Workflows or Artifacts; the older task and board names open Workflows", () => {
    expect(panel.initialTab({ tab: "artifacts" }, null)).toBe("artifacts")
    expect(panel.initialTab(null, { tab: "artifacts" })).toBe("artifacts")
    expect(panel.initialTab(null, { tab: "board" })).toBe("workflows")
    expect(panel.initialTab({ tab: "workflow" }, { tab: "board" })).toBe("workflows")
    expect(panel.initialTab({ tab: "unknown" }, { tab: "also-bad" })).toBe("workflows")
    expect(panel.initialTab(null, null)).toBe("workflows")
  })

  test("a workflow row's three discs: done, the current one by who owns it, and to come", () => {
    const at = (step: string, who: string, i: number) => panel.stepStatus({ step, who }, i)
    expect([0, 1, 2].map((i) => at("verify", "agents", i))).toEqual(["done", "done", "working"])
    expect([0, 1, 2].map((i) => at("plan", "you", i))).toEqual(["you", "next", "next"])
    expect(at("implement", "stopped", 1)).toBe("stopped")
    expect([0, 1, 2].map((i) => at("shipped", "agents", i))).toEqual(["done", "done", "done"])
  })

  test("the shown stage is the browsed one, else the one the task stands at, whatever it is called", () => {
    const stages = [
      { id: "root-cause", label: "Root cause", current: false },
      { id: "fix", label: "Fix", current: true },
    ]
    expect(panel.shownStage(stages, undefined).id).toBe("fix")
    expect(panel.shownStage(stages, "root-cause").id).toBe("root-cause")
    expect(panel.shownStage(stages, "gone").id).toBe("fix")
    expect(panel.shownStage([], undefined)).toBeNull()
  })

  test("a rail of more than three stages names only the shown one", () => {
    const stages = ["Reproduce", "Root cause", "Fix", "Verify"].map((label) => ({
      id: label,
      label,
    }))
    expect(panel.railLabels(stages.slice(0, 3), stages[0])).toEqual([
      "Reproduce",
      "Root cause",
      "Fix",
    ])
    expect(panel.railLabels(stages, stages[2])).toEqual(["", "", "Fix", ""])
  })

  test("the way to the page and the code says what opens", () => {
    expect(panel.openWords({ drawn: true })).toBe("Open the page")
    expect(panel.openWords({ drawn: false })).toBe("Open in the App")
    expect(panel.codeWords(1)).toBe("Code · 1 file")
    expect(panel.codeWords(18)).toBe("Code · 18 files")
  })

  test("it follows the focused terminal's folder and keeps it while a mod pane has focus", () => {
    expect(panel.followedFolder({ terminal: "t1", cwd: "/repo" }, null)).toBe("/repo")
    expect(panel.followedFolder({ terminal: null, cwd: "/" }, "/repo")).toBe("/repo")
    expect(panel.followedFolder({ cwd: "/" }, "/repo")).toBe("/repo")
    expect(panel.followedFolder({ terminal: "t1", cwd: "" }, "/repo")).toBe("/repo")
    expect(panel.followedFolder(null, null)).toBeNull()
  })

  const question = {
    id: "q1",
    batch: "b1",
    revision: "r1",
    takeAll: [
      { id: "q1", choice: 0, revision: "r1" },
      { id: "q2", choice: 1, revision: null },
    ],
  }

  test("answers take the App's batch shape", () => {
    expect(panel.answerBody(question, { kind: "choice", index: 2 })).toEqual({
      id: "q1",
      batch: "b1",
      revision: "r1",
      choice: 2,
    })
    expect(panel.answerBody(question, { kind: "text", text: "Mine" })).toMatchObject({
      text: "Mine",
    })
    expect(panel.answerBody(question, { kind: "more", text: "" })).toMatchObject({
      more: { request: "Tell me more about the choices." },
    })
    expect(panel.takeAllBodies(question)).toEqual([
      { id: "q1", batch: "b1", revision: "r1", choice: 0 },
      { id: "q2", batch: "b1", choice: 1 },
    ])
  })

  test("gate decisions and the Plan's main button", () => {
    expect(panel.gateBody("g1", "changes", "Fix it")).toEqual({
      decision: "changes",
      gateId: "g1",
      remark: "Fix it",
    })
    expect(panel.gateBody(null, "approved")).toEqual({ decision: "approved" })
    const buildHere = { agent: "claude-code", label: "Build in Claude Code · your agent" }
    expect(panel.planPrimary(buildHere, false)).toEqual({
      label: buildHere.label,
      move: "build-here",
    })
    expect(panel.planPrimary(buildHere, true).move).toBe("changes")
    expect(panel.planPrimary(null, false).label).toBe("Approve Plan")
  })

  test("elapsed time reads as Home writes it, supporting ms and ISO strings", () => {
    expect(panel.elapsed(0, 61 * 60_000)).toBe("1 h")
    expect(panel.elapsed(0, 26 * 3_600_000)).toBe("26 h")
    expect(panel.elapsed(0, 72 * 3_600_000)).toBe("3 d")
    expect(panel.elapsed(0, 30_000)).toBe("1 min")
    expect(panel.elapsed("2026-12-10T10:00:00.000Z", Date.parse("2026-12-10T10:05:00.000Z"))).toBe(
      "5 min",
    )
    expect(panel.elapsed(null, 0)).toBe("")
    expect(panel.elapsed("not-a-date", 0)).toBe("")
  })

  test("taskSlug, artifactRoute and artifactOpenArgs build canonical CLI and App targets", () => {
    expect(panel.taskSlug("repo1~fix-tabs")).toBe("fix-tabs")
    expect(panel.taskSlug("bare-slug")).toBe("bare-slug")
    expect(panel.taskSlug(null)).toBeNull()

    const lasting = {
      kind: "lasting",
      projectId: "repo1",
      name: "app-model",
      file: "docs/artifacts/app-model/index.html",
      pages: [
        { id: "index", title: "Home", file: "docs/artifacts/app-model/index.html" },
        { id: "task", title: "Task", file: "docs/artifacts/app-model/task.html" },
      ],
    }
    const secondPage = lasting.pages[1]
    expect(secondPage).toBeDefined()
    expect(panel.artifactRoute(lasting, secondPage?.file)).toBe(
      "artifact/repo1/docs%2Fartifacts%2Fapp-model%2Ftask.html",
    )
    expect(panel.artifactOpenArgs(lasting, secondPage)).toEqual([
      "artifact",
      "open",
      "app-model",
      "--project",
      "--page",
      "task",
      "--browser",
    ])

    const taskDraft = {
      kind: "draft",
      projectId: "repo1",
      taskId: "repo1~herdr-tabs",
      name: "panel-ui",
      file: "artifacts/panel-ui.html",
      pages: [{ id: "panel-ui", title: "Panel UI", file: "artifacts/panel-ui.html" }],
    }
    expect(panel.artifactRoute(taskDraft)).toBe("task/repo1~herdr-tabs/artifacts%2Fpanel-ui.html")
    // Single-page artifact must not pass `--page` (CLI rejects `--page` on non-folder artifacts).
    expect(panel.artifactOpenArgs(taskDraft, taskDraft.pages[0])).toEqual([
      "artifact",
      "open",
      "panel-ui",
      "--task",
      "herdr-tabs",
      "--browser",
    ])
  })

  test("splitArtifacts keeps the project's rows apart from the other projects'", () => {
    const draft = { kind: "draft", projectId: "p1", name: "d1" }
    const lasting = { kind: "lasting", projectId: "p1", name: "l1" }
    const other = { kind: "lasting", projectId: "p2", name: "l2" }
    const data = {
      project: { id: "p1", name: "alpha" },
      current: { drafts: [draft], lasting: [lasting] },
      all: [draft, lasting, other],
    }
    expect(panel.splitArtifacts(data)).toEqual({
      drafts: [draft],
      lasting: [lasting],
      others: [other],
    })
    expect(panel.splitArtifacts({ project: null, all: [draft, other] })).toEqual({
      drafts: [draft],
      lasting: [other],
      others: [],
    })
    expect(panel.splitArtifacts(null)).toEqual({ drafts: [], lasting: [], others: [] })
  })

  test("the Workflows badge is amber and only while something waits; the focused project's rows lead", () => {
    expect(panel.workflowsBadge({ needs: 2, running: 4 })).toEqual({ count: 2, tone: "amber" })
    expect(panel.workflowsBadge({ needs: 0, running: 3 })).toBeNull()
    expect(panel.workflowsBadge(null)).toBeNull()
    const rows = [{ project: "Other" }, { project: "QualityLayer" }, { project: "Zed" }]
    expect(
      panel.projectFirst(rows, "qualitylayer").map((r: { project: string }) => r.project),
    ).toEqual(["QualityLayer", "Other", "Zed"])
    expect(panel.projectFirst(rows, null)).toEqual(rows)
  })

  test("projectLabel reads the artifacts' project, then the view's", () => {
    expect(
      panel.projectLabel(
        { kind: "board", project: { id: "p1", name: "from-view" } },
        { project: { id: "p1", name: "from-artifacts" } },
      ),
    ).toBe("from-artifacts")
    expect(panel.projectLabel({ kind: "task", task: { project: "from-task" } }, null)).toBe(
      "from-task",
    )
  })
})
