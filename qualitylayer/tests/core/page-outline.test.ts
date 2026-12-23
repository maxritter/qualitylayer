import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { ICON_NAMES } from "../../src/core/factory/icon-names.ts"
import { PAGE_FORMATS } from "../../src/core/factory/page-formats.ts"
import { pageEntries, parsePageOutline } from "../../src/core/factory/page-outline.ts"
import { PAGE_STEP } from "../../src/core/factory/page-schema.ts"
import {
  checksOf,
  codeOf,
  columnsOf,
  diffOf,
  factsOf,
  figureOf,
  filesOf,
  picturesOf,
  piecesOf,
  stepOf,
} from "../../src/ui/step-page/page/formats.ts"

const PLAN = `# Plan

Two minutes to read.

## Goal (summary)

## Scope (columns: In, Out)

Six words an item.

## Risks (table: Risk, What we do, only if the design changes)

## Rollback (steps, folded)
`

describe("a factory's page outline", () => {
  test("reads sections, formats, conditions and instructions in the order written", () => {
    const { intro, sections, problems } = parsePageOutline(PLAN, "plan")
    expect(problems).toEqual([])
    expect(intro).toBe("Two minutes to read.")
    expect(sections.map((each) => [each.title, each.format, each.onlyIf, each.folded])).toEqual([
      ["Goal", "text", null, false],
      ["Scope", "columns", null, false],
      ["Risks", "table", "the design changes", false],
      ["Rollback", "steps", null, true],
    ])
    expect(sections[1]).toMatchObject({ names: ["In", "Out"], hint: "Six words an item.", line: 7 })
  })

  test("adds the parts that always stay, the Summary first", () => {
    const titles = (source: string) =>
      pageEntries(parsePageOutline(source, "plan"), "plan").map((entry) => entry.title)
    expect(titles(PLAN)).toEqual([
      "Goal",
      "Scope",
      "Risks",
      "Rollback",
      "Done means",
      "Decided with you",
      "Reviews",
    ])
    expect(titles("## Notes\n")).toEqual([
      "Summary",
      "Notes",
      "Done means",
      "Decided with you",
      "Reviews",
    ])
  })

  test("reads the short form, and leaves other parentheses in the title", () => {
    const read = (source: string) => parsePageOutline(source, "plan")
    const { sections, problems } = read(
      "## Words (table: Place, Text)\n## Threats (block: ql/plan/threat-matrix, only if a, b change, folded)\n## Costs (EUR)\n## Proof (test)\n## Owners (teams)\n\n```\n## In a fence\n```\n",
    )
    expect(problems).toEqual([])
    expect(sections.map((each) => each.title)).toEqual([
      "Words",
      "Threats",
      "Costs (EUR)",
      "Proof (test)",
      "Owners (teams)",
    ])
    expect(sections[0]?.names).toEqual(["Place", "Text"])
    expect(sections[1]).toMatchObject({
      block: "ql/plan/threat-matrix",
      onlyIf: "a, b change",
      folded: true,
    })
  })

  test("reads a heading however an editor saved it", () => {
    const read = (source: string) => parsePageOutline(source, "plan")
    const saved = read(
      "\uFEFF# Plan (wide)\r\n\r\n##\u00a0Goal (summary)\r\n\r\n  ## Costs (EUR) (table)\r\n",
    )
    expect(saved).toMatchObject({ wide: true, problems: [] })
    expect(saved.sections.map(({ title, format }) => [title, format])).toEqual([
      ["Goal", "text"],
      ["Costs (EUR)", "table"],
    ])
    expect(read("## A (table: Plan, Price (EUR))\n").sections[0]?.names).toEqual([
      "Plan",
      "Price (EUR)",
    ])
    expect(read("## How (done-means)\n## scope (columns)\n").sections).toMatchObject([
      { part: "done means" },
      { title: "Scope" },
    ])
    expect(read("## 🚀\n## 🔥\n").problems).toEqual([])
    expect(read("## A\n\n````md\n```\n## In a fence\n```\n````\n\n## B\n").sections).toHaveLength(2)
  })

  test("commas: names go on, a condition ends at the next tag, `needed` ends at once", () => {
    const [first, second, third] = parsePageOutline(
      "## A (only if a, b change, table: Place, Text, half)\n## B (only if needed, snippet)\n## C (facts: Runs, Late after, icon: clock)\n",
      "plan",
    ).sections
    expect(first).toMatchObject({
      onlyIf: "a, b change",
      format: "table",
      names: ["Place", "Text"],
      half: true,
    })
    expect(second).toMatchObject({ onlyIf: "needed", format: "snippet" })
    expect(third).toMatchObject({ names: ["Runs", "Late after"], icon: "clock" })
  })

  test("a further # heading starts a group; the parts that stay come before the first one", () => {
    const outline = parsePageOutline(
      "\n# Plan (wide, compact)\n\nShort.\n\n## Goal (summary)\n\n# Operations (folded, icon: terminal)\n\nFor the engineer on call.\n\n## Backfill (steps)\n",
      "plan",
    )
    expect(outline.problems).toEqual([])
    expect(outline).toMatchObject({ wide: true, compact: true, intro: "Short." })
    expect(outline.sections[1]?.group).toMatchObject({
      title: "Operations",
      folded: true,
      icon: "terminal",
      hint: "For the engineer on call.",
    })
    expect(pageEntries(outline, "plan").map((entry) => entry.title)).toEqual([
      "Goal",
      "Done means",
      "Decided with you",
      "Reviews",
      "Backfill",
    ])
  })

  test("no outline hides what the person decides on", () => {
    const names = (surface: "build" | "verify") =>
      pageEntries(parsePageOutline("## Release note", surface), surface).map((entry) => entry.title)
    expect(names("build")).toEqual([
      "Release note",
      "Slices",
      "Known limits",
      "Decided while building",
    ])
    expect(names("verify")).toEqual(["Release note", "Code", "Interface", "Done means", "Checks"])
  })

  test.each([
    ["## A (colums: In, Out)", 1, 'Did you mean "columns: In, Out"?'],
    ["## A (table, optional)", 1, 'Write "only if needed"'],
    ["## A (table, diagram)", 1, "One format a section"],
    ["## A\n`table` `only if needed`", 2, "Put it in the heading: ## A (table, only if needed)"],
    ["## A\n##B", 2, 'a space after "##"'],
    ["## A\n\n## a", 3, "already used in line 1"],
    ["## Goal (summary)\n## Summary", 2, 'Line 1 already shows "summary"'],
    ["## Done means (only if needed)", 1, "always there"],
    ["## How (done means, table)", 1, "drawn by QualityLayer"],
    ["## Goal (summary, folded)", 1, "always stays open"],
    ["## Done means (summary)", 1, "Choose another title"],
    ["## A (checks)", 1, "is not on this page"],
    ["## A (code)", 1, 'For a code block write "snippet"'],
    ["## A (steps: One, Two)", 1, '"steps" takes no names'],
    ["## A (block: local/plan/sla, table)", 1, "One format a section"],
    ["## A (icon: sheild)", 1, 'Did you mean "icon: shield"?'],
    ["## A (half, folded)", 1, "takes the page's width"],
    ["## Done means (half)", 1, "needs the page's width"],
    ["## Goal (summary, icon: flag)", 1, 'Take "icon: flag" away'],
    ["## A (wide)", 1, "# Plan (wide)"],
    ["# Plan (folded)\n## A", 1, 'takes "wide" and "compact"'],
    ["## A\n# More (table)\n## B", 2, 'A group takes "folded" and "icon"'],
    ["## A\n# More (folded)\n## Reviews", 3, "Move it before line 2"],
    ["", 1, "No section yet"],
    [`## A\n${"x".repeat(64_000)}`, 1, "at most 64000 characters"],
    ["## A (columns In, Out)", 1, "(columns: In, Out)"],
    ["## A (icon shield)", 1, "(icon: shield)"],
    ["## A (block ql/plan/threat-matrix)", 1, "(block: ql/plan/threat-matrix)"],
    ["## A (block:)", 1, "Name the building block"],
    ["## A (table; only if needed)", 1, "(table, only if needed)"],
    ["## A (timeline half)", 1, "(timeline, half)"],
    ["## A (fold)", 1, 'Write "folded"'],
    ["## A (table, only when it costs)", 1, 'Write "only if it costs"'],
    ["## A\n\n```sh\nmake\n\n## B", 3, "This code block has no end"],
    ["## A\n<!-- later\n## B", 2, "This comment has no end"],
    ["## A\n#Operations\n## B", 2, 'a space after "#"'],
    ["## A\n# Done means\n## B (note)", 2, "is a part of this page"],
  ])("names the line and the fix: %s", (source, line, words) => {
    const [problem] = parsePageOutline(source, "plan").problems
    expect(problem?.line).toBe(line)
    expect(problem?.message).toContain(words)
  })

  test("a format takes what fits and leaves the rest", () => {
    const columns = columnsOf(
      "## Scope\n\n### In\n\n- One\n- Two\n\nA sentence.\n\n### Out\n\n- Three\n",
    )
    expect(columns.items).toEqual([
      { name: "In", items: ["One", "Two"] },
      { name: "Out", items: ["Three"] },
    ])
    expect(columns.rest).toBe("A sentence.")
    expect(factsOf("## F\n\n- **Runs:** daily\n- **Late after:** 07:00\n").items).toEqual([
      { label: "Runs", text: "daily" },
      { label: "Late after", text: "07:00" },
    ])
    expect(stepOf("**Load it.** Month by month.")).toEqual({
      title: "Load it",
      body: "Month by month.",
    })
  })

  test("reads figures, pieces, boxes, pictures, code and files from plain Markdown", () => {
    expect(figureOf("412,000")).toEqual({ value: "412,000", note: "" })
    expect(figureOf("40 s, was 6 min")).toEqual({ value: "40 s", note: "was 6 min" })
    const pieces = piecesOf(
      "## Ways\n\nTwo.\n\n### A job (chosen)\n\nIt waits.\n\n### A stream\n\nSimple.\n",
    )
    expect(pieces.rest).toBe("Two.")
    expect(pieces.items).toEqual([
      { title: "A job", markdown: "It waits.", chosen: true },
      { title: "A stream", markdown: "Simple.", chosen: false },
    ])
    expect(checksOf("- [x] One\n- [ ] Two\n- Three\n").items).toEqual([
      { text: "One", ticked: true },
      { text: "Two", ticked: false },
      { text: "Three", ticked: false },
    ])
    const pictures = picturesOf(
      "![A](evidence/a.png)\n![B](evidence/b.png)\n\nWith ![C](c.png) in words.\n",
    )
    expect(pictures.items.map((each) => each.file)).toEqual(["evidence/a.png", "evidence/b.png"])
    expect(pictures.rest).toBe("With ![C](c.png) in words.")
    const code = codeOf(
      "```diff\n--- a/x.ts\n+++ b/x.ts\n-a\n+b\n```\n\n```mermaid\nflowchart\n```\n",
    )
    expect(code.items.map(diffOf)).toEqual([{ file: "x.ts", text: "-a\n+b" }])
    expect(code.rest).toContain("mermaid")
  })

  test("a list is files only when every line names one", () => {
    expect(filesOf("- `src/a.ts` (new) counts once\n- src/b.ts\n").items).toEqual([
      { path: "src/a.ts", state: "new", note: "counts once" },
      { path: "src/b.ts", state: null, note: "" },
    ])
    expect(filesOf("- `src/a.ts` (new)\n- Nothing else changes\n").items).toEqual([])
  })
})

describe("what people copy", () => {
  const root = join(import.meta.dir, "..", "..", "..")

  test("the shipped example pages hold no mistake", async () => {
    for (const surface of ["plan", "build", "verify"] as const) {
      const file = join(root, "factory/examples/pages", `${PAGE_STEP[surface]}.md`)
      const { problems, sections } = parsePageOutline(await Bun.file(file).text(), surface)
      expect(problems, file).toEqual([])
      expect(sections.length, file).toBeGreaterThan(4)
    }
  })

  test("the guide's page works and it names every format and icon", async () => {
    const guide = await Bun.file(join(root, "docs/docusaurus/docs/factories/authoring.mdx")).text()
    const page = /```md\n([\s\S]*?)```/.exec(guide)?.[1] ?? ""
    expect(parsePageOutline(page, "plan").problems).toEqual([])
    expect(PAGE_FORMATS.filter((name) => !new RegExp(`\`${name}[\`:]`).test(guide))).toEqual([])
    expect(ICON_NAMES.filter((name) => !guide.includes(`\`${name}\``))).toEqual([])
  })
})
