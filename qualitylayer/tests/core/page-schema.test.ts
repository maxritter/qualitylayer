// What an outline makes of Standard's documents: the sections of each file, their template and the
// words the agent gets.

import { describe, expect, test } from "bun:test"
import { headingSlug } from "../../src/core/docs/anchor.ts"
import { type DocFacts, schemaForDoc } from "../../src/core/docs/schema.ts"
import { splitSections } from "../../src/core/docs/sections.ts"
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
    gates: { ok: { kind: "approve" }, final: { kind: "approve" } },
    gateOrder: [],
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

describe("the plain document", () => {
  test.each(["plan", "build", "verify"] as const)(
    "the %s agreement keeps its markers and all Standard headings",
    (surface) => {
      const standard = schemaForDoc(FILE[PAGE_STEP[surface]], { type: "feature" })
      const { sections } = schemaOf(surface, "## Support (table: A, B)\nTwo lines.")
      if (!standard) throw new Error("Missing Standard schema")
      expect(sections.slice(0, -1)).toEqual(standard.sections)
      expect(sections.at(-1)).toEqual({
        heading: "Support",
        hint: "Two lines.",
        required: false,
        show: "lead",
        file: "people",
        writer: "agent",
      })
    },
  )

  test("a section in a legacy file stays readable without adding it to the agreement", () => {
    const schema = schemaOf("plan", PLAN)
    expect(schema.sections.find((s) => s.heading === "Risks")).toMatchObject({
      required: false,
      when: "only if needed",
    })
    expect(schema.sections.filter((s) => s.heading === "Scope")).toHaveLength(1)
    const { sections } = splitSections(
      "# P\n\n## Scope\n\nx\n\n## Extra\n\ny\n\n## Rollback\n\nz\n",
      schema.sections,
    )
    expect(sections.map(({ title, show }) => [title, show])).toEqual([
      ["Scope", "lead"],
      ["Extra", "lead-folded"],
      ["Rollback", "lead"],
    ])
  })
})

describe("the brief", () => {
  test("lists only named parts, group headings, hints and conditions", () => {
    const expected = `Two minutes to read.
- **Goal**
- **Scope**: At most six words an item.
- **Approach**
- **Risks** (only if needed)
- **How we prove it**
- **Operations**: For an engineer on call who has never seen this.
  - **Rollback**: Name the command.`
    expect(pageText(stageOf("plan", PLAN))).toBe(expected)
    expect(briefOf("plan", PLAN)).toBe(expected)
  })

  test("a block keeps its prompt, condition and hint without the drawing tags", () => {
    expect(
      briefOf(
        "verify",
        "# Verify (compact)\n## Threats (block: ql/plan/threat-matrix, only if needed, folded, icon: shield)\nStart here.",
        {
          "ql/plan/threat-matrix": "Map each boundary.",
        },
      ),
    ).toBe("- **Threats** (only if needed): Start here.\n  Map each boundary.")
  })

  test("only the next stop gets custom build sections, even without its own page", () => {
    const build = stageOf(
      "build",
      "# Implement\n## Slices\n# Release\n## Try it (table: A, B, only if needed)\nUse the app.",
      { gateOrder: [] },
    )
    const check = { ...build, id: "check", surface: "checks" as const }
    const stop = { ...check, id: "signoff", gateOrder: ["ok"] }
    const verify = stageOf("verify", "## Changes", { gateOrder: ["final"] })
    const stages = { build, check, signoff: stop, verify }
    const run = {
      pinnedSpec: { blueprint: { stages, stageOrder: Object.keys(stages) } },
    } as unknown as ResolvedFactoryRun
    const release = "- **Release**\n  - **Try it** (only if needed): Use the app."
    expect(pageText(run, build)).toBe("")
    expect(pageText(run, check)).toBe("")
    expect(pageText(run, stop)).toBe(release)
    expect(pageText(run, verify)).toBe("- **Changes**")
    const attempts = ["build", "check", "build", "verify"].map((stageId) => ({
      stageId,
    })) as unknown as ResolvedFactoryRun["attempts"]
    expect(pageText({ ...run, attempts }, verify)).toBe(`- **Changes**\n${release}`)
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
