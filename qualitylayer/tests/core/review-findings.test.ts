// What the agents found in the change, on its lines: the Security review's `path:line`, the Second
// opinion's findings that cite a line (fixed, kept against its reviewer, or open), and what a reviewer
// asked from the workspace found. A finding that names no line of a changed file is left out. What
// the person did with one is kept with it.

import { describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { findingsIn } from "../../src/core/review/another.ts"
import {
  anchorIn,
  anotherRunsPath,
  disposeFinding,
  lineFindings,
  stageFindings,
} from "../../src/core/review/findings.ts"
import type { Task } from "../../src/core/task/store.ts"
import type { ComponentCheckRecord, ResolvedFactoryRun } from "../../src/factory-contracts.ts"
import { memCtx } from "../helpers/memCtx.ts"

const files = ["services/gateway/src/meter.ts", "src/core/config.ts"]
const task = {
  dir: "/repo/docs/plans/t",
  runtimeDir: "/runtime/t",
  repoRoot: "/repo",
  slug: "t",
} as Task

const VERIFY = `# Verify

## Security

### Security

- [ ] S1 high · src/core/config.ts:88 · a key read from the environment is logged · fix: drop it
- [x] S2 critical · services/gateway/src/meter.ts:12 · the account id is trusted from the client
- [ ] S3 low · src/core/config.ts:3 · a comment names an internal host
- [ ] S4 high · somewhere/else.ts:5 · not a file of this change
`

const SECOND = `# Verification review by Codex (gpt-6.1-sol · high)

REVISE: 3 items

1. A response that fails after next() is still metered (meter.ts:4); no test covers it.
   Answer: Taken · test added in 3f2a1c9
2. The plan is cached per account only, see \`services/gateway/src/meter.ts:6\`.
   Answer: Kept · Plans change only at the period boundary, see T3.
3. The README does not mention the meter.
`

describe("where a finding is", () => {
  test("citation boundaries preserve paths, punctuation and all supported line formats", () => {
    for (const citation of [
      "./src/core/config.ts:88",
      "src/core/config.ts#L88",
      "src/core/config.ts, line 88",
      "src/core/config.ts line 88",
    ]) {
      for (const before of ["", "(", "`", "see ", "é"]) {
        expect(anchorIn(`${before}${citation})`, files)).toEqual({
          file: "src/core/config.ts",
          line: 88,
        })
      }
    }
    expect(anchorIn("unknown.ts:7; meter.ts:0; meter.ts#L9", files)).toEqual({
      file: "services/gateway/src/meter.ts",
      line: 9,
    })
    expect(anchorIn("prefixsrc/core/config.ts:88", files)).toBeNull()
    expect(anchorIn("a...ts:4", ["a...ts"])).toEqual({ file: "a...ts", line: 4 })
  })

  test("an uncited filename token does not retry at every character", () => {
    const source = new URL("../../src/core/review/findings.ts", import.meta.url).href
    const result = spawnSync(
      process.execPath,
      [
        "--eval",
        `import { anchorIn } from ${JSON.stringify(source)}; const input = "a".repeat(200_000) + " ; src/core/config.ts:88"; if (anchorIn(input, ["src/core/config.ts"])?.line !== 88) process.exit(1)`,
      ],
      { timeout: 2_000, encoding: "utf8" },
    )
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(0)
  })

  test("a path and line it cites, as a changed file; a suffix of a path is enough", () => {
    expect(anchorIn("see src/core/config.ts:88 for it", files)).toEqual({
      file: "src/core/config.ts",
      line: 88,
    })
    expect(anchorIn("in `meter.ts#L4`", files)).toEqual({
      file: "services/gateway/src/meter.ts",
      line: 4,
    })
    expect(anchorIn("meter.ts, line 9", files)).toEqual({
      file: "services/gateway/src/meter.ts",
      line: 9,
    })
    expect(anchorIn("other.ts:3 and no line here", files)).toBeNull()
  })
})

describe("the findings on lines", () => {
  test("Security's critical and high ones on changed files; the Second opinion's that cite a line", async () => {
    const { ctx } = memCtx()
    await ctx.fs.writeFile(`${task.dir}/agents/03-verify.md`, VERIFY)
    await ctx.fs.writeFile(`${task.dir}/reviews/verify.md`, SECOND)
    const found = await lineFindings(ctx, task, files)
    expect(found.map((f) => [f.id, f.by, f.file, f.line, f.state, f.reason])).toEqual([
      ["security:S1", "Security review", "src/core/config.ts", 88, "open", undefined],
      ["security:S2", "Security review", "services/gateway/src/meter.ts", 12, "fixed", undefined],
      [
        "second-opinion:1",
        "Second opinion · Codex",
        "services/gateway/src/meter.ts",
        4,
        "fixed",
        undefined,
      ],
      [
        "second-opinion:2",
        "Second opinion · Codex",
        "services/gateway/src/meter.ts",
        6,
        "kept",
        "Plans change only at the period boundary, see T3.",
      ],
    ])
    expect(found[0]?.what).toBe("a key read from the environment is logged")
  })

  test("retired command records are left untouched and cannot add findings to retained reviews", async () => {
    const { ctx } = memCtx()
    await ctx.fs.writeFile(`${task.dir}/agents/03-verify.md`, VERIFY)
    await ctx.fs.writeFile(`${task.dir}/reviews/verify.md`, SECOND)
    const path = `${task.runtimeDir}/command-reviews.json`
    const prior = JSON.stringify([
      {
        head: "old-head",
        index: 0,
        cmd: "fixture-review",
        by: "fixture-review",
        state: "done",
        started: 1,
        findings: [{ n: 1, file: "src/core/config.ts", line: 2, what: "Retired command finding" }],
      },
    ])
    await ctx.fs.writeFile(path, prior)
    const found = await lineFindings(ctx, task, files)
    expect(found.map((finding) => finding.id)).toEqual([
      "security:S1",
      "security:S2",
      "second-opinion:1",
      "second-opinion:2",
    ])
    expect(await ctx.fs.readFile(path)).toBe(prior)
  })

  test("what a reviewer asked from the workspace found, and what the person did with a finding", async () => {
    const { ctx } = memCtx()
    await ctx.fs.writeFile(
      anotherRunsPath(task),
      JSON.stringify([
        {
          id: "9",
          by: "Claude Code",
          model: "sonnet",
          state: "done",
          started: 1,
          findings: [{ n: 1, file: "src/core/config.ts", line: 40, what: "An empty list throws." }],
        },
      ]),
    )
    await disposeFinding(ctx, task, "another:9:1", {
      kind: "dismissed",
      reason: "Lists are never empty here.",
    })
    const [f] = await lineFindings(ctx, task, files)
    expect([f?.id, f?.by, f?.state, f?.disposition?.kind, f?.disposition?.reason]).toEqual([
      "another:9:1",
      "Another reviewer · Claude Code",
      "open",
      "dismissed",
      "Lists are never empty here.",
    ])
  })
})

describe("what a factory's checks found", () => {
  const found = (stepId: string, outcome: string, ...at: [number, string][]) =>
    ({
      stepId,
      point: "suite",
      outcome,
      findings: at.map(([startLine, message], n) => ({
        id: `finding-${n + 1}`,
        file: "src/core/config.ts",
        startLine,
        message,
      })),
    }) as unknown as ComponentCheckRecord
  const runWith = (...rounds: [string, ...ComponentCheckRecord[]][]) =>
    ({
      pinnedSpec: {
        blueprint: { stages: { checks: { suite: "a" }, more: { suite: "b" } } },
        suites: {
          a: { steps: [{ id: "lint", label: "Types" }] },
          b: { steps: [{ id: "lint", label: "Style" }] },
        },
        reviews: {},
      },
      attempts: rounds.map(([stageId, ...checkRecords]) => ({ stageId, checkRecords })),
    }) as unknown as ResolvedFactoryRun
  const shown = (run: ResolvedFactoryRun) =>
    stageFindings(run, files).map(({ line, state, by }) => [line, state, by])
  const SAME = "Missing return"

  test("the same words on two lines are two findings, each with its own name", () => {
    const run = runWith(["checks", found("lint", "failed", [2, SAME], [10, SAME])])
    expect(shown(run)).toEqual([
      [2, "open", "Types"],
      [10, "open", "Types"],
    ])
    expect(new Set(stageFindings(run, files).map(({ id }) => id)).size).toBe(2)
  })

  test("the fixed one says so, and the other keeps its name while its line moves", () => {
    const first = runWith(["checks", found("lint", "failed", [2, SAME], [10, SAME])])
    const names = stageFindings(first, files).map(({ id }) => id)
    // The reviewer numbers its findings anew each round: the number names nothing.
    const later = runWith(
      ["checks", found("lint", "failed", [2, SAME], [10, SAME])],
      ["checks", found("lint", "failed", [10, SAME])],
      ["checks", found("lint", "failed", [12, SAME])],
    )
    expect(shown(later)).toEqual([
      [2, "fixed", "Types"],
      [12, "open", "Types"],
    ])
    expect(stageFindings(later, files).map(({ id }) => id)).toEqual(names)
    // One more where the moved one first stood is a finding of its own.
    const more = runWith(
      ["checks", found("lint", "failed", [10, SAME])],
      ["checks", found("lint", "failed", [12, SAME])],
      ["checks", found("lint", "failed", [10, SAME], [12, SAME])],
    )
    expect(new Set(stageFindings(more, files).map(({ id }) => id)).size).toBe(2)
  })

  test("a check of the same name in another suite settles nothing here", () => {
    expect(
      shown(
        runWith(["checks", found("lint", "failed", [2, SAME])], ["more", found("lint", "passed")]),
      ),
    ).toEqual([[2, "open", "Types"]])
  })
})

describe("another reviewer's reply", () => {
  test("one section per finding with its file and line; one on no changed line is dropped", () => {
    const reply = [
      "## F1 src/core/config.ts:40",
      "An empty list throws.",
      "",
      "## F2 docs/elsewhere.md:2",
      "Not part of the change.",
      "",
      "## F3 meter.ts:7",
      "The retry is billed twice.",
    ].join("\n")
    expect(findingsIn(reply, files)).toEqual([
      { n: 1, file: "src/core/config.ts", line: 40, what: "An empty list throws." },
      { n: 3, file: "services/gateway/src/meter.ts", line: 7, what: "The retry is billed twice." },
    ])
    expect(findingsIn("No findings.", files)).toEqual([])
  })
})
