// What QualityLayer reads out of a reviewer's own words. The one failure that matters: an answer that
// found something, or that says something nobody can sort, must never read as "all good".

import { expect, test } from "bun:test"
import { entriesOf, readAnswer } from "../../src/core/done/answer.ts"

const read = (text: string) => {
  const { points, bugs, readable } = readAnswer(text, [1, 2, 3])
  return { points: points.map(({ n, verdict }) => `${n} ${verdict}`), bugs, readable }
}

test("the lines a brief asks for are read, also in a list or a table", () => {
  const plain = "1 pass: ran it\n2 fail: 500 on an empty name\n3 person: does it read well?\n"
  const points = ["1 pass", "2 fail", "3 user"]
  expect(read(`${plain}bugs: none`)).toEqual({ points, bugs: [], readable: true })
  const listed =
    "## Points\n| 1 | ✅ | works |\n- **2 fail**: wrong sum\n\n## Bugs\n- bug high src/a.ts:3 loses a row\n    when two write at once\nbug: src/b.ts:9 swallows the error\nNo other bugs."
  expect(read(listed)).toEqual({
    points: ["1 pass", "2 fail"],
    bugs: ["high src/a.ts:3 loses a row when two write at once", "src/b.ts:9 swallows the error"],
    readable: true,
  })
  // Said twice, the worse word counts, and a point it could not check is not passed.
  const twice =
    "1 pass: fine\n1 fail: it works twice\n2 pass: ok\n2 not checked: no login\nbugs: none"
  expect(read(twice)).toEqual({ points: ["1 fail"], bugs: [], readable: true })
})

test("an answer with anything else in it is never clean, and every word of it is kept", () => {
  const passed = "1 pass: ran it\n2 pass: ran it\n3 pass: ran it\n"
  for (const nasty of [
    "Pass with one serious problem: the admin route has no check.",
    "Passed input is concatenated into the SQL at src/db.ts:4",
    `${passed}The admin route has no check.\nNo other bugs.`,
    `${passed}bugs: none\nOnly the admin route has no check.`,
    `${passed}bugs: none\u2028Only the admin route has no check.`,
    `${passed}   except that two writes at once lose a row\nbugs: none`,
    `${passed}bugs: none that block, but src/a.ts loses rows`,
    `${passed}No bugs found, except that src/a.ts loses rows.`,
    "1 pass with one serious problem: no check\nbugs: none",
    "1 pass/fail: depends on the clock\nbugs: none",
    "Keine Fehler, aber die Admin-Route prüft nichts.",
    "1 bestanden: läuft\nFehler: src/db.ts:4 setzt Eingaben in SQL ein",
    "問題なし。ただし管理画面に認証がありません。",
    "Bug-free, apart from the open admin route",
    "### SQL injection in src/db.ts\nbugs: none",
    `| ${"1"} | ⚠️ | half of it works |\nbugs: none`,
    passed,
    "",
  ]) {
    const answer = readAnswer(nasty, [1, 2, 3])
    expect([nasty, answer.readable]).toEqual([nasty, false])
    const kept = entriesOf(answer, 1)
    expect(kept.some(({ text }) => text === "No bug found.")).toBe(false)
    const words = kept.map(({ text }) => text).join(" ")
    if (/admin|SQL|rows?\b/.test(nasty)) expect(words).toMatch(/admin|SQL|rows?\b/i)
  }
  // What fails beyond the points it was asked about is a bug like any other.
  expect(read("7 fail: the export is empty\nbugs: none").bugs).toEqual([
    "7 fail: the export is empty",
  ])
})
