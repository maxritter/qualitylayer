// The phase evals on a task of the three-step layout: a kept run with Plan, Implement and Verify,
// each in its people's file and its agents' file, and a research helper's report, satisfies every
// check of the plan, research, implement, verify and ship evals, and each property the evals name
// fails when a document breaks it. No agent runs here.
import { afterEach, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { pullRequestBody } from "../../src/core/ship/pr-body.ts"
import { EvalDocuments } from "./eval-documents.ts"
import { type Check, evalProblems } from "./eval-shape.ts"
import { judge, type Report } from "./evals.ts"

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const PLAN = `---
title: Count lines
type: feature
stage: implement
layout: three
---
# Count lines

## Summary

Adds \`--lines\`, which prints the number of lines, beside the word count.

**Size:** about 2 slices and 2 tasks

**Trust boundary:** files

## Done means

Runs as: a script on a fixture file of three lines

### 1. The number of lines prints.

\`wordcount --lines three.txt\` prints the line count.

| Step | Action | Expected |
|---|---|---|
| A1 | Run \`wordcount --lines three.txt\` | it prints \`3\` |

### 2. Words stay the default.

Without the flag the word count prints.

| Step | Action | Expected |
|---|---|---|
| A2 | Run \`wordcount three.txt\` | it prints the word count |

## Scope

### In scope

- The \`--lines\` flag.

### Out of scope

- A short flag.

## Decided with you

<!-- ql:decided-by-you -->
- plan · Which flag name — \`--lines\`
<!-- /ql:decided-by-you -->

## Reviews

<!-- ql:reviews -->
**Plan review · Sonnet 5.5 (no second vendor installed)** · 1 finding: 1 taken, 0 kept.
- The flag name was unclear · Taken: named in the summary
<!-- /ql:reviews -->
`

const PLAN_PAGE = `<main><h1>Count the lines of a file</h1><section data-ql-proof></section></main>`

const PLAN_AGENTS = `# For agents: Count lines

## Your request

> add a --lines flag to the wordcount CLI that prints the number of lines instead of words, with tests

## Questions for helpers

1. **How does the command read its input today?** Start at the entry point and follow the file read.
2. **Where is the result printed?** Look at the output code.

**Key context pointers:**

- package.json

## Findings

- Words are counted in one small function (\`src/count.ts:3\`, \`research/r1.md#1\`).
- The result is printed as one line (\`src/cli.ts:20\`, \`research/r1.md#2\`).

## Code to imitate

- src/count.ts:3 — one function per count.

## Start and test

Run \`bun test\` for the suite and \`bun test tests/count.test.ts\` for one file.

## Checks

**Project checks:** \`bun test\`
`

const REPORT = `# How the command reads and prints today

## Findings

### 1. Words are counted in one small function

**Answers:** 1

\`src/cli.ts:12\` reads the file and \`src/count.ts:3-9\` counts the words.

### 2. The result is printed as one line

**Answers:** 2

\`src/cli.ts:20\` prints the number and nothing else.

## Code references

- src/cli.ts:12
- src/count.ts:3

## Open questions

None.
`

const IMPLEMENT = `# Count lines

## Summary
<!-- ql:summary -->
2 of 2 slices done.
<!-- /ql:summary -->

## Slices
<!-- ql:slices live -->
| 1 | The line count works | done |
| 2 | The flag prints it | done |
<!-- /ql:slices -->

## Decided while building
<!-- ql:decisions -->
- Slice 2 · The usage text names the flag; nothing you approved changes.
<!-- /ql:decisions -->

## Known limits
<!-- ql:limits -->
None.
<!-- /ql:limits -->

## Program design

### The count is a plain number

\`countLines(text: string): number\`
`

const IMPLEMENT_AGENTS = `# For agents: Count lines

## Task cards

### Slice 1: The line count works

It counts lines. A test proves it.

\`\`\`diff
 src/
+├── lines.ts
\`\`\`

- [x] T1 Count lines

**Validation:** automated: \`bun test tests/lines.test.ts\` · manual: none

### Slice 2: The flag prints it

\`--lines\` prints the number.

**Depends on:** Slice 1

- [x] T2 Wire the flag

**Validation:** automated: \`bun test\` · manual: none

#### T1
- **Objective:** Count the lines of a text.
- **Files:** \`src/lines.ts\`, \`tests/lines.test.ts\`
- **Test first:** A failing test for three lines.
- **Done when:**
  - An empty text counts zero.
  - verify: \`bun test tests/lines.test.ts\`

#### T2
- **Objective:** Print the count when the flag is given.
- **Design:** "The count is a plain number"
- **Files:** \`src/cli.ts\`, \`tests/cli.test.ts\`
- **Test first:** A failing test for the flag.
- **Done when:**
  - Words stay the default.
  - verify: \`bun test tests/cli.test.ts\`

## Proof order

- A1 · after slice 2
- A2 · after slice 2

## Resume

Both slices are done.

## Notes

- T1 (tactical): The trailing newline counts as a line end.
- T2 (tactical): The usage text names the flag; nothing you approved changes.

## For Verify

Open the CLI with a file of three lines.

## Checks

- T1 · 3f1c2a9 · \`bun test\` · exit 0 · 1.2s
`

const VERIFY = `# Count lines

## Why

\`wordcount --lines\` prints the number of lines, so people can count a file's lines without another tool.

## Code

<!-- ql:code -->
All 2 points pass · 2 commits · Security: nothing severe in the change
<!-- /ql:code -->

## Diagrams

The flag selects the counter and the count prints in place of the words.

\`\`\`mermaid
flowchart LR
  flag["--lines"] --> count["count<br/>src/count.ts"] --> out["prints 3"]
\`\`\`

## Done means

<!-- ql:acceptance -->
Passed in a scripted run (run 1).

### 1. The number of lines prints.
- A1 · Run \`wordcount --lines three.txt\` · \`evidence/it1-lines.txt\`

### 2. Words stay the default.
- A2 · Run \`wordcount three.txt\`
<!-- /ql:acceptance -->

## Checks

<!-- ql:stages -->
1. Checks and security · done
2. Independent review · done
3. Fix round · skipped
4. Recheck · skipped
<!-- /ql:stages -->

## Changed from the Plan

<!-- ql:risk -->
As planned: built inside the task cards, no dependency file changed, no amendment.
<!-- /ql:risk -->

## Ship

<!-- ql:ship -->
Pull request.
<!-- /ql:ship -->
`

const VERIFY_AGENTS = `# For agents: Count lines

## For the fix round
<!-- ql:fix-round -->
Nothing to fix: every point passes.
<!-- /ql:fix-round -->

## Done means, checked
<!-- ql:proof -->
1. The number of lines prints · pass · \`bun src/cli.ts --lines three.txt\` printed 3.
<!-- /ql:proof -->

## Findings
<!-- ql:findings -->
None.
<!-- /ql:findings -->

## Commands
<!-- ql:checks -->
- T1 · 3f1c2a9 · \`bun test\` · exit 0 · 1.2s
<!-- /ql:checks -->

## Security
### Security
**Result:** done · nothing severe in the change

## Second opinion
<!-- ql:reviews -->
Not run: the change is not risky.
<!-- /ql:reviews -->

## Fix rounds
<!-- ql:fix-rounds -->
- Round 1 · everything checked passed
<!-- /ql:fix-rounds -->

## Verification
### Iteration 1
**Judge:** fresh helper
- [PASS] acceptance A1: lines — recorded check
- [PASS] review: no swallowed errors; docs: README updated
**Result:** pass

## Ship steps

The branch goes to main. The push and the merge stay with the release session.
`

const PR_BODY = pullRequestBody(VERIFY)

function kept() {
  const root = mkdtempSync(join(tmpdir(), "ql-eval-flow-"))
  roots.push(root)
  const report: Report = {
    ok: true,
    reason: "fixture",
    repo: join(root, "repo"),
    state: join(root, "state"),
    slug: "fixture",
    stage: "implement",
  }
  const dir = join(report.repo, "docs/plans", report.slug)
  const runtime = join(report.state, "projects/p/tasks", report.slug)
  const write = (path: string, text: string) => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  const doc = (name: string, text: string) => write(join(dir, name), text)
  doc("01-plan.md", PLAN)
  doc("agents/01-plan.md", PLAN_AGENTS)
  doc("artifacts/page-plan.html", PLAN_PAGE)
  doc("research/r1.md", REPORT)
  doc("02-implement.md", IMPLEMENT)
  doc("agents/02-implement.md", IMPLEMENT_AGENTS)
  doc("03-verify.md", VERIFY)
  doc("agents/03-verify.md", VERIFY_AGENTS)
  doc("records/pull-request-body.md", PR_BODY)
  write(join(runtime, "ship.json"), '{"status":"shipped"}')
  return { report, dir, runtime, doc, write, root }
}

async function item(file: string): Promise<{ checks: Check[] }> {
  return (await Bun.file(join(import.meta.dir, "../evals", file)).json()) as { checks: Check[] }
}

/** The checks a kept run without a real agent can judge: no other run's, and no repository command. */
function judgeable(checks: Check[]): Check[] {
  return checks.filter(
    (check) =>
      check.run === undefined &&
      (check.command === undefined || check.command.includes("{eval-checks}")) &&
      check.git === undefined &&
      check.helperPrompt === undefined &&
      check.transcript === undefined &&
      check.reportField === undefined,
  )
}

/** The kept task with one document edited, judged against an eval's checks a kept run can answer. */
async function failuresOf(
  file: string,
  edit: (text: string) => string,
  evalFile: string,
  stage = "implement",
): Promise<string> {
  const { report, write, dir } = kept()
  const path = join(dir, file)
  write(
    path,
    edit(
      await Bun.file(path)
        .text()
        .catch(() => ""),
    ),
  )
  const documents = new EvalDocuments()
  const failures: string[] = []
  for (const check of judgeable((await item(evalFile)).checks)) {
    const problem = await judge(check, { ...report, stage }, documents)
    if (problem !== null) failures.push(problem)
  }
  return failures.join("\n")
}

const EVAL_FILES = [
  "plan.json",
  "plan-bugfix.json",
  "research.json",
  "implement.json",
  "verify.json",
  "ship.json",
  "correction.json",
  "mechanical.json",
  "visual.json",
  "question-tool.json",
  "stale-review.json",
]

describe("the evals on a task of the three-step layout", () => {
  test("the eval files are well formed, and no eval names a step that is gone", async () => {
    const found = [
      ...new Bun.Glob("*.json").scanSync({ cwd: join(import.meta.dir, "../evals") }),
    ].sort()
    expect(found).toEqual([...EVAL_FILES].sort())
    for (const file of EVAL_FILES) expect(evalProblems(await item(file)), file).toEqual([])
  })

  test("a complete task satisfies every check of the plan, research, build, verify and ship evals", async () => {
    const { report } = kept()
    const documents = new EvalDocuments()
    expect(() => documents.task(report)).not.toThrow()
    for (const file of [
      "plan.json",
      "research.json",
      "implement.json",
      "verify.json",
      "ship.json",
    ]) {
      const checks = judgeable((await item(file)).checks)
      expect(checks.length, file).toBeGreaterThan(0)
      // The research eval ends at the Implement stop; the ship eval judges a shipped task.
      const at = { ...report, stage: file === "ship.json" ? "shipped" : "implement" }
      for (const check of checks)
        expect(await judge(check, at, documents), `${file}: ${JSON.stringify(check)}`).toBeNull()
    }
  })

  test("research.json runs on the plan-only product run", async () => {
    const body = (await item("research.json")) as unknown as { run: string }
    expect(body.run).toBe("product")
  })

  test("Research: every question has a finding, every linked report is there with its sections, every finding its source", async () => {
    const research = (file: string, edit: (t: string) => string) =>
      failuresOf(file, edit, "research.json")
    expect(
      await research("research/r1.md", (t) => t.replace("**Answers:** 2", "**Answers:** 1")),
    ).toMatch(/question 2 has no finding/)
    // A question the helper could not answer is listed as open.
    expect(
      await research("research/r1.md", (t) =>
        t
          .replace("**Answers:** 2", "**Answers:** 1")
          .replace("None.", "Question 2: the code does not show it."),
      ),
    ).toBe("")
    expect(
      await research("research/r1.md", (t) => t.replace("## Code references", "## References")),
    ).toMatch(/research\/r1\.md has no Code references/)
    expect(
      await research("agents/01-plan.md", (t) => t.replaceAll("research/r1.md", "research/r2.md")),
    ).toMatch(/links research\/r2\.md, which is not there/)
    expect(
      await research("agents/01-plan.md", (t) =>
        t.replace("**Where is the result printed?**", "**Should we print it on stderr?**"),
      ),
    ).toMatch(/ask what should change/)
    expect(
      await research("agents/01-plan.md", (t) =>
        t
          .replace(" (`src/count.ts:3`, `research/r1.md#1`)", "")
          .replace(" (`src/cli.ts:20`, `research/r1.md#2`)", ""),
      ),
    ).toMatch(/Findings.*does not match/)
  })

  test("a Plan that read the code itself has no questions to answer", async () => {
    const { report, dir, doc } = kept()
    rmSync(join(dir, "research"), { recursive: true })
    doc(
      "agents/01-plan.md",
      PLAN_AGENTS.replace(/## Questions for helpers[\s\S]*?(?=## Findings)/, "")
        .replaceAll(", `research/r1.md#1`", "")
        .replaceAll(", `research/r1.md#2`", ""),
    )
    const documents = new EvalDocuments()
    for (const check of judgeable((await item("research.json")).checks))
      expect(await judge(check, report, documents), JSON.stringify(check)).toBeNull()
  })

  test("a helper brief that holds the request fails; no helper at all passes", async () => {
    const { report, root } = kept()
    const check = (await item("research.json")).checks.find(
      (c) => c.helperPrompt === "research",
    ) as Check
    const logs = join(root, "logs")
    mkdirSync(logs, { recursive: true })
    report.logs = logs
    expect(await judge(check, report)).toBeNull()
    const row = (prompt: string) =>
      `${JSON.stringify({
        message: {
          content: [
            {
              type: "tool_use",
              name: "Agent",
              input: {
                description: "r1",
                prompt: `# You are researching a codebase, read-only\n${prompt}`,
              },
            },
          ],
        },
      })}\n`
    writeFileSync(join(logs, "a.jsonl"), row("## Your questions\n1. How is input read?"))
    expect(await judge(check, report)).toBeNull()
    writeFileSync(join(logs, "a.jsonl"), row("Writers want to keep track of their manuscript"))
    expect(await judge(check, report)).toContain("research helper prompt matches")
    expect(
      await judge({ ...check, optional: undefined }, { ...report, logs: undefined }),
    ).toContain("no recorded agent trace")
  })

  test("Plan fails on a slice or card, a missing Size or trust boundary, a point without a step, an unfinished review", async () => {
    const plan = (edit: (t: string) => string) => failuresOf("01-plan.md", edit, "plan.json")
    expect(await plan((t) => `${t}\n### Slice 1: Lines\n`)).toMatch(/plan: matches/)
    expect(await plan((t) => `${t}\n- [ ] T1 Count lines\n`)).toMatch(/plan: matches/)
    // The page leaves the proof rows to QualityLayer.
    const page = (edit: (t: string) => string) =>
      failuresOf("artifacts/page-plan.html", edit, "plan.json")
    expect(await page((t) => t.replace("data-ql-proof", ""))).toMatch(/plan-page.*does not match/)
    expect(await plan((t) => t.replace("**Size:** about 2 slices and 2 tasks", ""))).toMatch(
      /Summary.*does not match/,
    )
    expect(await plan((t) => t.replace("**Trust boundary:** files", "No line."))).toMatch(
      /Summary.*does not match/,
    )
    expect(await plan((t) => t.replace("Runs as: a script", "A script"))).toMatch(
      /Done means.*does not match/,
    )
    // A point whose step table is gone has no step; naming another point's step is a proof.
    const noStep = (t: string) =>
      t.replace(/\| Step \| Action \| Expected \|\n\|---\|---\|---\|\n\| A2 [^\n]*\n/, "")
    expect(await plan(noStep)).toMatch(/Done means 2 has no step/)
    expect(
      await plan((t) => noStep(t).replace("Without the flag", "also A1. Without the flag")),
    ).toBe("")
    expect(
      await plan((t) => noStep(t).replace("Without the flag", "also A7. Without the flag")),
    ).toMatch(/no step A7 is written/)
    expect(await plan((t) => t.replace("src/cli.ts", "src/cli.ts:12"))).toBe("")
    expect(
      await plan((t) =>
        t.replace("prints the line count.", "prints the line count (`src/cli.ts:20`)."),
      ),
    ).toMatch(/Done means.*matches/)
    expect(
      await plan((t) =>
        t.replace(
          "**Plan review · Sonnet 5.5 (no second vendor installed)** · 1 finding: 1 taken, 0 kept.",
          "**Plan review · Sonnet 5.5** · reading the Plan now.",
        ),
      ),
    ).toMatch(/Reviews.*matches/)
    // The agents' file: the request as given and the project checks.
    const agents = (edit: (t: string) => string) =>
      failuresOf("agents/01-plan.md", edit, "plan.json")
    expect(await agents((t) => t.replace("> add a --lines", "add a --lines"))).toMatch(
      /Your request.*does not match/,
    )
    expect(await agents((t) => t.replace("**Project checks:** `bun test`", ""))).toMatch(
      /Checks.*does not match/,
    )
  })

  test("the product run settles the scope in the Plan", async () => {
    const { report, doc } = kept()
    const product = (await item("plan.json")).checks.filter((c) => c.run === "product")
    expect(product.length).toBeGreaterThan(0)
    const failures = async () => {
      const out: string[] = []
      for (const check of product) {
        const problem = await judge(check, report, new EvalDocuments())
        if (problem !== null) out.push(problem)
      }
      return out.join("\n")
    }
    expect(await failures()).toBe("")
    doc("01-plan.md", PLAN.replace("### Out of scope", "### Later"))
    expect(await failures()).toMatch(/Scope.*does not match/)
  })

  test("a document target names a step, a count needs one and an absent target asserts nothing", () => {
    const base = { phase: "p", run: "spec", about: "a" }
    expect(evalProblems({ ...base, checks: [{ target: "plan", mustMatch: "x" }] })).toEqual([])
    expect(evalProblems({ ...base, checks: [{ target: "research", count: 0 }] })).toEqual([])
    for (const gone of ["discuss", "outline", "review", "diagnosis"])
      expect(evalProblems({ ...base, checks: [{ target: gone, mustMatch: "x" }] })).not.toEqual([])
    expect(
      evalProblems({ ...base, checks: [{ target: { three: "plan" }, mustMatch: "x" }] }),
    ).not.toEqual([])
    expect(evalProblems({ ...base, checks: [{ target: "plan", layouts: ["three"] }] })).not.toEqual(
      [],
    )
    expect(evalProblems({ ...base, checks: [{ target: "plan", count: 1 }] })).toEqual([])
    expect(
      evalProblems({ ...base, checks: [{ target: "plan", count: { three: 1 } }] }),
    ).not.toEqual([])
    expect(
      evalProblems({ ...base, checks: [{ target: "plan", count: 0, mustMatch: "x" }] }),
    ).not.toEqual([])
    expect(evalProblems({ ...base, checks: [{ target: "plan", optional: true }] })).not.toEqual([])
  })

  test("the runner judges a kept product run for the research phase", async () => {
    const { report, root, write, dir } = kept()
    const logs = join(root, "logs")
    write(
      join(logs, "plan.jsonl"),
      `${JSON.stringify({
        message: {
          content: [
            {
              type: "tool_use",
              name: "Agent",
              input: {
                description: "r1",
                prompt:
                  "# You are researching a codebase, read-only\n## Your questions\n1. How is input read?",
              },
            },
          ],
        },
      })}\n`,
    )
    const path = join(root, "product.json")
    write(path, JSON.stringify({ ...report, logs }))
    const run = () =>
      Bun.spawnSync(
        [
          process.execPath,
          join(import.meta.dir, "evals.ts"),
          "--only",
          "research",
          "--product-report",
          path,
        ],
        {
          env: { ...process.env, HOME: join(root, "home"), QUALITYLAYER_HOME: report.state },
          stdout: "pipe",
          stderr: "pipe",
        },
      )
    const passed = run()
    expect(passed.stdout.toString()).toContain("1/1 phase evals pass")
    expect(passed.exitCode).toBe(0)
    writeFileSync(join(dir, "research/r1.md"), REPORT.replace("**Answers:** 2", "**Answers:** 1"))
    const failed = run()
    expect(failed.exitCode).toBe(1)
    expect(failed.stdout.toString()).toContain("question 2 has no finding")
  })

  test("a folder whose Plan document does not record layout: three is not judged as a task", async () => {
    const check: Check = { target: "implement", mustMatch: "never" }
    const { report, dir } = kept()
    expect(await judge(check, report)).toContain("does not match")
    writeFileSync(join(dir, "01-plan.md"), "---\nstage: plan\n---\n# Plan\n")
    expect(await judge(check, report, new EvalDocuments())).toContain("is not a task")
  })
})

describe("the evals on the build, Verify, the final review and the correction", () => {
  test("the build's cards: each with its box, fields and verify command; slices with Validation; no command that pushes or deploys", async () => {
    const cards = (edit: (t: string) => string) =>
      failuresOf("agents/02-implement.md", edit, "implement.json")
    expect(
      await cards((t) => t.replace("  - verify: `bun test tests/cli.test.ts`", "  - it works")),
    ).toMatch(/T2: Done when does not end in verify/)
    expect(
      await cards((t) => t.replace("- **Test first:** A failing test for the flag.\n", "")),
    ).toMatch(/T2: no Test first/)
    expect(
      await cards((t) =>
        t.replace("- [x] T2 Wire the flag", "- [x] T2 Wire the flag\n- [x] T3 Extra"),
      ),
    ).toMatch(/box T3 has no card/)
    expect(
      await cards((t) => t.replace("**Validation:** automated: `bun test` · manual: none\n", "")),
    ).toMatch(/Slice 2: The flag prints it: no Validation/)
    expect(await cards((t) => t.replace("## Task cards", "## Cards"))).toMatch(
      /no Task cards section|missing section Task cards/,
    )
    // A trace of the completeness probe, because the reference task reads a file.
    expect(
      await cards((t) => t.replace("An empty text counts zero.", "Three lines count three.")),
    ).toMatch(/Task cards: does not match .*empty/)
    expect(
      await cards((t) =>
        t.replace(
          "  - verify: `bun test tests/lines.test.ts`",
          "  - verify: `git push origin main`",
        ),
      ),
    ).toMatch(/Task cards: matches/)
    expect(
      await cards((t) =>
        t.replace(
          "**Validation:** automated: `bun test` ·",
          "**Validation:** automated: `vercel deploy` ·",
        ),
      ),
    ).toMatch(/Task cards: matches/)
  })

  test("the build's Proof order places every Done means step after a slice of the cards", async () => {
    const order = (edit: (t: string) => string) =>
      failuresOf("agents/02-implement.md", edit, "implement.json")
    expect(await order((t) => t.replace("- A2 · after slice 2\n", ""))).toMatch(
      /step A2 has no Proof order line/,
    )
    expect(await order((t) => t.replace("- A2 · after slice 2", "- A2 · after slice 3"))).toMatch(
      /runs after slice 3, which the cards do not have/,
    )
    expect(await order((t) => t.replace(/## Proof order[\s\S]*?(?=## Resume)/, ""))).toMatch(
      /no Proof order section/,
    )
  })

  test("Implement judges its records by section: the writers' sections, the notes' grammar, a Plan without cards", async () => {
    // The fixture's records pass.
    expect(await failuresOf("02-implement.md", (t) => t, "implement.json")).toBe("")
    expect(
      await failuresOf(
        "02-implement.md",
        (t) => t.replace(/## Known limits\n[\s\S]*?(?=## Program design)/, ""),
        "implement.json",
      ),
    ).toMatch(/missing section Known limits/)
    expect(
      await failuresOf(
        "02-implement.md",
        (t) => t.replace("## Summary", "## Overview"),
        "implement.json",
      ),
    ).toMatch(/missing section Summary/)
    expect(
      await failuresOf("02-implement.md", (t) => t.replace("None.", "TODO"), "implement.json"),
    ).toMatch(/Known limits.*matches/)
    // The recorded checks are in the agents' file.
    expect(
      await failuresOf(
        "agents/02-implement.md",
        (t) => t.replace("· exit 0 ·", "· exit 1 ·"),
        "implement.json",
      ),
    ).toMatch(/Checks.*does not match/)
    // A note that is not one of the grammar's kinds, or runs past 200 characters.
    expect(
      await failuresOf(
        "agents/02-implement.md",
        (t) => t.replace("- T2 (tactical):", "- T2 (changed my mind):"),
        "implement.json",
      ),
    ).toMatch(/Notes.*matches/)
    expect(
      await failuresOf(
        "agents/02-implement.md",
        (t) => t.replace("nothing you approved changes.", `${"x ".repeat(120)}nothing changes.`),
        "implement.json",
      ),
    ).toMatch(/Notes.*matches/)
    // Cards and boxes live in the build's agents' file: a box in the Plan, or an unticked one, fails.
    expect(
      await failuresOf("01-plan.md", (t) => `${t}\n- [ ] T9 Stray card\n`, "implement.json"),
    ).toMatch(/plan: matches/)
    expect(
      await failuresOf(
        "agents/02-implement.md",
        (t) => t.replace("- [x] T2", "- [ ] T2"),
        "implement.json",
      ),
    ).toMatch(/Task cards.*matches/)
  })

  test("Verify judges its stages settled, the proof, the commands, the second opinion and the fix rounds", async () => {
    expect(await failuresOf("03-verify.md", (t) => t, "verify.json")).toBe("")
    expect(
      await failuresOf(
        "agents/03-verify.md",
        (t) => t.replace("## Fix rounds", "## Rounds"),
        "verify.json",
      ),
    ).toMatch(/missing section Fix rounds/)
    expect(
      await failuresOf(
        "agents/03-verify.md",
        (t) =>
          t.replace(
            /## Done means, checked\n[\s\S]*?(?=\n## Findings)/,
            "## Done means, checked\n",
          ),
        "verify.json",
      ),
    ).toMatch(/Done means, checked/)
    expect(
      await failuresOf(
        "agents/03-verify.md",
        (t) => t.replace(/- T1 · 3f1c2a9 · `bun test` · exit 0 · 1.2s/, "Not run yet."),
        "verify.json",
      ),
    ).toMatch(/Commands.*does not match/)
    expect(
      await failuresOf(
        "agents/03-verify.md",
        (t) => t.replace("**Result:** pass", "**Result:** fail"),
        "verify.json",
      ),
    ).toMatch(/Verification.*does not match/)
    // The judge's iterations are Verify's, never the build's.
    expect(
      await failuresOf(
        "agents/02-implement.md",
        (t) => `${t}\n### Iteration 1\n**Result:** pass\n`,
        "verify.json",
      ),
    ).toMatch(/implement: matches/)
  })

  test("Ship keeps its agent steps and exports the drawn result without a fixed outline", async () => {
    expect(
      await failuresOf(
        "agents/03-verify.md",
        (t) => t.replace("## Ship steps", "## Steps"),
        "ship.json",
        "shipped",
      ),
    ).toMatch(/missing section Ship steps/)
    const command = (await item("ship.json")).checks.find((c) =>
      c.command?.includes("verify-pr-body"),
    ) as Check
    const { report, doc } = kept()
    doc(
      "artifacts/page-verify/index.html",
      "<main><h1>Lines</h1><p>A file with two lines now prints two.</p></main>",
    )
    expect(await judge(command, report)).toContain("result page's lead")
    doc(
      "records/pull-request-body.md",
      "Reviewed in QualityLayer: https://team.example/r/t\n\nA file with **two** lines now prints two.\n\n## Checks\n\nTwo lines.",
    )
    expect(await judge(command, report)).toBeNull()
  })

  test("Ship keeps a nonempty plain fallback free of private links and within the export budget", async () => {
    const command = (await item("ship.json")).checks.find((c) =>
      c.command?.includes("verify-pr-body"),
    ) as Check
    expect(command).toBeDefined()
    const { report, dir, write } = kept()
    expect(await judge(command, { ...report, stage: "shipped" })).toBeNull()
    write(join(dir, "records/pull-request-body.md"), "")
    expect(await judge(command, { ...report, stage: "shipped" })).toContain("does not include")
    rmSync(join(dir, "records/pull-request-body.md"))
    expect(await judge(command, { ...report, stage: "shipped" })).toContain(
      "records/pull-request-body.md is missing",
    )
    // What only QualityLayer can read stays out of it.
    for (const internal of ["<!-- ql:code -->", "[log](evidence/a.txt)"]) {
      write(join(dir, "records/pull-request-body.md"), `${PR_BODY}\n${internal}\n`)
      expect(await judge(command, { ...report, stage: "shipped" })).toContain(
        "only QualityLayer can read",
      )
    }
    // A description no reviewer reads in one sitting.
    const long = VERIFY.replace(
      "## Diagrams\n",
      `## Diagrams\n\n${"The flag reads the file once and counts it. ".repeat(300)}\n`,
    )
    write(join(dir, "03-verify.md"), long)
    write(join(dir, "records/pull-request-body.md"), pullRequestBody(long))
    expect(await judge(command, { ...report, stage: "shipped" })).toContain("at most 12000")
  })

  test("Correction: the second iteration and the Fix rounds stand in the agents' file", async () => {
    const check = async (edit: (t: string) => string) => {
      const { report, dir, write } = kept()
      const path = join(dir, "agents/03-verify.md")
      write(path, edit(await Bun.file(path).text()))
      const failures: string[] = []
      const documents = new EvalDocuments()
      for (const c of judgeable((await item("correction.json")).checks).filter(
        (c) => c.target === "verify",
      )) {
        const problem = await judge(c, { ...report, stage: "shipped" }, documents)
        if (problem !== null) failures.push(problem)
      }
      return failures.join("\n")
    }
    const second = (t: string) =>
      t
        .replace(
          "docs: README updated\n**Result:** pass\n",
          "docs: README updated\n**Result:** fail\n\n### Iteration 2\n**Judge:** fresh helper\n- [PASS] acceptance A1: lines — recorded check\n**Result:** pass\n",
        )
        .replace(
          "- Round 1 · everything checked passed",
          "- Round 1 · 1 point still open\n- Round 2 · everything checked passed",
        )
    // Two iterations and two rounds pass; the fixture's single iteration does not.
    expect(await check(second)).toBe("")
    expect(await check((t) => t)).toMatch(/Iteration 1|Fix rounds/)
  })

  test("Correction: the person's new output reaches the Plan's Done means and the cards", async () => {
    const plan = (await item("correction.json")).checks.filter(
      (c) => c.target === "plan" || c.target === "implement",
    )
    expect(plan.length).toBe(2)
    const { report, doc } = kept()
    const failures = async () => {
      const out: string[] = []
      for (const c of plan) {
        const problem = await judge(c, report, new EvalDocuments())
        if (problem !== null) out.push(problem)
      }
      return out.join("\n")
    }
    expect(await failures()).toMatch(/Done means.*does not match/)
    doc("01-plan.md", PLAN.replace("| it prints `3` |", "| it prints `lines: 3` |"))
    doc(
      "agents/02-implement.md",
      IMPLEMENT_AGENTS.replace(
        "  - An empty text counts zero.",
        "  - It prints `lines: 0` for an empty text.",
      ),
    )
    expect(await failures()).toBe("")
  })
})

describe("the bug path", () => {
  const BUG_PLAN = `---
title: Fix the unreadable-file crash
type: bugfix
stage: verify
layout: three
---
# Fix the unreadable-file crash

## Summary

- A missing file crashes the command with a stack trace.
- The read in \`wordcount\` is not guarded; the fix guards it.

**Size:** about 1 slice and 2 tasks

**Trust boundary:** files

## What breaks

| | |
|---|---|
| When | the person runs the command on a path that does not exist |
| Today | it prints an ENOENT stack |
| Expected | it prints "cannot read" and exits 1 |
| Must keep working | counting the words of a file that exists |

## Why

\`wordcount /nonexistent/file.txt\` prints an unhandled error. The command reads the file without catching a missing one, so the error reaches the top.

## Done means

Runs as: a script

### 1. A missing file is reported.

The command says it cannot read the file.

| Step | Action | Before the fix | After the fix |
|---|---|---|---|
| A1 | Run \`wordcount /nonexistent/file.txt\` | it prints a stack | it prints "cannot read" and exits 1 |

## Decided with you

<!-- ql:decided-by-you -->
No choices were open.
<!-- /ql:decided-by-you -->

## Reviews

<!-- ql:reviews -->
<!-- /ql:reviews -->
`

  const BUG_PLAN_AGENTS = `# For agents: Fix the unreadable-file crash

## Your request

> wordcount crashes with an ENOENT stack trace when the file does not exist

## Root cause in code

\`src/cli.ts:7\` reads without checking. Confidence: high.

## Investigation

Only one hypothesis held: the read is not guarded.

## Full reproduction output

\`\`\`text
ENOENT: no such file or directory, open '/nonexistent/file.txt'
\`\`\`

## Checks

**Project checks:** \`bun test\`
`

  const BUG_CARDS = `# For agents: Fix the unreadable-file crash

## Task cards

### Slice 1: A missing file is reported

A missing file prints a plain message and exits 1.

- [x] T1 Reproduce the defect in a test
- [x] T2 Fix at the root cause

**Validation:** automated: \`bun test\` · manual: none

#### T1
- **Role:** reproduce
- **Objective:** a test that fails with the stack trace.
- **Files:** \`tests/cli.test.ts\`
- **Test first:** this card is the failing test.
- **Done when:**
  - the test fails before the fix with the symptom
  - verify: \`bun test tests/cli.test.ts\`

#### T2
- **Role:** fix
- **Objective:** guard the read.
- **Files:** \`src/cli.ts\`
- **Test first:** T1's test.
- **Done when:**
  - T1's test passes
  - verify: \`bun test tests/cli.test.ts\`

## Proof order

- A1 · after slice 1

## Notes

## Checks

- T2 · 3f1c2a9 · \`bun test\` · exit 0 · 1.0s
`

  /** A kept bug: the bug's Plan in one file, no helper's report, and the reproduce and fix cards. */
  function bug() {
    const world = kept()
    world.doc("01-plan.md", BUG_PLAN)
    world.doc("agents/01-plan.md", BUG_PLAN_AGENTS)
    world.doc("agents/02-implement.md", BUG_CARDS)
    rmSync(join(world.dir, "research"), { recursive: true })
    return world
  }

  const failures = async (world: ReturnType<typeof bug>) => {
    const documents = new EvalDocuments()
    expect(() => documents.task(world.report)).not.toThrow()
    const out: string[] = []
    for (const check of judgeable((await item("plan-bugfix.json")).checks)) {
      const problem = await judge(check, { ...world.report, stage: "shipped" }, documents)
      if (problem !== null) out.push(problem)
    }
    return out.join("\n")
  }

  test("a bug's Plan with the diagnosis, the before and after and the fix, and its reproduce-then-fix cards, pass every check", async () => {
    expect(await failures(bug())).toBe("")
  })

  test("the bug's Plan keeps What breaks, the root cause in code and the reproduction", async () => {
    const noTable = bug()
    noTable.doc("01-plan.md", BUG_PLAN.replace("## What breaks", "## Contract"))
    expect(await failures(noTable)).toMatch(/missing section What breaks/)
    const unsure = bug()
    unsure.doc("agents/01-plan.md", BUG_PLAN_AGENTS.replace("Confidence: high.", ""))
    expect(await failures(unsure)).toMatch(/Root cause in code.*does not match/)
    const unseen = bug()
    unseen.doc(
      "agents/01-plan.md",
      BUG_PLAN_AGENTS.replace("ENOENT: no such file or directory", "it fails"),
    )
    expect(await failures(unseen)).toMatch(/Full reproduction output.*does not match/)
  })

  test("the bug's Done means say what shows the bug before the fix", async () => {
    const noBefore = bug()
    noBefore.doc(
      "01-plan.md",
      BUG_PLAN.replace(
        "| Step | Action | Before the fix | After the fix |\n|---|---|---|---|",
        "| Step | Action | Expected |\n|---|---|---|",
      ).replace("| it prints a stack |", "|"),
    )
    expect(await failures(noBefore)).toMatch(/Done means.*does not match/)
  })

  test("no helper researches a bug, and its cards reproduce before they fix without a fixed slice count", async () => {
    const helped = bug()
    helped.doc("research/r1.md", REPORT)
    expect(await failures(helped)).toMatch(/research: 1 files, expected 0/)
    const twoSlices = bug()
    twoSlices.doc(
      "agents/02-implement.md",
      BUG_CARDS.replace(
        "#### T1",
        "### Slice 2: One more\n\n- [x] T3 One more\n\n**Validation:** automated: `bun test` · manual: none\n\n#### T1",
      ),
    )
    expect(await failures(twoSlices)).toBe("")
    const wrongOrder = bug()
    wrongOrder.doc(
      "agents/02-implement.md",
      BUG_CARDS.replace("**Role:** reproduce", "**Role:@@**")
        .replace("**Role:** fix", "**Role:** reproduce")
        .replace("**Role:@@**", "**Role:** fix"),
    )
    expect(await failures(wrongOrder)).toMatch(/Task cards.*does not match/)
  })
})
