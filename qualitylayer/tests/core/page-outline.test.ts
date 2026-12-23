import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { pageEntries, parsePageOutline } from "../../src/core/factory/page-outline.ts"
import { PAGE_STEP } from "../../src/core/factory/page-schema.ts"

const PLAN = `# Plan

Two minutes to read.

## Goal (summary)

## Scope (columns: In, Out)

Six words an item.

## Risks (table: Risk, What we do, only if the design changes)

## Rollback (steps, folded)
`

describe("a factory's page outline", () => {
  test("keeps instructions in order and strips legacy tags", () => {
    const { intro, sections, problems } = parsePageOutline(PLAN, "plan")
    expect(problems).toEqual([])
    expect(intro).toBe("Two minutes to read.")
    expect(sections.map(({ title, onlyIf }) => [title, onlyIf])).toEqual([
      ["Goal", null],
      ["Scope", null],
      ["Risks", "the design changes"],
      ["Rollback", null],
    ])
    expect(sections[1]).toMatchObject({ hint: "Six words an item.", line: 7 })
  })

  test.each(
    "text note warning tabs bullets steps checklist columns cards options timeline numbers facts table diagram pictures artifact compare snippet diff files".split(
      " ",
    ),
  )("ignores %s without changing the outline", (tag) => {
    const outline = (tags: string) =>
      parsePageOutline(
        `# Plan (wide, compact)\n# Details (icon: clock, folded)\n## Costs (EUR) (${tags}only if needed)\nIn euros.`,
        "plan",
      )
    expect(outline(`${tag}, half, `)).toEqual(outline(""))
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
    expect(sections[1]).toMatchObject({
      block: "ql/plan/threat-matrix",
      onlyIf: "a, b change",
    })
  })

  test("reads a heading however an editor saved it", () => {
    const read = (source: string) => parsePageOutline(source, "plan")
    const saved = read(
      "\uFEFF# Plan (wide)\r\n\r\n##\u00a0Goal (summary)\r\n\r\n  ## Costs (EUR) (table)\r\n",
    )
    expect(saved.problems).toEqual([])
    expect(saved.sections.map(({ title }) => title)).toEqual(["Goal", "Costs (EUR)"])
    expect(read("## A (table: Plan, Price (EUR))\n").sections[0]?.title).toBe("A")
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
    expect(first?.onlyIf).toBe("a, b change")
    expect(second?.onlyIf).toBe("needed")
    expect(third?.title).toBe("C")
  })

  test("a further # heading starts a group; the parts that stay come before the first one", () => {
    const outline = parsePageOutline(
      "\n# Plan (wide, compact)\n\nShort.\n\n## Goal (summary)\n\n# Operations (folded, icon: terminal)\n\nFor the engineer on call.\n\n## Backfill (steps)\n",
      "plan",
    )
    expect(outline.problems).toEqual([])
    expect(outline).toMatchObject({ intro: "Short." })
    expect(outline.sections[1]?.group).toMatchObject({
      title: "Operations",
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
    ["## A (table, optional)", 1, 'Write "only if needed"'],
    ["## A\n`table` `only if needed`", 2, "Put it in the heading: ## A (table, only if needed)"],
    ["## A\n##B", 2, 'a space after "##"'],
    ["## A\n\n## a", 3, "already used in line 1"],
    ["## Goal (summary)\n## Summary", 2, 'Line 1 already shows "summary"'],
    ["## Done means (only if needed)", 1, "always there"],
    ["## Done means (summary)", 1, "Choose another title"],
    ["## A (block: one, block: two)", 1, "Choose one building block"],
    ["## A (checks)", 1, "is not on this page"],
    ["", 1, "No section yet"],
    [`## A\n${"x".repeat(64_000)}`, 1, "at most 64000 characters"],
    ["## A (block ql/plan/threat-matrix)", 1, "block: ql/plan/threat-matrix"],
    ["## A (block:)", 1, "Name the building block"],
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
})

describe("what people copy", () => {
  const root = join(import.meta.dir, "..", "..", "..")

  test("the shipped example pages hold no mistake", async () => {
    for (const surface of ["plan", "build", "verify"] as const) {
      const file = join(root, "factory/examples/pages", `${PAGE_STEP[surface]}.md`)
      const { problems, sections } = parsePageOutline(await Bun.file(file).text(), surface)
      expect(problems, file).toEqual([])
      expect(sections.length, file).toBeGreaterThan(0)
    }
  })

  test("the guide's page works", async () => {
    const guide = await Bun.file(join(root, "docs/docusaurus/docs/factories/authoring.mdx")).text()
    const page = /```md\n([\s\S]*?)```/.exec(guide)?.[1] ?? ""
    expect(parsePageOutline(page, "plan").problems).toEqual([])
  })
})
