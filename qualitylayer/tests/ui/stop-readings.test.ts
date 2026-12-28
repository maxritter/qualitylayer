// What a stop's page says before anything is drawn: the line of facts, the document without a page, the
// answers it rests on, the comments that wait, and where the person is reading. All pure.

import { describe, expect, test } from "bun:test"
import type { Comment } from "../../src/core/gate/comments.ts"
import { KEPT_RED, RED_ON_BASE } from "../../src/core/stop/facts-words.ts"
import type { ProofRow, StopFacts } from "../../src/core/stop/types.ts"
import type { TaskDetail } from "../../src/ui/api.ts"
import type { ArtifactLayout } from "../../src/ui/artifact/ArtifactPageFrame.tsx"
import { decidedRows, sealedAt } from "../../src/ui/steps/stop/decided-rows.ts"
import { headingOf } from "../../src/ui/steps/stop/ProofRows.tsx"
import {
  anchorOf,
  pageComments,
  placeOfComment,
  placesOf,
} from "../../src/ui/steps/stop/page-comments.ts"
import { arrive } from "../../src/ui/steps/stop/page-versions.ts"
import { plainDocument } from "../../src/ui/steps/stop/plain-document.ts"
import { planAmends } from "../../src/ui/steps/stop/plan-amends.ts"
import { placeAt, placeOn } from "../../src/ui/steps/stop/reading-place.ts"
import { factChips } from "../../src/ui/steps/stop/StopFactsLine.tsx"
import { ageWords } from "../../src/ui/steps/stop/StopLines.tsx"

const facts = (patch: Partial<StopFacts> = {}): StopFacts => ({
  points: { proven: 6, total: 6, failed: 0, yours: 0 },
  checks: { passed: 9, failed: 0 },
  notRun: [],
  red: [],
  moved: false,
  words: "",
  ...patch,
})
const said = (value: StopFacts) =>
  factChips(value).map(({ strong, words, tone }) => `${strong} ${words}${tone ? ` (${tone})` : ""}`)

describe("the line of facts", () => {
  test("a clean result says two things and warns of none", () => {
    expect(said(facts())).toEqual(["6 of 6 proven", "All checks passed"])
  })

  test("one red check, also one from before, is not all checks", () => {
    expect(said(facts({ red: [{ name: "lint", why: RED_ON_BASE }] }))).toEqual([
      "6 of 6 proven",
      "9 checks passed",
      "1 check red before this change (warn)",
    ])
  })

  test("what failed, did not run, was red before and moved each warns", () => {
    expect(
      said(
        facts({
          points: { proven: 4, total: 6, failed: 1, yours: 1 },
          checks: { passed: 8, failed: 0 },
          notRun: [{ name: "Browser", why: "no Chrome" }],
          red: [
            { name: "lint", why: RED_ON_BASE },
            { name: "types", why: KEPT_RED },
          ],
          moved: true,
        }),
      ),
    ).toEqual([
      "4 of 6 proven (danger)",
      "8 checks passed",
      "1 check not run (warn)",
      "1 check red before this change (warn)",
      "1 check kept red by you (warn)",
      "Code changed since this was checked (warn)",
    ])
    const plan = "6 of 6 proven, the Plan or its review changed since"
    expect(said(facts({ moved: true, words: plan })).at(-1)).toBe(
      "Plan or review changed since this was checked (warn)",
    )
    expect(said(facts({ checks: { passed: 8, failed: 2 } }))[1]).toBe("2 checks failed (danger)")
  })

  test("no points and no checks say nothing", () => {
    expect(said(facts({ points: null, checks: null }))).toEqual([])
    expect(
      said(facts({ points: { proven: 0, total: 0, failed: 0, yours: 0 }, checks: null })),
    ).toEqual([])
  })
})

describe("the plain document", () => {
  const PLAN = [
    "# Usage billing",
    "",
    "## Summary",
    "",
    "Counts once.",
    "",
    "## Done means",
    "",
    "### 1. No request is lost",
    "",
    "## Reviews",
    "",
    "**Second opinion** · approved",
    "",
    "## Scope",
    "",
    "```md",
    "## Not a heading",
    "```",
    "",
    "## Prerequisites",
    "",
    "<!-- fill: what it needs -->",
  ].join("\n")
  const cut = (proof: boolean) =>
    plainDocument(PLAN, { leaveOut: ["Reviews"], proof, proofHeading: "How we prove it" })

  test("the rows take the place of Done means; what the lines hold and what says nothing is left out", () => {
    const { before, after } = cut(true)
    expect(before).toBe("## Summary\n\nCounts once.")
    expect(after).toBe("## Scope\n\n```md\n## Not a heading\n```")
  })

  test("without rows the section stays, under the name a person reads", () => {
    const { before, after } = cut(false)
    expect(before).toContain("## How we prove it\n\n### 1. No request is lost")
    expect(before).not.toContain("Done means")
    expect(after).toBe("")
  })
})

test("a document's points are named by whether there are results of them yet", () => {
  const row: ProofRow = {
    point: 1,
    title: "t",
    how: "",
    state: "checking",
    words: "",
    evidence: [],
  }
  expect(headingOf([])).toBe("How we prove it")
  expect(headingOf([row])).toBe("How it was proven")
})

const layout = (patch: Partial<ArtifactLayout> = {}): ArtifactLayout => ({
  width: 1000,
  height: 3000,
  parts: [],
  ...patch,
})
const part = (label: string, top: number, left = 100, width = 800) => ({
  id: label,
  label,
  top,
  left,
  width,
  height: 200,
})

describe("where the person is reading", () => {
  const before = layout({ parts: [part("Summary", 0), part("Screens", 1000)] })

  test("stays at the same words when parts above them grew", () => {
    const place = placeAt(before, 1130)
    const after = layout({ height: 3400, parts: [part("Summary", 0), part("Screens", 1400)] })
    expect(placeOn(after, place)).toBe(1530)
  })

  test("falls back to the same share of the page when that part is gone", () => {
    const place = placeAt(before, 1500)
    expect(placeOn(layout({ height: 2000, parts: [part("Other", 0)] }), place)).toBe(1000)
  })
})

describe("a new version of the page", () => {
  const version = (n: number, html: string) => ({ n, file: "p.html", html })
  const held = { owner: "o", shown: version(1, "a"), next: null, asked: false, newer: null }

  test("takes over by itself while nobody reads, and waits while somebody does", () => {
    expect(arrive(held, version(2, "b"), false)).toMatchObject({
      shown: { n: 1 },
      next: { n: 2 },
      newer: null,
    })
    expect(arrive(held, version(2, "b"), true)).toMatchObject({
      shown: { n: 1 },
      next: null,
      newer: { n: 2 },
    })
  })

  test("the same page read again changes nothing", () => {
    expect(arrive(held, version(2, "a"), false)).toEqual(held)
  })
})

describe("the answers a page rests on", () => {
  const question = (number: number, at: number) => ({
    number,
    question: `Question ${number}`,
    choice: `Answer ${number}`,
    at,
  })
  const task = (patch: object = {}) =>
    ({
      items: [],
      answeredQuestions: [question(1, 10), question(2, 20)],
      ...patch,
    }) as unknown as TaskDetail

  test("newest first, each with Change until an approval was given on it", () => {
    const rows = decidedRows(task(), {}, true)
    expect(rows.map((each) => [each.question, each.change?.kind])).toEqual([
      ["Question 2", "question"],
      ["Question 1", "question"],
    ])
    const sealed = task({ gate: { decision: "approved", decided: 15 } })
    expect(sealedAt(sealed)).toBe(15)
    expect(decidedRows(sealed, {}, true).map((each) => each.change?.kind)).toEqual([
      "question",
      undefined,
    ])
  })

  test("a closed task shows them with nothing to change, and an old Plan's own rows still count", () => {
    const old = task({
      answeredQuestions: [question(1, 10)],
      parts: {
        plan: {
          decided: [
            { what: "Question 1", answer: "x" },
            { what: "Older", answer: "y" },
          ],
        },
      },
    })
    const rows = decidedRows(old, {}, false)
    expect(rows.map((each) => each.question)).toEqual(["Question 1", "Older"])
    expect(rows.every((each) => each.change === undefined)).toBe(true)
  })
})

describe("comments on the page", () => {
  const comment = (id: string, patch: Partial<Comment> = {}): Comment =>
    ({ id, doc: "p.html", quote: "", remark: id, created: 1, ...patch }) as Comment

  test("only the person's own that did not go back yet, on this page, oldest first", () => {
    const comments = [
      comment("late", { created: 5 }),
      comment("early", { created: 2 }),
      comment("other", { doc: "q.html" }),
      comment("sent", { delivered: true }),
      comment("done", { resolved: 3 } as unknown as Partial<Comment>),
    ]
    expect(pageComments({ comments }, "p.html").map(({ id }) => id)).toEqual(["early", "late"])
  })

  test("keeps the element it was made on, and says when that place is gone", () => {
    const spot = anchorOf({
      x: 10.4,
      y: 20.6,
      width: 100,
      height: 40,
      section: "Screens",
      mark: "element",
      target: { tag: "h2", text: "The invoice", selector: "#invoice" },
    } as never)
    expect(spot).toMatchObject({
      x: 10,
      y: 21,
      section: "Screens",
      kind: "element",
      rect: { x: 10, y: 21, width: 100, height: 40 },
    })
    const made = comment("c", { spot })
    expect(placesOf([made])).toMatchObject([{ key: "c", section: "Screens" }])
    expect(placeOfComment(made, [])).toEqual({ words: "The invoice", top: null, gone: false })
    expect(placeOfComment(made, [{ key: "c", how: "gone" }]).gone).toBe(true)
    expect(
      placeOfComment(made, [
        { key: "c", how: "element", box: { x: 0, y: 700, width: 1, height: 1 } },
      ]).top,
    ).toBe(700)
  })

  test("a whole section picked is named by its title, not by all its words", () => {
    const spot = {
      x: 0,
      y: 0,
      section: "Screens",
      target: { tag: "section", text: "w ".repeat(90) },
    }
    expect(placeOfComment(comment("c", { spot } as never), []).words).toBe("Screens")
  })
})

test("a page says it is old or changed, never both, and nothing while it is current", () => {
  const page = { older: null as string[] | null, changedSinceApproval: false }
  expect(ageWords(page, false)).toBeNull()
  expect(ageWords({ ...page, older: ["a.ts"] }, false)).toBe(
    "This page is older than the code: 1 file changed since.",
  )
  expect(ageWords({ ...page, older: ["a.ts", "b.ts"] }, true)).toContain("It is being drawn again.")
  expect(ageWords({ older: ["a.ts"], changedSinceApproval: true }, false)).toBe(
    "This page changed since your approval.",
  )
})

test("only the agent's own changes to an approved Plan are listed, oldest first", () => {
  const amend = (ts: number, extra: object = {}) => ({
    ts,
    event: "plan_amended",
    by: "agent",
    changed: ["01-plan.md"],
    note: `note ${ts}`,
    ...extra,
  })
  expect(
    planAmends([
      amend(3),
      { ts: 1, event: "gate_approved" },
      amend(2),
      amend(4, { changed: ["agents/02-implement.md"] }),
      amend(5, { by: "user" }),
      amend(6, { note: undefined }),
    ]),
  ).toEqual([
    { at: 2, note: "note 2" },
    { at: 3, note: "note 3" },
  ])
  expect(planAmends(undefined)).toEqual([])
})

describe("the page as it leaves the App's frame", () => {
  test("holds the proof rows the frame leaves out, so Compare and Export show them", async () => {
    const { pageWithRows } = await import("../../src/ui/steps/stop/page-with-rows.ts")
    const html = await pageWithRows("<h1>Plan</h1><section data-ql-proof></section>", {
      facts: facts({ words: "1 of 1 proven, 1 check not run" }),
      proof: [
        {
          point: 1,
          title: "The list opens",
          state: "proven",
          words: "passed",
          how: "",
          evidence: [],
        },
      ],
    })
    expect(html).toContain("<p>1 of 1 proven, 1 check not run</p>")
    expect(html).toContain("The list opens")
    expect(html).toContain("passed")
    const plan = "<h1>Plan</h1><section data-ql-proof></section>"
    expect(await pageWithRows(plan, { facts: null, proof: [] })).toBe(plan)
  })
})
