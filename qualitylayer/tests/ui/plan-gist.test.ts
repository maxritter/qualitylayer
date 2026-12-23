// The line under the Plan's title, its second opinion in one line, and the names its diagrams get where
// Files lists them. Pure, so each reads as it is.

import { expect, test } from "bun:test"

import { diagramsOf } from "../../src/ui/steps/plan/plan-diagrams.ts"
import { planMeta } from "../../src/ui/steps/plan/plan-meta.ts"
import { reviewMeta, reviewOf } from "../../src/ui/steps/plan/plan-reviews.ts"

test("the review reads in the meta line as who, and how many changes were taken", () => {
  const review = reviewOf(
    "**Second opinion · Codex, GPT-6.1 Sol** · asked for 2 changes · 2 findings: 2 taken, 0 kept.",
  )
  expect(reviewMeta(review)).toBe("Codex reviewed it, 2 changes taken")
  expect(reviewMeta(reviewOf("**Plan review · Sonnet 5.5** · approved · nothing to change."))).toBe(
    "Sonnet 5.5 reviewed it, no changes",
  )
  expect(
    reviewMeta(reviewOf("**The Plan review could not run:** Codex could not be started.")),
  ).toBe("the reviewer could not run the review")
  expect(reviewMeta(null)).toBeNull()
})

test("a panel reads in the meta line as its round while it runs, then as how many reviewers read it", () => {
  const locked = "Approve unlocks when the panel's review is in (round 2 of 2, running 4:12)"
  const open = { phase: "open" as const, callsLeft: 0 }
  expect(planMeta({ ...open, locked, reviewState: "running" })).toBe(
    "reviewing Plan · round 2 of 2",
  )
  // The header's own words say the round, so the review adds nothing beside them.
  expect(
    reviewMeta(
      reviewOf(
        "**Review panel · Codex, Grok, Pi** · round 2 of 2, answering each other's findings.",
      ),
    ),
  ).toBeNull()
  expect(
    reviewMeta(
      reviewOf(
        "**Review panel · Codex, Grok, Pi** · asked for 3 changes · 3 findings: 2 taken, 1 kept.",
      ),
    ),
  ).toBe("3 reviewers read it, 2 changes taken")
  expect(reviewMeta(reviewOf("**Review panel · Codex, Pi** · approved · nothing to change."))).toBe(
    "2 reviewers read it, no changes",
  )
})

test("a Plan with only its design check says what that check found, naming no reviewer", () => {
  expect(reviewMeta(reviewOf("**Design reviewed** · 1 finding fixed."))).toBe(
    "design reviewed, 1 finding fixed",
  )
  expect(reviewMeta(reviewOf("**Design reviewed** · nothing to change."))).toBe(
    "design reviewed, nothing to change",
  )
})

test("the meta line is the document's state, when, and what it needs from the person", () => {
  const open = { phase: "open" as const, locked: null, callsLeft: 0 }
  expect(planMeta(open)).toBe("ready to approve")
  for (const [reviewState, words] of [
    ["running", "reviewing Plan"],
    ["done", "updating Plan"],
    ["failed", "review paused"],
    ["timed_out", "review paused"],
  ] as const) {
    expect(planMeta({ ...open, locked: "Wait for review", reviewState })).toBe(words)
  }
  expect(planMeta({ ...open, callsLeft: 2 })).toBe("ready to approve after your calls")
  expect(planMeta({ phase: "writing", locked: null, callsLeft: 0 })).toBe(
    "draft · Approve unlocks when it is complete",
  )
  const at = new Date(2026, 9, 8, 9, 41).getTime()
  expect(planMeta({ phase: "decided", locked: null, callsLeft: 0, decision: "approved", at })).toBe(
    "approved 09:41",
  )
  expect(planMeta({ ...open, callsLeft: 1, outside: true })).toBe(
    "ready to approve after your call · answer it in your own agent",
  )
  // A late answer locks Approve until the planner folds it in: the header says when it was sent.
  const sent = new Date(2026, 10, 11, 9, 31).getTime()
  expect(planMeta({ ...open, locked: "Approve waits…", folding: sent })).toBe(
    "answer sent 09:31 · the planner folds it in",
  )
  expect(planMeta({ ...open, locked: "Approve waits…" })).toBe("not ready to approve")
})

const DIAGRAMS = `## Diagrams

### Before and after

\`\`\`mermaid
flowchart LR
  a --> b
\`\`\`

One new path beside the request.

\`\`\`mermaid
sequenceDiagram
  A->>B: hi
\`\`\`

The retry carries the same id.
`

test("each diagram is a tab with its title, kind and one caption line", () => {
  const items = diagramsOf(DIAGRAMS)
  expect(items.map((item) => [item.title, item.kind, item.caption])).toEqual([
    ["Before and after", "before-after", "One new path beside the request."],
    ["The retry carries the same id", "sequence", "The retry carries the same id."],
  ])
  expect(items[1]?.code).toContain("sequenceDiagram")
})

test("legacy generic names use their captions and a stable ordinal when their text gives no name", () => {
  const flow = "\n\n```mermaid\nflowchart TD\na --> b\n```\n\n"
  const plan = `## Diagrams\n### Request routing${flow}### Flow${flow}Check whether the tool can run.\n\n### Flow${flow}### Flow${flow}`
  expect(diagramsOf(plan).map(({ id, title }) => [id, title])).toEqual([
    ["d1", "Request routing"],
    ["d2", "Check whether the tool can run"],
    ["d3", "Flow 3"],
    ["d4", "Flow 4"],
  ])
})

test("legacy diagram titles read inline link labels and shorten only at word boundaries", () => {
  const flow = "\n\n```mermaid\nflowchart TD\na --> b\n```\n\n"
  const heading = "Confirm the requester and the correctly matched order before running"
  const plan = `## Diagrams${flow}Read [the order](https://example.invalid/order) and [its status](https://example.invalid/status). Keep the detail below.\n\n### Flow${flow}${heading} confirmation.\n\n### Flow${flow}Read [order] and [status](https://example.invalid/status).`
  expect(diagramsOf(plan).map(({ title }) => title)).toEqual([
    "Read the order and its status",
    `${heading}…`,
    "Read [order] and status",
  ])
})

test("a Plan changed after its review says the review came before the last change (B27)", () => {
  const review = reviewOf("**Plan review · Codex** · approved after changes · 2 taken.")
  expect(reviewMeta(review, true)).toBe("Codex reviewed it before the last change")
})
