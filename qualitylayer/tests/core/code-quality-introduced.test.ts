import { expect, test } from "bun:test"
import { changeLine } from "../../src/core/code-quality/introduced.ts"
import { introducedBetween, symbolOf } from "../../src/core/code-quality/introduced-match.ts"
import { smells } from "../helpers/fakeQlty.ts"

const of = (files: Record<string, string[]>) =>
  Object.entries(files).flatMap(([path, lines]) =>
    smells(path, lines.map((line) => (line ? `// smell ${line}` : "")).join("\n")),
  )
const between = (before: Record<string, string[]>, after: Record<string, string[]>) =>
  introducedBetween(of(after), of(before)).map(
    ({ finding, kind, from }) =>
      `${kind} ${finding.path} ${symbolOf(finding.message) || finding.rule} ${from ?? "-"}→${finding.actual}`,
  )

test("reads the function Qlty names, with any spelling, and none where it names none", () => {
  expect(symbolOf("Function with many returns (count = 7): classify")).toBe("classify")
  expect(symbolOf("Function with high complexity (count = 27): Store::load(x)")).toBe(
    "Store::load(x)",
  )
  expect(symbolOf("Deeply nested control flow (level = 5)")).toBe("")
})

test("unchanged debt is not introduced: an edited string, a shifted line, a reordered function", () => {
  const debt = ["function-complexity 20 load", "nested-control-flow 5", "return-statements 7 load"]
  expect(between({ "a.ts": debt }, { "a.ts": debt })).toEqual([])
  expect(between({ "a.ts": debt }, { "a.ts": ["", "", ...debt] })).toEqual([])
  expect(between({ "a.ts": debt }, { "a.ts": [...debt].reverse() })).toEqual([])
})

test("a new finding and a higher metric count; a lower one does not", () => {
  const before = { "a.ts": ["function-complexity 20 load"] }
  expect(between(before, { "a.ts": ["function-complexity 24 load"] })).toEqual([
    "worsened a.ts load 20→24",
  ])
  expect(between(before, { "a.ts": ["function-complexity 16 load"] })).toEqual([])
  expect(
    between(before, { "a.ts": ["function-complexity 20 load", "return-statements 6 load"] }),
  ).toEqual(["new a.ts load -→6"])
  expect(between({}, { "new.ts": ["return-statements 6 pick"] })).toEqual(["new new.ts pick -→6"])
})

test("rules that name no function compare per file: one more, or one deeper", () => {
  const before = { "a.ts": ["nested-control-flow 5", "nested-control-flow 6"] }
  expect(
    between(before, {
      "a.ts": ["nested-control-flow 6", "nested-control-flow 5", "nested-control-flow 5"],
    }),
  ).toEqual(["new a.ts qlty:nested-control-flow -→5"])
  expect(between(before, { "a.ts": ["nested-control-flow 6", "nested-control-flow 6"] })).toEqual([
    "worsened a.ts qlty:nested-control-flow 5→6",
  ])
})

test("a rename and a move to another edited file keep their debt", () => {
  const before = { "a.ts": ["function-complexity 20 load"] }
  expect(between(before, { "a.ts": ["function-complexity 20 read"] })).toEqual([])
  expect(between(before, { "b.ts": ["function-complexity 20 load"] })).toEqual([])
  expect(between(before, { "b.ts": ["function-complexity 25 load"] })).toEqual([
    "worsened b.ts load 20→25",
  ])
  expect(between(before, { "a.ts": ["function-complexity 22 read"] })).toEqual([
    "new a.ts read -→22",
  ])
})

test("a callback pulled out of its function is not new while the total does not grow", () => {
  const before = { "a.ts": ["function-complexity 40 render"] }
  expect(
    between(before, { "a.ts": ["function-complexity 18 render", "function-complexity 17 onRow"] }),
  ).toEqual([])
  expect(
    between(before, { "a.ts": ["function-complexity 30 render", "function-complexity 17 onRow"] }),
  ).toEqual(["new a.ts onRow -→17"])
})

test("a file over its limit may grow; a file that crosses it is new", () => {
  expect(between({ "a.ts": ["file-complexity 60"] }, { "a.ts": ["file-complexity 66"] })).toEqual(
    [],
  )
  expect(between({ "a.ts": [] }, { "a.ts": ["file-complexity 51"] })).toEqual([
    "new a.ts qlty:file-complexity -→51",
  ])
})

test("the agent's line names the place, the metric before and the id", () => {
  const [change] = introducedBetween(
    of({ "a.ts": ["", "function-complexity 24 load"] }),
    of({ "a.ts": ["function-complexity 20 load"] }),
  )
  if (!change) throw new Error("no change")
  const reviewed = { ...change.finding, state: "new" as const, sourceHash: "x", id: "abc" }
  expect(changeLine({ ...change, finding: reviewed })).toBe(
    "a.ts:2 Function with high complexity (count = 24): load, was 20 (abc)",
  )
})
