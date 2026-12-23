// The one line above a page. What is open comes first, and only what was due and did not run counts
// as not run.
import { describe, expect, test } from "bun:test"
import type { ReviewOnlyRecord } from "../../src/core/review/review-only.ts"
import { factoryChecks, factsWords, reviewFacts } from "../../src/core/stop/facts.ts"
import { KEPT_RED, RED_ON_BASE } from "../../src/core/stop/facts-words.ts"
import type { ComponentCheckRecord, ResolvedFactoryRun } from "../../src/factory-contracts.ts"

type Facts = Parameters<typeof factsWords>[0]
const good: Facts = {
  points: { proven: 6, total: 6, failed: 0, yours: 0 },
  checks: { passed: 4, failed: 0 },
  notRun: [],
  red: [],
  moved: false,
}
const points = (over: Partial<NonNullable<Facts["points"]>>) => ({
  points: { proven: 5, total: 6, failed: 0, yours: 0, ...over },
})

describe("the words", () => {
  const cases: [string, Partial<Facts>, string][] = [
    ["all proven", {}, "6 of 6 proven · all checks passed"],
    ["no check recorded", { checks: null }, "6 of 6 proven"],
    [
      "one check did not run",
      { ...points({}), notRun: [{ name: "Code health" }] },
      "5 of 6 proven, 1 check not run",
    ],
    [
      "failed before not run before red before moved",
      {
        ...points({ proven: 3, failed: 1, yours: 1 }),
        checks: { passed: 2, failed: 1 },
        notRun: [{ name: "a" }, { name: "b" }],
        red: [
          { name: "lint", why: RED_ON_BASE },
          { name: "types", why: KEPT_RED },
        ],
        moved: true,
      },
      "3 of 6 proven, 1 failed, 1 yours to confirm, 1 check failed, 2 checks not run, 1 check red before this change, 1 check kept red by you, the code changed since",
    ],
    ["a stage without points", { points: null }, "all checks passed"],
    ["nothing recorded", { points: null, checks: null }, ""],
  ]
  for (const [name, over, words] of cases)
    test(name, () => expect(factsWords({ ...good, ...over })).toBe(words))
})

test("what moved is named with the commit the pass was given on", () => {
  const moved = { ...good, moved: true }
  expect(factsWords(moved, "proven", { commit: "1a2b3c4", code: true })).toBe(
    "6 of 6 proven, the code changed since commit 1a2b3c4",
  )
  expect(factsWords(moved, "proven", { commit: "1a2b3c4", code: false })).toBe(
    "6 of 6 proven, the Plan or its review changed since",
  )
})

const record = (stepId: string, over: Partial<ComponentCheckRecord>) =>
  ({ stepId, component: null, point: "suite", outcome: "passed", ...over }) as ComponentCheckRecord

const run = {
  pinnedSpec: {
    blueprint: {
      stageOrder: ["build", "checks", "sign-off", "verify"],
      stages: { checks: { suite: "s" }, verify: { suite: "s" } },
    },
    suites: { s: { steps: [{ id: "soak", label: "Five green runs" }] } },
    reviews: { sec: { id: "sec", label: "Security review" } },
  },
  attempts: [
    {
      stageId: "checks",
      checkRecords: [record("soak", { outcome: "failed" }), record("lint", {})],
    },
    {
      stageId: "checks",
      checkRecords: [
        record("soak", { outcome: "unavailable", reason: "No docker." }),
        record("project-checks", {}),
        record("sonar", { outcome: "not-needed" }),
        record("sec", { point: "review", outcome: "unverified" }),
        record("code", { point: "review", outcome: "failed" }),
      ],
    },
    { stageId: "verify", checkRecords: [record("late", { outcome: "failed" })] },
  ],
} as unknown as ResolvedFactoryRun

test("a factory's stop counts the newest result of each check up to it", () => {
  const found = factoryChecks(run, { id: "sign-off" }, false)
  expect(found).toEqual({
    passed: 2,
    failed: 0,
    notRun: [{ name: "Five green runs", why: "No docker." }, { name: "Security review" }],
    red: [],
  })
  // Where the task recorded its project checks itself, they are not counted twice.
  expect(factoryChecks(run, { id: "sign-off" }, true).passed).toBe(1)
})

test("the same check in two suites is two checks; a later run of one suite replaces its earlier one", () => {
  const step = { id: "qlty", kind: "builtin", use: "qlty" }
  const twice = {
    pinnedSpec: {
      blueprint: {
        stageOrder: ["structure", "copies", "verify"],
        stages: { structure: { suite: "a" }, copies: { suite: "b" }, verify: { suite: "b" } },
      },
      suites: {
        a: { steps: [{ ...step, label: "Structure" }] },
        b: { steps: [{ ...step, label: "Copies" }] },
      },
      reviews: {},
    },
    attempts: [
      { stageId: "structure", checkRecords: [record("qlty", { outcome: "unavailable" })] },
      { stageId: "copies", checkRecords: [record("qlty", { outcome: "unavailable" })] },
      { stageId: "verify", checkRecords: [record("qlty", {})] },
    ],
  } as unknown as ResolvedFactoryRun
  expect(factoryChecks(twice, { id: "copies" }, false).notRun).toEqual([
    { name: "Structure" },
    { name: "Copies" },
  ])
  expect(factoryChecks(twice, { id: "verify" }, false)).toMatchObject({
    passed: 1,
    notRun: [{ name: "Structure" }],
  })
})

test("a review of a finished change says which points hold and what was only read", () => {
  const review = {
    points: [
      { id: "1", text: "It logs in", state: "holds", how: "ran" },
      { id: "2", text: "It logs out", state: "holds", how: "read" },
      { id: "3", text: "It resets", state: "fails", how: "ran" },
    ],
    checks: [{ name: "test", result: "passed", detail: "" }],
    independent: true,
  } as unknown as ReviewOnlyRecord
  expect(reviewFacts(review).words).toBe("2 of 3 hold, 1 failed, 1 check not run")
})
