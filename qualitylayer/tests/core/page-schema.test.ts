// What an outline makes of Standard's documents: the sections of each file, their template and the
// words the agent gets.

import { describe, expect, test } from "bun:test"
import { headingSlug } from "../../src/core/docs/anchor.ts"
import { type DocFacts, schemaForDoc, templateFrom } from "../../src/core/docs/schema.ts"
import { splitSections } from "../../src/core/docs/sections.ts"
import { PAGE_FORMATS } from "../../src/core/factory/page-formats.ts"
import type { PageSurface } from "../../src/core/factory/page-outline.ts"
import {
  PAGE_STEP,
  pageOf,
  pageSchema,
  pageText,
  stagePage,
} from "../../src/core/factory/page-schema.ts"
import type { FactoryStageDef, ResolvedFactoryRun } from "../../src/factory-contracts.ts"

const FILE = { plan: "01-plan.md", implement: "02-implement.md", verify: "03-verify.md" }

const stageOf = (surface: PageSurface, text: string, more: Partial<FactoryStageDef> = {}) =>
  ({
    id: surface,
    surface,
    page: { file: `pages/${surface}.md`, from: "factory", text },
    ...more,
  }) as FactoryStageDef

function schemaOf(surface: PageSurface, text: string, facts: DocFacts = { type: "feature" }) {
  const standard = schemaForDoc(FILE[PAGE_STEP[surface]], facts)
  const page = stagePage(stageOf(surface, text))
  if (standard === undefined || page === null) throw new Error("no schema")
  return pageSchema(standard, page)
}
const headings = (...args: Parameters<typeof schemaOf>) =>
  schemaOf(...args).sections.map(({ heading }) => heading)
const briefOf = (surface: PageSurface, text: string, texts: Record<string, string> = {}) =>
  pageText({ pinnedTexts: texts }, stageOf(surface, text))

const PLAN = `# Plan (wide)

Two minutes to read.

## Goal (summary)

## Scope (columns: In, Out)

At most six words an item.

## Approach

## Risks (table: Risk, What we do, only if needed)

## How we prove it (done means, half)

# Operations (folded, icon: terminal)

For an engineer on call who has never seen this.

## Rollback (steps)

Name the command.
`

describe("the file", () => {
  test("follows the page, under Standard's headings for QualityLayer's parts", () => {
    expect(headings("plan", PLAN)).toEqual([
      "Summary",
      "Scope",
      "Approach",
      "Risks",
      "Done means",
      "Decided with you",
      "Reviews",
      "Rollback",
      "Prerequisites",
      "Added while building",
    ])
  })

  test("a part keeps its writer and marker; a Standard heading its hint, unless a format changes it", () => {
    const standard = schemaForDoc("01-plan.md", { type: "feature" })
    const at = (name: string) => schemaOf("plan", PLAN).sections.find((s) => s.heading === name)
    const was = (name: string) => standard?.sections.find((s) => s.heading === name)
    expect(at("Decided with you")).toEqual(was("Decided with you"))
    expect(at("Approach")?.hint).toBe(was("Approach")?.hint)
    expect(at("Scope")?.hint).toBe(
      "a list under `### In` and `### Out`; At most six words an item.",
    )
    expect(at("Risks")).toMatchObject({ required: false, when: "only if needed", show: "lead" })
    expect(at("Rollback")).toMatchObject({ required: true, show: "lead-folded", writer: "agent" })
  })

  test("Implement and Verify keep what QualityLayer writes beside the page", () => {
    expect(headings("build", "## For support\n\n## Slices\n")).toEqual([
      "Summary",
      "For support",
      "Slices",
      "Known limits",
      "Decided while building",
    ])
    expect(headings("verify", "## What changed for a customer\n\n## Proof (done means)\n")).toEqual(
      [
        "What changed for a customer",
        "Done means",
        "Code",
        "Interface",
        "Checks",
        "Changed from the Plan",
        "Ship",
      ],
    )
  })

  test("a bug's Plan and one from an existing plan follow the page too", () => {
    expect(headings("plan", "## Notes\n", { type: "bugfix" })).not.toContain("What breaks")
    expect(headings("plan", "## Notes\n", { type: "feature", origin: "existing-plan" })[0]).toBe(
      "Your request",
    )
  })

  test("the template holds the headings in order, an only-if section as a slot, hints in one line", () => {
    const template = templateFrom(
      schemaOf(
        "plan",
        "## Notes\n\nFirst line.\n\nSecond --> line.\n\n## Costs (only if it costs)\n",
      ),
      "Orders",
    )
    expect(template).toContain("## Notes\n\n<!-- fill: First line. Second → line. -->\n")
    expect(template).toContain(`<!-- optional section "Costs": write it only if it costs -->`)
    expect(template).not.toContain("## Approach")
  })

  test("a section the page does not name folds, wherever the agent adds it", () => {
    const { sections } = splitSections(
      "# P\n\n## Scope\n\nx\n\n## Extra\n\ny\n\n## Rollback\n\nz\n",
      schemaOf("plan", PLAN).sections,
    )
    expect(sections.map(({ title, show }) => [title, show])).toEqual([
      ["Scope", "lead"],
      ["Extra", "lead-folded"],
      ["Rollback", "lead-folded"],
    ])
  })
})

describe("the brief", () => {
  test("lists what the agent writes, in order, and what applies to a group", () => {
    expect(
      briefOf("plan", PLAN),
    ).toBe(`**The Plan page.** \`01-plan.md\` has these sections, in this order, in place of Standard's. Keep the headings.

Two minutes to read.

- **Summary**
- **Scope** (a list under \`### In\` and \`### Out\`): At most six words an item.
- **Approach**
- **Risks** (a table with the columns Risk, What we do; only if needed)
- **Done means**
- For an engineer on call who has never seen this:
  - **Rollback** (a numbered list, each step opening in bold): Name the command.

Leave out an *only if* section that does not apply, and say why in one line under \`## Left out\` in \`agents/01-plan.md\`. Another section that does not apply says \`None:\` and the reason. QualityLayer writes the sections this list does not name. Use a diagram or an artifact in any section where it says more than words. Add a section when the person needs one.`)
  })

  test("says nothing of looks, and gives a block's own prompt", () => {
    const brief = briefOf(
      "verify",
      "# Verify (compact)\n\n## Threats (block: ql/plan/threat-matrix, folded, icon: shield)\n",
      { "ql/plan/threat-matrix": "Map each boundary." },
    )
    expect(brief).toContain(
      "- **Threats** (as asked below)\n- **Interface** (when a screen changed)",
    )
    expect(brief).toContain("### Threats\n\nMap each boundary.")
    expect(brief).not.toMatch(/compact|folded|icon|shield|only if/)
  })

  test("every format but plain text says what to write", () => {
    for (const format of PAGE_FORMATS)
      expect(briefOf("plan", `## Notes (${format})\n`).includes("- **Notes** ("), format).toBe(
        format !== "text",
      )
  })

  test("a page that only moves QualityLayer's own parts asks for nothing", () => {
    expect(briefOf("build", "## Decided while building\n\n## Slices\n")).toBe("")
  })
})

test("an outline cannot name a section QualityLayer writes beside the page", () => {
  const message = 'QualityLayer writes "Ship" itself. Choose another title.'
  expect(stagePage(stageOf("verify", "## Ship (steps)\n"))?.problems).toEqual([
    { line: 1, message },
  ])
  expect(stagePage(stageOf("plan", "## Ship (steps)\n"))?.problems).toEqual([])
})

test("only plan, build and verify stages have a page", () => {
  expect(stagePage({ ...stageOf("plan", "## Notes\n"), surface: "checks" })).toBeNull()
  expect(pageOf(null, "plan")).toBeNull()
  const run = {
    pinnedSpec: { blueprint: { stages: { a: stageOf("plan", "## Notes\n") } } },
  } as unknown as ResolvedFactoryRun
  expect(pageOf(run, "plan")?.page.file).toBe("pages/plan.md")
  expect(pageOf(run, "verify")).toBeNull()
})

test("a heading keeps letters from every script and the existing ASCII spelling", () => {
  expect(headingSlug("リスク")).toBe("リスク")
  expect(headingSlug("**Риски** и затраты")).toBe("риски-и-затраты")
  expect(headingSlug("API リスク")).toBe("api-リスク")
  expect(headingSlug("Done means")).toBe("done-means")
  expect(headingSlug("…")).toBe("")
})
