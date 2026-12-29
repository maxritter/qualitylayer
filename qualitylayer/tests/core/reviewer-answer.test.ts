// What QualityLayer reads out of a reviewer's own words. The one failure that matters: an answer that
// found something, or that says nothing about bugs, must never read as "all good".

import { expect, test } from "bun:test"
import { readAnswer } from "../../src/core/done/answer.ts"

const read = (text: string) => {
  const { points, bugs, readable } = readAnswer(text, [1, 2, 3])
  return { points: points.map(({ n, verdict }) => `${n} ${verdict}`), bugs, readable }
}

test("a reviewer's answer counts as it is meant, however it is laid out", () => {
  expect(
    read("1 pass: ran it\n2 fail: 500 on an empty name\n3 person: does it read well?\nbugs: none"),
  ).toEqual({
    points: ["1 pass", "2 fail", "3 user"],
    bugs: [],
    readable: true,
  })
  const table =
    "## Points\n| 1 | ✅ | works |\n| 2 | **FAIL** | wrong sum |\n\n## Bugs\n1. **high** src/a.ts:3 loses a row\n   when two write at once\n- src/b.ts:9 swallows the error\n\n## Notes\n- names"
  expect(read(table)).toEqual({
    points: ["1 pass", "2 fail"],
    bugs: ["high src/a.ts:3 loses a row when two write at once", "src/b.ts:9 swallows the error"],
    readable: true,
  })
  // Said twice, the worse word counts, and a point it could not check is not passed.
  expect(
    read(
      "1 pass: fine\n1. The link works once: fail, it works twice\n2 not checked: no login\nNo bugs found.",
    ),
  ).toEqual({
    points: ["1 fail"],
    bugs: [],
    readable: true,
  })
  expect(read("FAIL high a.ts:1 the total is wrong\n- [FAIL] low a.ts:2 a typo").bugs).toHaveLength(
    2,
  )
  // Neither a bug nor "none": the session has to read it.
  for (const vague of [
    "Looks right overall. But simultaneous writes lose rows.",
    "1 pass\n2 pass\n3 pass\nNo bugs found, except that src/a.ts loses rows.",
    "1 pass\n2 pass\n3 pass",
  ])
    expect(read(vague).readable).toBe(false)
})
