// How a document is cut at its headings, and how each section is meant to be shown.

import { expect, test } from "bun:test"
import { splitSections as splitRecordSections } from "../../src/core/docs/sections.ts"

test("section headings drop their closing hashes and keep literal ones, empty titles and line-break grammar", () => {
  const values = [
    "",
    " ",
    "  ",
    "Title",
    "Title ##",
    "Title # #",
    "C#",
    "###",
    "Title\r",
    "Title\u2028",
    "Title\u2028##",
    "Title\u2028next",
    "\r#",
  ]
  for (const spaces of [" ", "  ", "   "])
    for (const value of values) {
      const line = `##${spaces}${value}`
      const expected = /^## +(.+?)(?:\s+#+)?\s*$/.exec(line)
      expect(splitRecordSections(`${line}\nBody.`, []).sections.map((s) => s.title)).toEqual(
        expected === null ? [] : [(expected[1] ?? "").trim()],
      )
    }
  const malformed = `## Heading${" ".repeat(60_000)}\u2028next`
  expect(splitRecordSections(`${malformed}\nBody.`, []).sections).toEqual([])
})

test("a section the schema does not list folds; without a schema every section leads", async () => {
  const { splitSections } = await import("../../src/core/docs/sections.ts")
  const md = "# T\n\n## Summary\n\nx\n\n## Invented by the agent\n\ny\n"
  const listed = splitSections(md, [{ heading: "Summary", show: "lead" }])
  expect(listed.sections.map((s) => [s.title, s.show])).toEqual([
    ["Summary", "lead"],
    ["Invented by the agent", "lead-folded"],
  ])
  expect(splitSections(md, []).sections.map((s) => s.show)).toEqual(["lead", "lead"])
})
