// What QualityLayer reads out of a reviewer's own words: nothing found is nothing found, whatever stands
// beside it, and an answer that says neither is no answer.

import { expect, test } from "bun:test"
import { entriesOf, readAnswer } from "../../src/core/done/answer.ts"

const read = (text: string) => {
  const { points, bugs, verdict } = readAnswer(text, [1, 2, 3])
  return { points: points.map((each) => `${each.n} ${each.verdict}`), bugs, verdict }
}

test("the lines a brief asks for are read, also in a list or a table", () => {
  const plain = "1 pass: ran it\n2 fail: 500 on an empty name\n3 person: does it read well?\n"
  const points = ["1 pass", "2 fail", "3 user"]
  expect(read(`${plain}bugs: none`)).toEqual({ points, bugs: [], verdict: true })
  const listed =
    "## Points\n| 1 | ✅ | works |\n- **2 fail**: wrong sum\n\n## Bugs\n- bug high src/a.ts:3 loses a row\n    when two write at once\nbug: src/b.ts:9 swallows the error\nNo other bugs."
  expect(read(listed)).toEqual({
    points: ["1 pass", "2 fail"],
    bugs: ["high src/a.ts:3 loses a row when two write at once", "src/b.ts:9 swallows the error"],
    verdict: true,
  })
  // Said twice, the worse word counts, and a point it could not check is not passed.
  const twice =
    "1 pass: fine\n1 fail: it works twice\n2 pass: ok\n2 not checked: no login\nbugs: none"
  expect(read(twice)).toEqual({ points: ["1 fail"], bugs: [], verdict: true })
})

test("nothing found passes with its notes beside it, and an answer without a verdict is none", () => {
  const passed = "1 pass: ran it\n2 pass: ran it\n3 pass: ran it\n"
  for (const clean of [
    `${passed}bugs: none\nOnly the admin route has no test.`,
    "bugs: none No security issues were found in the change.",
    "bugs: none. Read the admin route and its callers.",
    "### The admin route\nBugs: none",
    "1 pass with one serious problem: the admin route has no check\nbugs: none",
  ]) {
    const answer = readAnswer(clean, [1, 2, 3])
    expect([clean, answer.verdict, answer.bugs]).toEqual([clean, true, []])
    const kept = entriesOf(answer, 1)
    expect(kept.filter(({ verdict }) => verdict === "fail")).toEqual([])
    expect(kept.some(({ text }) => text === "No bug found.")).toBe(true)
    // Every word of it is kept, as a note the agent reads.
    if (clean.includes("admin"))
      expect(kept.filter(({ verdict }) => verdict === "note").map(({ text }) => text)).toEqual([
        expect.stringContaining("admin route"),
      ])
  }
  // A pass that takes itself back rules on no point.
  expect(read("1 pass with one serious problem: no check\nbugs: none").points).toEqual([])
  for (const none of [
    "Pass with one serious problem: the admin route has no check.",
    "Passed input is concatenated into the SQL at src/db.ts:4",
    `${passed}bugs: none that block, but src/a.ts loses rows`,
    `${passed}No bugs found, except that src/a.ts loses rows.`,
    "Keine Fehler, aber die Admin-Route prüft nichts.",
    "I can't help with a security review.",
    passed,
    "",
  ])
    expect([none, readAnswer(none, [1, 2, 3]).verdict]).toEqual([none, false])
  // What fails beyond the points it was asked about is a bug like any other.
  expect(read("7 fail: the export is empty\nbugs: none").bugs).toEqual([
    "7 fail: the export is empty",
  ])
})
