// A task whose factory wrote its Plan, Implement or Verify page: the outline's order and titles, the
// parts from the same records as Standard's page, and the sections as the agent wrote them.

import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test"
import { schemaForDoc } from "../../src/core/docs/schema.ts"
import { splitSections } from "../../src/core/docs/sections.ts"
import type { PageSurface } from "../../src/core/factory/page-outline.ts"
import { pageOf, pageSchema } from "../../src/core/factory/page-schema.ts"
import type { Walkthrough } from "../../src/core/review/walkthrough.ts"
import type { TaskDetail } from "../../src/ui/api.ts"
import type { StepLive } from "../../src/ui/step-page/live.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { pageOf as cutPage } from "../helpers/stepPageFixture.ts"

const rtl: Rtl = await mountDom()
const { PlanStepPage } = await import("../../src/ui/steps/plan/Page.tsx")
const { ImplementStepPage } = await import("../../src/ui/steps/implement/Page.tsx")
const { ReviewStepPage } = await import("../../src/ui/steps/verify/ReviewPage.tsx")
const { stepDocumentOf } = await import("../../src/ui/step-page/document.ts")
const { stepState } = await import("../../src/ui/step-page/state.ts")
const diffLines = await import("../../src/ui/components-protocol/primitives/diff-lines.ts")
const { passageSection } = await import("../../src/ui/reader/selected-passage.ts")
const { createDemoApi } = await import("../../src/ui/demo/api.ts")
const { demoTask, DEMO_TASK_ID } = await import("../../src/ui/demo/task/index.ts")
const { demoWalkthrough } = await import("../../src/ui/demo/task/walkthrough.ts")

beforeEach(() => localStorage.clear())
afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))

const LIVE = {
  copy: () => {},
  theme: "light",
  busy: false,
  answer: () => {},
  decide: async () => true,
  mark: () => {},
  markSource: "01-plan.md",
  loadArtifact: () => Promise.reject(new Error("none")),
  loadEvidence: async () => ({ kind: "text", text: "" }),
} as unknown as StepLive

const factoryRun = (surface: PageSurface, text: string) =>
  ({
    runId: "run",
    factoryId: "ql/standard",
    projectId: "platform",
    checkoutId: "platform",
    attempts: [],
    pinnedSpec: {
      blueprint: {
        stageOrder: [surface],
        stages: {
          [surface]: {
            id: surface,
            surface,
            page: { file: `pages/${surface}.md`, from: "factory", text },
          },
        },
      },
    },
  }) as unknown as NonNullable<TaskDetail["factoryRun"]>

/** The file cut by the schema the task's page makes, as the server serves it. */
function cut(
  name: string,
  run: NonNullable<TaskDetail["factoryRun"]>,
  surface: PageSurface,
  markdown: string,
) {
  const standard = schemaForDoc(name, { type: "feature" })
  const page = pageOf(run, surface)
  if (standard === undefined || page === null) throw new Error("no page")
  return { name, role: null, ...splitSections(markdown, pageSchema(standard, page).sections) }
}

const names = (root: ParentNode) =>
  [...root.querySelectorAll("[data-section]")].map((each) => each.getAttribute("data-section"))
const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim()

const PLAN_PAGE = `# Plan (compact)

## Goal (summary)

## Risks (table: Risk, What we do, only if needed)

## Approach

## How we prove it (done means)

# Operations (icon: terminal)

## Rollback (steps, half)

## Rollout (timeline, half)
`
const PLAN_FILE = `# Plan: export one month

## Summary

- Admins export the invoices of one month.

## Approach

**Chosen:** a job writes the file.

- **Exports read only.** No invoice changes.

## Done means

### 1. The file holds the rows the page shows

Runs as: a script

| Step | Action | Expected |
|---|---|---|
| A1 | Export May | 412 rows |

## Decided with you

<!-- ql:decided-by-you -->
- Plan · Which months? — One month at a time
<!-- /ql:decided-by-you -->

## Rollback

1. **Switch the export off.** The button disappears.

## Rollout

<!-- fill: the dates -->

## Support note

Support gets the help text on Monday.
`

function plan(markdown = PLAN_FILE, page = PLAN_PAGE, more: Partial<TaskDetail> = {}) {
  const run = factoryRun("plan", page)
  const task = { ...demoTask("plan-approve"), ...more, factoryRun: run }
  const base = stepDocumentOf(task, "plan")
  if (base === null) throw new Error("no Plan")
  const doc = { ...base, markdown, ...cutPage(markdown) }
  return rtl.render(
    <PlanStepPage
      task={task}
      document={doc}
      sections={cut("01-plan.md", run, "plan", markdown)}
      state={stepState(task, doc, { mode: "live" })}
      mode="live"
      live={LIVE}
    />,
  ).container
}

describe("the Plan", () => {
  test("custom sections keep separate anchors after truncation", () => {
    const prefix = "a".repeat(80)
    const page = plan(
      `# Plan\n\n## Summary\n\nTest the API.\n\n## ${prefix}A\n\nOne.\n\n## ${prefix}B\n\nTwo.\n`,
      `## ${prefix}A (note)\n\n## ${prefix}B (warning)\n`,
    )
    expect(names(page)).toContain(`${prefix}B`)
    const second = page.querySelector(`[data-section="${prefix}B"]`)
    expect(second?.id).toBe(`bd-sec-${prefix}~2`)
    expect(second?.querySelector("h2")?.getAttribute("data-passage-section")).toBe(`${prefix}~2`)
  })

  test("stands in the outline's order, under its titles, with its group and its measure", () => {
    const page = plan()
    expect(names(page)).toEqual([
      "Goal",
      "Approach",
      "How we prove it",
      "Decided with you",
      "Rollback",
      "Rollout",
    ])
    expect(page.querySelector(".pg-group h2")?.textContent).toBe("Operations")
    expect(page.querySelector(".sp-page")?.hasAttribute("data-compact")).toBe(true)
    expect(text(page.querySelector('[data-section="How we prove it"]'))).toContain(
      "The file holds the rows the page shows",
    )
  })

  test("a section left out draws nothing; one that is missing says so; one the agent added folds after them", () => {
    const page = plan()
    expect(text(page)).not.toContain("Risks")
    expect(text(page.querySelector('[data-section="Rollout"]'))).toBe("Rollout not written")
    const added = page.querySelector('[data-testid="step-folds"] [data-fold="Support note"]')
    expect(text(added)).toContain("Support gets the help text on Monday.")
  })

  test("while the planner still writes, what it has not reached is not called missing", () => {
    const page = plan(PLAN_FILE, PLAN_PAGE, { gate: null })
    expect(text(page)).not.toContain("not written")
  })

  test("a Standard heading without a format keeps Standard's look", () => {
    const page = plan()
    expect(
      page.querySelector('[data-section="Approach"] [data-testid="plan-approach-labels"]'),
    ).not.toBeNull()
  })

  test("words under a renamed part belong to its section in the file", () => {
    const page = plan()
    const point = page.querySelector('[data-section="How we prove it"] li')
    expect(passageSection(point as Element)).toBe("done-means")
    expect(page.querySelector("#bd-sec-done-means")).not.toBeNull()
  })

  test("a Plan without proof says so under the page's own title", () => {
    const page = plan(PLAN_FILE.replace(/## Done means[\s\S]*?(?=## Decided)/, ""))
    const proof = page.querySelector('[data-section="How we prove it"]')
    expect(proof?.querySelector('[data-testid="no-done-means-step"]')).not.toBeNull()
    expect(page.querySelectorAll('[data-testid="no-done-means-step"]')).toHaveLength(1)
  })

  test("whatever the agent wrote beside a diagram, an artifact or a changed line stays on the page", () => {
    const section = (tag: string, body: string) => {
      const page = plan(
        `## Summary\n\n- One.\n\n## Notes\n\n${body}\n`,
        `# Plan\n\n## Notes (${tag})\n`,
      )
      const drawn = text(page.querySelector('[data-section="Notes"]'))
      rtl.cleanup()
      return drawn
    }
    const beside =
      "Before it.\n\nPICTURE\n\nIts caption.\n\n**Risk:** it fails.\n\n1. Try again.\n\n```sh\nmake\n```"
    for (const [tag, picture] of [
      ["diagram", "```mermaid\nflowchart TD\n  a --> b\n```"],
      ["artifact", "<!-- ql:artifact billing-mode -->\n<!-- /ql:artifact -->"],
      ["steps", "<!-- ql:artifact billing-mode -->\n<!-- /ql:artifact -->"],
    ] as const) {
      const drawn = section(tag, beside.replace("PICTURE", picture))
      for (const words of ["Before it.", "Its caption", "Risk: it fails.", "Try again.", "make"])
        expect(drawn.split(words), `${tag}: ${words}`).toHaveLength(2)
    }
    expect(
      section("diff", "```diff\n--- a/x.sql\n+++ b/x.sql\n@@ -1 +1 @@\n--- keep all rows\n+x\n```"),
    ).toBe("Notesx.sql@@ -1 +1 @@--- keep all rows+x")
    const { parseDiffLines } = diffLines
    expect(parseDiffLines("@@ -1 +1 @@\n--- keep\n+++ x")?.unified.map(({ kind }) => kind)).toEqual(
      ["hunk", "del", "add"],
    )
  })

  test("a decision that waits for the person keeps its card, whatever format its section has", () => {
    const task = demoTask("plan-decide")
    const doc = stepDocumentOf(task, "plan")?.markdown ?? ""
    const cards = (tag: string) => {
      const page = plan(doc, `# Plan\n\n## Engineering decisions${tag}\n`, task)
      const found = page.querySelectorAll(
        '[data-section="Engineering decisions"] [data-testid="plan-takeaway"]',
      ).length
      rtl.cleanup()
      return found
    }
    expect(cards("")).toBeGreaterThan(0)
    for (const tag of [" (options)", " (bullets, folded)", " (block: local/plan/choices)"])
      expect(cards(tag), tag).toBe(cards(""))
  })

  test("a building block draws its data and what the agent wrote beside it; without data the section stays as written", () => {
    const outline = "# Plan\n\n## Levels (block: local/plan/service-levels)\n"
    const written =
      '## Summary\n\n- One.\n\n## Levels\n\n```ql-data local/plan/service-levels\n{"name":"exports"}\n```\n\nMeasured last week.\n'
    const view = (data: unknown) =>
      [
        {
          surface: "plan",
          title: "Levels",
          view: {
            component: "local/plan/service-levels",
            componentDigest: "x",
            title: "Service levels",
            render: { tier: 1, tree: [{ as: "text", from: "/name" }] },
            data,
            fallbackMarkdown: "",
            readOnly: true,
          },
        },
      ] as unknown as TaskDetail["pageBlocks"]
    const drawn = plan(written, outline, { pageBlocks: view({ name: "exports" }) })
    expect(text(drawn.querySelector('[data-section="Levels"]'))).toBe(
      "LevelsexportsMeasured last week.",
    )
    rtl.cleanup()
    const bare = plan(written, outline, { pageBlocks: view(null) })
    expect(text(bare.querySelector('[data-section="Levels"]'))).toContain('{"name":"exports"}')
  })
})

describe("Implement", () => {
  const PAGE = `# Implement

## How to try it (steps)

## Where to look (files)

## Work (slices)
`
  const file = (markdown: string) =>
    `${markdown}\n## How to try it\n\n1. **Start it.** \`bun dev\`\n\n## Where to look\n\n- \`services/gateway/src/middleware.ts\` (changed) counts once\n- \`docs/none.md\` (new) help\n`

  test("draws its own sections and the slices under their titles; a changed file opens in the review", async () => {
    const run = factoryRun("build", PAGE)
    const task = {
      ...demoTask("now"),
      factoryRun: run,
    }
    const base = stepDocumentOf(task, "implement")
    if (base === null) throw new Error("no Implement")
    const doc = { ...base, markdown: file(base.markdown) }
    const walk = demoWalkthrough()
    const changed = walk.slices[0]?.files[0]?.path ?? ""
    expect(doc.markdown).toContain(changed)
    const api = Object.assign(createDemoApi(() => {}).api, { walkthrough: async () => walk })
    const page = rtl.render(
      <ImplementStepPage
        task={task}
        document={doc}
        sections={cut("02-implement.md", run, "build", doc.markdown)}
        state={stepState(task, doc, { mode: "live" })}
        mode="live"
        live={LIVE}
        api={api}
      />,
    ).container
    expect(names(page).slice(0, 3)).toEqual(["How to try it", "Where to look", "Work"])
    await rtl.waitFor(() =>
      expect([...page.querySelectorAll(".pg-files button")].map(text)).toEqual([changed]),
    )
    expect(
      page.querySelector('[data-section="Work"] #ib-slice-1, [data-section="Work"] .ib-slice'),
    ).not.toBeNull()
  })
})

describe("Verify", () => {
  const PAGE = `# Verify

## Proof (done means)

## Release note

## Screens (interface)
`
  async function review(
    page: string | null,
    walk = demoWalkthrough(),
    more: Partial<TaskDetail> = {},
    added = "",
  ) {
    const demo = createDemoApi(() => {}, "plan", {}, "verify")
    const task = { ...(await demo.api.task(DEMO_TASK_ID)), ...more }
    const run = factoryRun("verify", page ?? PAGE)
    if (page !== null) task.factoryRun = run
    const base = stepDocumentOf(task, "verify")
    if (base === null) throw new Error("no Verify")
    const markdown = `${base.markdown}\n## Release note\n\nYou can pay for what you use.\n${added}`
    const doc = { ...base, markdown }
    const api = Object.assign(demo.api, { walkthrough: async () => walk })
    const view = rtl.render(
      <ReviewStepPage
        task={task}
        document={doc}
        sections={
          page === null
            ? {
                name: "03-verify.md",
                role: "verify",
                ...splitSections(
                  markdown,
                  schemaForDoc("03-verify.md", { type: "feature" })?.sections ?? [],
                ),
              }
            : cut("03-verify.md", run, "verify", markdown)
        }
        state={stepState(task, doc, { mode: "live" })}
        mode="live"
        live={LIVE}
        api={api}
      />,
    )
    await view.findByTestId("review-code-row")
    await rtl.waitFor(() => expect(view.queryByText("Reading the output…")).toBeNull())
    return view.container
  }
  /** The header and Done means as drawn, apart from the part's own title. */
  const proofOf = (page: Element, title: string) => [
    text(page.querySelector('[data-testid="step-gist"]')),
    text(page.querySelector(`[aria-label="${title}"]`)).slice(title.length),
  ]

  test("keeps the parts the outline leaves out, and the checks where it says", async () => {
    const page = await review(PAGE)
    expect(names(page)).toEqual(["Proof", "Release note", "Screens", "Code", "Checks"])
    expect(page.querySelectorAll('[data-fold="Checks"]')).toHaveLength(1)
  })

  test.each([
    ["an own page", PAGE.replace("(checks)", "(checks, folded)")],
    ["Standard's", null],
  ])("%s ends in one frame: the checks and what the agent added", async (_name, own) => {
    const page = await review(own, demoWalkthrough(), {}, "\n## Not checked\n\n- The scans.\n")
    const frames = [...page.querySelectorAll(".bd-foldgroup")].filter((each) => text(each) !== "")
    expect(frames).toHaveLength(1)
    const folds = [...(frames[0]?.querySelectorAll("[data-fold]") ?? [])]
    expect(folds.map((each) => each.getAttribute("data-fold"))).toEqual(
      expect.arrayContaining(["Checks", "Not checked"]),
    )
  })

  const failed = (): Walkthrough => {
    const walk = demoWalkthrough()
    return {
      ...walk,
      points: walk.points.map((point, at) => (at === 0 ? { ...point, status: "failed" } : point)),
    } as Walkthrough
  }
  const unrun = (): Walkthrough => {
    const walk = demoWalkthrough()
    return { ...walk, acceptance: { ...walk.acceptance, steps: [] } }
  }
  test.each([
    ["a point that failed", failed, {}],
    ["a Plan nothing ran for", unrun, {}],
    [
      "a recheck",
      demoWalkthrough,
      {
        reviewFix: "judge",
        reviewEvidence: { current: false, currentCode: "new-code", checkedCode: "63bdc6e0a1" },
      },
    ],
  ] as [string, () => Walkthrough, Partial<TaskDetail>][])(
    "%s reads as on Standard's page",
    async (_name, walk, more) => {
      const own = proofOf(await review(PAGE, walk(), more), "Proof")
      rtl.cleanup()
      expect(own).toEqual(proofOf(await review(null, walk(), more), "Done means"))
      expect(own[1]).not.toBe("")
    },
  )
})
