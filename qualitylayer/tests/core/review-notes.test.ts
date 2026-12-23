import { expect, test } from "bun:test"
import {
  changedAfter,
  changedWords,
  citedPaths,
  headline,
} from "../../src/core/task/review-notes.ts"

test("a finding's headline is its first sentence, without code asides or its evidence", () => {
  expect(
    headline(
      "T81's cap is the current Outline's first split (`count + 1`), not the first iteration's. On this Outline the re-check gets 5 shares — `evidence/it3-s4-shares-probe.txt`",
    ),
  ).toBe("T81's cap is the current Outline's first split, not the first iteration's")
  expect(
    headline(
      'a `DESIGN.md` that holds no tokens gets the page comment "no design file was found" — `evidence/it3-s1-scenario-19.txt`',
    ),
  ).toBe('A DESIGN.md that holds no tokens gets the page comment "no design file was found"')
})

test("code in a headline reads as its name", () => {
  expect(
    headline(
      'slice 36\'s `NO_CODE_KINDS = new Set(["done", "outline", "plan"])` (`qualitylayer/src/core/next.ts`) treats every failed `done` verdict as a gap. More follows.',
    ),
  ).toBe("Slice 36's NO_CODE_KINDS treats every failed done verdict as a gap")
  expect(headline("`checklist.ts` still calls `judgeShares(parseOutline(details))` alone.")).toBe(
    "Checklist.ts still calls judgeShares alone",
  )
})

test("a long first sentence is cut at a word, never mid-word", () => {
  const long = `${"word ".repeat(40)}end.`
  const cut = headline(long)
  expect(cut.length).toBeLessThanOrEqual(120)
  expect(cut.endsWith("word…")).toBe(true)
})

test("cited paths are the files a finding names, without line numbers or its own evidence", () => {
  expect(
    citedPaths(
      "`NO_CODE_KINDS` in `qualitylayer/src/core/next.ts:1320` and `seven-setup.spec.ts`; `config.json` and `GET /api/config` hold it — `evidence/a.png`",
    ),
  ).toEqual(["qualitylayer/src/core/next.ts", "seven-setup.spec.ts"])
})

test("a finding is marked changed only by later commits that touched a file it names", () => {
  const commits = [
    { slice: 41, files: ["qualitylayer/tests/frontend/seven-setup.spec.ts"] },
    { slice: 40, files: ["qualitylayer/src/core/next.ts"] },
    { slice: null, files: ["qualitylayer/src/core/next.ts"] },
  ]
  expect(changedAfter("in `core/next.ts:12`", commits)).toEqual([40, null])
  expect(changedWords(changedAfter("in `core/next.ts:12`", commits))).toBe("changed in step 40")
  expect(changedWords(changedAfter("`seven-setup.spec.ts` and `src/core/next.ts`", commits))).toBe(
    "changed in steps 40 and 41",
  )
  expect(changedAfter("`src/other.ts`", commits)).toEqual([])
  expect(changedAfter("`core/next.ts`", null)).toEqual([])
  expect(changedWords([null])).toBe("changed after checking")
  expect(changedWords([])).toBeNull()
})
