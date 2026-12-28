// The description of a task's pull request (core/ship/pr-body.ts), made from 03-verify.md for someone who
// reads it on GitHub: why, what changed, the diagrams and how each point was proven. What only means
// something in QualityLayer stays in the file, and what nobody wrote is left out, never named empty.

import { describe, expect, test } from "bun:test"
import { bodyFilePath, pullRequestBody, pullRequestBodyFile } from "../../src/core/ship/pr-body.ts"
import { WALK_AGENT, walkWorld, writeAgentVerify } from "../helpers/verifyRecords.ts"

test("the body says why and what proved each point, and has none of QualityLayer's own lines", async () => {
  const w = await walkWorld()
  await writeAgentVerify(w)
  await w.refresh()
  const text = await w.read("03-verify.md")
  // The file itself keeps them, for the person and the agents.
  expect(text).toContain("<!-- ql:code -->")
  expect(text).toContain("## Checks")
  const body = pullRequestBody(text, "3 of 3 proven")
  const headings = [...body.matchAll(/^## (.+)$/gm)].map((m) => m[1])
  // The reviewer passed two points; the person confirmed the one only they can judge.
  expect(headings).toEqual(["Why", "How it was proven"])
  expect([...body.matchAll(/^- \*\*(.+)\*\*$/gm)].map((m) => m[1])).toEqual([
    "The binary prints its version",
    "The help text names the flag",
    "The release notes read well",
  ])
  expect(body).toContain("the wording is clear to a user · confirmed by hand")
  expect(body).toContain(WALK_AGENT.Why as string)
  expect(body).not.toMatch(/<!--|!\[|data:image|evidence\/|records\/| · run \d/)

  // The file `gh --body-file` reads is that body.
  expect(await pullRequestBodyFile(w.ctx, w.task)).toBe(bodyFilePath(w.task))
  expect(await w.ctx.fs.readFile(bodyFilePath(w.task))).toBe(body)
})

test("every kind of line of a Verify file, as a reader of the pull request gets it", () => {
  const verify = [
    "---",
    "stage: verify",
    "---",
    "",
    "# The change",
    "",
    "## Why",
    "",
    "Totals were wrong. See [the plan](01-plan.md) and [the issue](https://github.com/acme/web/issues/4).",
    "",
    "- `mean()` averages a list.",
    "- Old exports keep their format.",
    "",
    "## Code",
    "",
    "<!-- ql:code -->",
    "All 2 points pass · 4 commits · Security: 1 finding",
    "<!-- /ql:code -->",
    "",
    "## Diagrams",
    "",
    "```mermaid",
    "flowchart TD",
    "  a --> b",
    "```",
    "",
    "## Interface",
    "",
    "### Settings",
    "",
    "<!-- ql:artifact settings -->",
    "![Settings](evidence/settings.png)",
    "<!-- /ql:artifact -->",
    "",
    "## Done means",
    "",
    "<!-- ql:acceptance -->",
    "Passed in a scripted run (run 2).",
    "",
    "### 1. Totals add up",
    "",
    "- A1 · `npm test` → 12 pass · `evidence/run-1.txt` · run 2",
    "  - Before the fix: `npm test` failed · `evidence/red.txt`",
    "2. The README names both · `evidence/run-2.txt`, `records/x.txt`",
    "<!-- /ql:acceptance -->",
    "",
    "## Checks",
    "",
    "<!-- ql:stages -->",
    "1. Checks and security · waiting · 1 check · 1 reused",
    "<!-- /ql:stages -->",
    "",
    "## Changed from the Plan",
    "",
    "<!-- ql:risk -->",
    "No file outside the task cards, no amendment to the approved Plan.",
    "<!-- /ql:risk -->",
    "",
    "## Ship",
    "",
    "Not shipped yet.",
  ].join("\n")
  expect(pullRequestBody(verify)).toBe(
    [
      "## Why",
      "",
      "Totals were wrong. See the plan and [the issue](https://github.com/acme/web/issues/4).",
      "",
      "## What changed",
      "",
      "- `mean()` averages a list.",
      "- Old exports keep their format.",
      "",
      "## Diagrams",
      "",
      "```mermaid",
      "flowchart TD",
      "  a --> b",
      "```",
      "",
      "## How it was proven",
      "",
      "- **Totals add up**",
      "  - `npm test` → 12 pass",
      "    - Before the fix: `npm test` failed",
      "- The README names both",
      "",
    ].join("\n"),
  )
})

test("a picture's lead goes with the picture, and a script on this computer is not named", () => {
  const verify = [
    "# T",
    "",
    "## Why",
    "",
    "Because.",
    "",
    "## Interface",
    "",
    "The running app, as built:",
    "",
    "![The list](evidence/screen-1.png)",
    "",
    "## Done means",
    "",
    "Each step passed a recorded check on this code; no fresh reviewer was due.",
    "",
    "### 1. It shows",
    "- A1 · Open it → Red · checked with `sh /private/tmp/agent/scratchpad/a7.sh`",
    "- A2 · Run it → 2 pass · checked with `bun test -t A2:`",
    "",
  ].join("\n")
  expect(pullRequestBody(verify)).toBe(
    [
      "## Why",
      "",
      "Because.",
      "",
      "## How it was proven",
      "",
      "- **It shows**",
      "  - Open it → Red",
      "  - Run it → 2 pass · checked with `bun test -t A2:`",
      "",
    ].join("\n"),
  )
})

test("the facts line stands over what was proven, and alone it is no section", () => {
  const verify = (proof: string) =>
    `# T\n\n## Why\n\nBecause.\n\n## Done means\n\n${proof}\n\n## Ship\n\nx\n`
  const facts = "1 of 1 proven, the code changed since commit 1a2b3c4"
  expect(pullRequestBody(verify("Passed in a scripted run (run 1).\n1. It adds"), facts)).toContain(
    `## How it was proven\n\n${facts}\n\n- It adds\n`,
  )
  expect(pullRequestBody(verify("No run has passed yet."), facts)).toBe("## Why\n\nBecause.\n")
})

test("nothing written gives no text: template comments and unproven points never go out", () => {
  const empty =
    "# T\n\n## Why\n\n<!-- fill: why this change, in two\nor three sentences -->\n\n## Done means\n\n<!-- ql:acceptance -->\nNo run has passed yet.\n<!-- /ql:acceptance -->\n\n## Ship\n\nx\n"
  expect(pullRequestBody(empty).trim()).toBe("")
  for (const said of [
    "No fresh reviewer judged these steps: A1.",
    "The Plan has no Done means step, so nothing proves what this change does.",
  ])
    expect(
      pullRequestBody(empty.replace("No run has passed yet.", `${said}\n1. It adds`)).trim(),
    ).toBe("")
})

test("without a Why in Verify the approved Plan's summary says it", async () => {
  const w = await walkWorld()
  await w.refresh()
  const plan = await w.read("01-plan.md")
  await w.ctx.fs.writeFile(
    w.path("01-plan.md"),
    plan.replace(/## Summary\n[\s\S]*?(?=\n## )/, "## Summary\n\nUsers can name their build.\n"),
  )
  await w.ctx.fs.writeFile(
    w.path("03-verify.md"),
    "# T\n\n## Why\n\n<!-- fill: why -->\n\n## Ship\n\nx\n",
  )
  const file = await pullRequestBodyFile(w.ctx, w.task)
  expect(await w.ctx.fs.readFile(file)).toBe("## Why\n\nUsers can name their build.\n")
})

describe("a diagram in the body", () => {
  const REVIEW = (fence: string) =>
    `# Review\n\n## Why\n\nWords.\n\n## What changed\n\n${fence}\n\n## Ship\n\nOutside.\n`

  test("a mermaid fence is exported as written", () => {
    const mermaid = "```mermaid\nflowchart LR\n  a --> b\n```"
    expect(pullRequestBody(REVIEW(mermaid))).toContain(mermaid)
  })

  test("Ship and what follows it are not the pull request's", () => {
    expect(pullRequestBody(REVIEW("A sentence."))).not.toContain("Outside.")
  })
})

describe("the body file after the pull request exists", () => {
  test("follows the document when it changes", async () => {
    const w = await walkWorld()
    await writeAgentVerify(w)
    await w.refresh()
    const file = await pullRequestBodyFile(w.ctx, w.task)
    expect(await w.ctx.fs.readFile(file)).not.toContain("A new why.")
    await w.ctx.fs.writeFile(
      w.path("03-verify.md"),
      (await w.read("03-verify.md")).replace(WALK_AGENT.Why as string, "A new why."),
    )
    await pullRequestBodyFile(w.ctx, w.task)
    expect(await w.ctx.fs.readFile(file)).toContain("A new why.")
  })
})
