// What is taken out of a page before it leaves, and what is told instead of taken out.

import { describe, expect, test } from "bun:test"
import type { Comment } from "../../src/core/gate/comment-types.ts"
import { cleanerFor } from "../../src/core/share/clean.ts"
import { openComments } from "../../src/core/share/comments.ts"
import { datedProof } from "../../src/core/share/gather-stop.ts"
import { keyWarning } from "../../src/core/share/keys.ts"
import { sharedPath } from "../../src/core/share/paths.ts"
import { sharedDocument } from "../../src/core/share/plan-text.ts"
import type { Ctx } from "../../src/ctx.ts"
import { memCtx } from "../helpers/memCtx.ts"

const { ctx } = memCtx({ env: { HOME: "/Users/anna" } })
const clean = cleanerFor(ctx as Ctx, ["/Volumes/work/tide-clock"])

describe("a page leaves without", () => {
  test.each([
    ['<p data-ql-code="src/a.ts" id="x">', '<p id="x">'],
    ["<p data-ql-code='src/a b.ts'>", "<p>"],
    ["<p data-ql-code=src/a.ts>", "<p>"],
    ["<p data-ql-code>", "<p>"],
    ['<p data-ql-code={"src/a.ts"} />', "<p />"],
    [
      '<img data-ql-evidence="evidence/screen-1.png" src="data:image/png;base64,AA=="/>',
      '<img src="data:image/png;base64,AA=="/>',
    ],
    ["a<!-- ql:pack left out: secret/plan.png -->b", "ab"],
    ['<meta name="ql:draft-on" content="app-model">\n<p>', "<p>"],
  ])("%s", (from, to) => {
    expect(clean(from)).toBe(to)
  })

  test.each([
    ["/Users/anna/repos/tide/src/a.ts:4", "[path]"],
    ["see /Users/anna.", "see [path]"],
    ['href="file:///Users/anna/x.css"', 'href="file://[path]"'],
    ["/Volumes/work/tide-clock/src/a.ts", "[path]"],
    ["/Users/ben/notes/x.md", "[path]"],
    ["/home/ben/repos/x", "[path]"],
    [String.raw`C:\Users\ben\x.txt`, "[path]"],
    [String.raw`"C:\\Users\\ben\\x.txt"`, '"[path]"'],
  ])("the folder in %s", (from, to) => {
    expect(clean(from)).toBe(to)
  })

  test("what only looks like a folder stays", () => {
    for (const text of [
      "https://tide.test/home/ben",
      "GET /home/about/team",
      "https://tide.test/Users/ben/photos",
      "/Users/annabelle",
      "/Volumes/work/tide-clock-two",
      'class="data-ql-coded"',
      "<!-- a plain comment -->",
    ])
      expect(clean(text)).toBe(text)
  })
})

test("a key is told by its first letters and its place, never repeated", () => {
  const key = `sk_live_${"9aB".repeat(8)}`
  const warning = keyWarning([
    { name: "index.html", text: `<code>${key}</code>` },
    { name: "a.css", text: "h1{}" },
  ])
  expect(warning).toContain("in index.html")
  expect(warning).not.toContain(key)
  expect(
    keyWarning([
      { name: "a.html", text: `<img src="data:image/png;base64,AKIA${"A".repeat(16)}">` },
    ]),
  ).toBeUndefined()
})

test("a plan's text leaves without the request, the answers, the reviews and the notes to agents", () => {
  const text = sharedDocument(
    [
      "---",
      "request: quiet please",
      "approved: true",
      "branch: ql/tide",
      "---",
      "# Tide",
      "",
      "<!-- a note to the planner -->",
      "## Summary",
      "",
      "It shows. ![Dial](assets/dial.png) ![Web](https://tide.test/a.png)",
      "",
      "<!-- ql:artifact artifacts/dial.html -->",
      "**Artifact: Dial.** Shown in QualityLayer, on the author's Mac only.",
      "<!-- /ql:artifact -->",
      "",
      "```artifact",
      "artifacts/gone.html",
      "```",
      "",
      "```md",
      "## Reviews",
      "kept, because it is an example",
      "```",
      "",
      "## Your request",
      "quiet please",
      "## Decided with you",
      "- typed words",
      "## Reviews",
      "<!-- ql:reviews -->",
      "Opus said no",
      "<!-- /ql:reviews -->",
      "## Scope",
      "One dial in /Users/anna/tide.",
    ].join("\n"),
    clean,
    new Map([["artifacts/dial.html", "designs/dial.html"]]),
  )
  expect(text).toBe(
    [
      "# Tide",
      "",
      "## Summary",
      "",
      "It shows. Dial ![Web](https://tide.test/a.png)",
      "",
      "Design: designs/dial.html",
      "",
      "```md",
      "## Reviews",
      "kept, because it is an example",
      "```",
      "",
      "## Scope",
      "One dial in [path]",
      "",
    ].join("\n"),
  )
})

test("only open words of the person travel, without a name, a time or a file", () => {
  const comment = (over: Partial<Comment>): Comment => ({
    ...{ id: "c1", doc: "artifacts/dial.html", quote: "", remark: "Bigger", created: 1 },
    ...over,
  })
  const docs = new Set(["artifacts/dial.html"])
  const kept = comment({
    author: "Anna",
    told: 3,
    spot: { x: 1, y: 2, section: "top", target: { id: "a", file: "src/a.ts" } },
    files: [],
  })
  const gone: Partial<Comment>[] = [
    { resolved: 2 },
    { answer: "Done" },
    { round: { id: "r", decision: "changes" } },
    { source: "team" },
    { kind: "agree" as NonNullable<Comment["kind"]> },
    { for: "pull-request" },
    { anchor: { file: "src/a.ts", side: "new", line: 3 } },
    { doc: "artifacts/other.html" },
  ]
  expect(openComments([kept, ...gone.map(comment)], docs, clean)).toEqual([
    { remark: "Bigger", section: "top", spot: { x: 1, y: 2, section: "top", target: { id: "a" } } },
  ])
})

test("the rows of proof say when they were read; an empty section says nothing", () => {
  const at = Date.UTC(2026, 11, 26, 12)
  const page = (rows: string) => `<main><section data-ql-proof id="p">${rows}</section></main>`
  const dated = datedProof(page('<table><tr data-ql-proof="1"><td>Ticks</td></tr></table>'), at)
  expect(dated).toContain("As recorded on 26 December 2026")
  expect(dated.indexOf("As recorded")).toBeLessThan(dated.indexOf("</section>"))
  expect(datedProof(page(""), at)).toBe(page(""))
})

test("only the kinds of file a page is made of travel", () => {
  for (const path of ["index.html", "look/a.woff2", "a/b.JSON", "Größe.png"])
    expect(sharedPath(path)).toBe(true)
  for (const path of ["deploy.key", "db.sqlite", "run.sh", ".env", "notes", "a.log", "id_rsa.pem"])
    expect(sharedPath(path)).toBe(false)
})
