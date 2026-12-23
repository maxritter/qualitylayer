// The model drift checks behind `bun run check:models`, one fixture per kind of mismatch: the App
// Model's coverage manifest, the Workflow artifact against the step tables and schemas, and the Website model's sync manifest.

import { describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { checkAppCoverage, pageDependencies } from "../../scripts/models/app-coverage.ts"
import { checkWebsite, staleSource, websiteFindings } from "../../scripts/models/website.ts"
import { checkWorkflow, compareSections } from "../../scripts/models/workflow.ts"
import { memoryTree } from "../helpers/memory-tree.ts"

const M = "qualitylayer/artifacts/app/app-model/"
const ids = (findings: { id: string; level: string }[], level = "error") =>
  findings.filter((finding) => finding.level === level).map((finding) => finding.id)

describe("App Model coverage", () => {
  const page =
    '<script type="text/babel" src="shell.jsx"></script><link rel="stylesheet" href="model.css">'
  const base = {
    [`${M}index.html`]: page,
    [`${M}home.html`]: page,
    [`${M}shell.jsx`]: "",
    "qualitylayer/src/ui/Home.tsx": "",
  }
  const coverage = (pages: Record<string, unknown>) => ({
    [`${M}coverage.json`]: JSON.stringify({ pages }),
  })
  const built = {
    status: "built",
    files: ["qualitylayer/src/ui/Home.tsx"],
    demo: "/app-demo/#/home",
  }

  test("every page listed with existing files is in sync, and planned pages are reported", () => {
    const tree = memoryTree({
      ...base,
      ...coverage({
        "index.html": built,
        "home.html": { ...built, status: "planned", gap: "rows in three columns" },
      }),
    })
    const findings = checkAppCoverage(tree)
    expect(ids(findings)).toEqual([])
    expect(ids(findings, "planned")).toEqual(["app/planned/home.html"])
  })

  test("an unlisted page, a listed page that is gone and a deleted mapped file are drift", () => {
    const tree = memoryTree({
      ...base,
      ...coverage({
        "index.html": { ...built, files: ["qualitylayer/src/ui/Gone.tsx"] },
        "removed.html": built,
      }),
    })
    expect(ids(checkAppCoverage(tree)).sort()).toEqual([
      "app/deleted-file/index.html/qualitylayer/src/ui/Gone.tsx",
      "app/missing-page/removed.html",
      "app/unlisted/home.html",
    ])
  })

  test("a built page without files, a planned page without a gap and a bad demo URL are drift", () => {
    const tree = memoryTree({
      ...base,
      ...coverage({
        "index.html": { status: "built", files: [], demo: "http://localhost/app-demo" },
        "home.html": { status: "planned", files: [], demo: null },
      }),
    })
    expect(ids(checkAppCoverage(tree)).sort()).toEqual([
      "app/built-without-files/index.html",
      "app/demo/index.html",
      "app/planned-without-gap/home.html",
    ])
  })

  test("a planned page listed before it is drawn, or naming files still to come, is no mismatch", () => {
    const planned = {
      status: "planned",
      files: ["qualitylayer/src/ui/Soon.tsx"],
      demo: null,
      gap: "being drawn",
    }
    const tree = memoryTree({
      ...base,
      ...coverage({ "index.html": built, "home.html": planned, "next.html": planned }),
    })
    const findings = checkAppCoverage(tree)
    expect(ids(findings)).toEqual([])
    expect(ids(findings, "warn")).toEqual(["app/missing-page/next.html"])
  })

  test("a page's dependencies are the model files its scripts and stylesheets load", () => {
    expect(pageDependencies(memoryTree(base), "home.html")).toEqual([
      `${M}model.css`,
      `${M}shell.jsx`,
    ])
  })
})

describe("Workflow", () => {
  const W = "qualitylayer/artifacts/app/workflow/"
  const flow = `export const FLOW_STEPS = [{ id: "plan", label: "Plan" }, { id: "implement", label: "Implement" }]
export const APPROVAL_STEPS = ["plan"]`
  const stages = `export const transitions = { plan: { gate_approved: "implement" }, implement: { tasks_complete: "verify" } }`
  const names = `export const NAMES = { plan: "01-plan.md", implement: "02-implement.md" }
export const agentFileOf = (role: keyof typeof NAMES) => "agents/" + NAMES[role]`
  const schema = (sections: [string, string, string, string?][]) =>
    JSON.stringify({
      sections: sections.map(([heading, show, writer, file]) => ({
        heading,
        show,
        writer,
        ...(file ? { file } : {}),
      })),
    })
  const data = (overrides: Record<string, unknown> = {}, proposed: unknown[] = []) => {
    const steps = [
      {
        id: "plan",
        name: "Plan",
        file: "01-plan.md",
        approve: true,
        exit: { event: "gate_approved", to: "Implement" },
        people: [
          { h: "Problem", w: "agent", s: "lead" },
          { h: "Decided with you", w: "ql", s: "fold" },
        ],
        agents: [{ h: "Context pointers", w: "agent", s: "detail" }],
        bug: { people: [{ h: "Is this the bug?", w: "agent", s: "lead" }] },
        ...overrides,
      },
      {
        id: "implement",
        name: "Implement",
        file: "02-implement.md",
        approve: false,
        exit: { event: "tasks_complete", to: "Verify" },
        people: [{ h: "Summary", w: "agent", s: "lead" }],
        agents: [{ h: "Start and test", w: "agent", s: "detail" }],
      },
    ]
    return JSON.stringify({ steps, proposed })
  }
  const tree = (dataText: string, extra: Record<string, string> = {}) =>
    memoryTree({
      [`${W}model.json`]: dataText,
      "qualitylayer/src/core/flow.ts": flow,
      "qualitylayer/src/core/task/stages.ts": stages,
      "qualitylayer/src/core/docs/names.ts": names,
      "qualitylayer/src/workflow/schemas/plan.json": schema([
        ["Problem", "lead", "agent", "people"],
        ["Decided with you", "lead-folded", "ql", "people"],
        ["Context pointers", "detail", "agent", "agents"],
      ]),
      "qualitylayer/src/workflow/schemas/plan-bugfix.json": schema([
        ["Is this the bug?", "lead", "agent", "people"],
      ]),
      "qualitylayer/src/workflow/schemas/implement.json": schema([
        ["Summary", "lead", "agent"],
        ["Start and test", "detail", "agent", "agents"],
      ]),
      ...extra,
    })

  test("a model that matches the steps, approvals, files, exits and sections is in sync", async () => {
    expect(ids(await checkWorkflow(tree(data())))).toEqual([])
  })

  test("a renamed step, a wrong approval, a wrong file and an exit to the wrong step are drift", async () => {
    const findings = await checkWorkflow(
      tree(
        data({
          name: "Talk",
          approve: false,
          file: "01-talk.md",
          exit: { event: "gate_approved", to: "Review" },
        }),
      ),
    )
    expect(ids(findings).sort()).toEqual([
      "workflow/plan/agent-file",
      "workflow/plan/approve",
      "workflow/plan/exit",
      "workflow/plan/file",
      "workflow/plan/name",
    ])
  })

  const row = (h: string, w: string, s: string, file: "people" | "agents" = "people") => ({
    h,
    w,
    s,
    file,
  })
  test("sections only on one side, shown differently, written by another, in another file and out of order are drift", () => {
    const model = [
      row("Decided with you", "agent", "lead"),
      row("Problem", "agent", "lead"),
      row("Extra", "agent", "lead"),
      row("Slice 1 … Slice N", "agent", "fold"),
      row("Context pointers", "agent", "detail"),
    ]
    const found = compareSections("plan", model, [
      { heading: "Problem", show: "lead", writer: "agent" },
      { heading: "Decided with you", show: "lead-folded", writer: "ql" },
      { heading: "Slice 1: <!-- fill -->", show: "lead-folded", writer: "agent" },
      { heading: "Context pointers", show: "detail", writer: "agent", file: "agents" },
      { heading: "Missing", show: "detail", writer: "agent" },
    ]).map((item) => item.id)
    expect(found.sort()).toEqual([
      "workflow/plan/Context pointers/file",
      "workflow/plan/Decided with you/show",
      "workflow/plan/Decided with you/writer",
      "workflow/plan/Extra/only-in-model",
      "workflow/plan/Missing/only-in-schema",
      "workflow/plan/Problem/order",
    ])
  })

  test("a bug's rows match the schema sections the feature rows leave", () => {
    const found = compareSections(
      "discuss",
      [row("Problem", "agent", "lead")],
      [
        { heading: "Problem", show: "lead", writer: "agent" },
        { heading: "The bug", show: "lead", writer: "agent" },
      ],
      [row("The bug", "agent", "lead")],
    )
    expect(found).toEqual([])
  })

  test("a bug schema the model draws separately is compared in full", async () => {
    const bug = (people: unknown[]) =>
      tree(
        JSON.stringify({
          steps: [
            {
              id: "plan",
              name: "Plan",
              file: "01-plan.md",
              approve: true,
              exit: { event: "gate_approved", to: "Implement" },
              people: [{ h: "Summary", w: "agent", s: "lead" }],
              agents: [{ h: "Start and test", w: "agent", s: "detail" }],
              bug: { people },
            },
          ],
        }),
        {
          "qualitylayer/src/workflow/schemas/plan-bugfix.json": schema([
            ["Summary", "lead", "agent"],
            ["Behaviour contract", "lead-folded", "agent"],
          ]),
        },
      )
    const found = await checkWorkflow(
      bug([
        { h: "Summary", w: "agent", s: "lead" },
        { h: "Before and after", w: "agent", s: "lead" },
      ]),
    )
    expect(ids(found).filter((id) => id.includes("/bug/"))).toEqual([
      "workflow/plan/bug/Before and after/only-in-model",
      "workflow/plan/bug/Behaviour contract/only-in-schema",
    ])
  })

  test("a difference the model proposes is planned; a proposed one that no longer differs is a warning", async () => {
    const findings = await checkWorkflow(
      tree(
        data({ name: "Talk" }, [
          { id: "workflow/plan/name", slice: "C6", note: "design wins" },
          { id: "workflow/implement/file" },
        ]),
      ),
    )
    expect(ids(findings)).toEqual([])
    expect(ids(findings, "planned")).toEqual(["workflow/plan/name"])
    expect(ids(findings, "warn")).toEqual(["workflow/stale-proposed/workflow/implement/file"])
    expect(findings.find((item) => item.level === "planned")?.message).toContain("C6: design wins")
  })

  test("a model.json that is missing or not JSON is reported", async () => {
    expect(ids(await checkWorkflow(tree("{")))).toEqual(["workflow/data"])
    expect(ids(await checkWorkflow(tree('{"steps": 1}')))).toEqual(["workflow/data"])
  })

  test("the step pages' coverage is checked and its planned pages are reported", async () => {
    const page = '<link rel="stylesheet" href="review.css"><h2>Problem</h2><b>Decided with you</b>'
    const covered = (pages: Record<string, unknown>) =>
      tree(data(), {
        [`${W}plan.html`]: page,
        [`${W}coverage.json`]: JSON.stringify({ pages }),
      })
    const planned = {
      status: "planned",
      files: ["qualitylayer/src/ui/steps/plan/Page.tsx"],
      demo: null,
      gap: "Problem as bullets",
    }
    const findings = await checkWorkflow(covered({ "plan.html": planned }))
    expect(ids(findings)).toEqual([])
    expect(ids(findings, "planned")).toEqual(["workflow/coverage/planned/plan.html"])
    expect(ids(await checkWorkflow(covered({})))).toEqual(["workflow/coverage/unlisted/plan.html"])
  })
})

describe("Website model", () => {
  const sha = (text: string) => createHash("sha256").update(text).digest("hex")
  const W = "qualitylayer/artifacts/site/website-model/"
  const manifest = {
    source: [
      { path: "docs/site/src/a.tsx", sha256: sha("a") },
      { path: "docs/site/src/b.tsx", sha256: sha("old b") },
      { path: "docs/site/src/gone.tsx", sha256: sha("gone") },
      { path: "qualitylayer/src/ui/Home.tsx", sha256: sha("old home") },
    ],
    generated: [{ path: "index.html", sha256: sha("<html>") }],
  }

  test("changed, new and removed export source are found; tests and unrecorded non-source are not", () => {
    const files: Record<string, string> = {
      "docs/site/src/a.tsx": "a",
      "docs/site/src/b.tsx": "new b",
      "docs/site/src/new.tsx": "new",
      "docs/site/src/new.test.tsx": "test",
      "docs/site/README.md": "not source",
    }
    const stale = staleSource(
      manifest,
      [...Object.keys(files), "docs/site/src/gone.tsx"],
      (path) => files[path],
    )
    expect(stale).toEqual({
      changed: ["docs/site/src/b.tsx"],
      added: ["docs/site/src/new.tsx"],
      removed: ["docs/site/src/gone.tsx"],
    })
  })

  test("guided demo browser modules are export inputs; presenter and captures are not", () => {
    const paths = [
      "docs/site/tools/demo/overlay.js",
      "docs/site/tools/demo/story.mjs",
      "docs/site/tools/demo/present.mjs",
      "docs/site/tools/demo/capture.png",
    ]
    const stale = staleSource({ source: [], generated: [] }, paths, () => "source")
    expect(stale.added).toEqual(paths.slice(0, 2))
  })

  test("website source is drift; shared App source is a warning, and drift for a release", () => {
    const stale = {
      changed: ["docs/site/src/b.tsx", "qualitylayer/src/ui/Home.tsx"],
      added: [],
      removed: [],
    }
    expect(websiteFindings(stale, false).map((finding) => [finding.id, finding.level])).toEqual([
      ["website/source", "error"],
      ["website/shared", "warn"],
    ])
    expect(websiteFindings(stale, true).map((finding) => finding.level)).toEqual(["error", "error"])
  })

  test("an edited generated page is drift", () => {
    const tree = memoryTree({
      [`${W}sync-manifest.json`]: JSON.stringify({ source: [], generated: manifest.generated }),
      [`${W}current/index.html`]: "<html>edited",
    })
    expect(ids(checkWebsite(tree, false))).toEqual(["website/generated"])
  })
})
