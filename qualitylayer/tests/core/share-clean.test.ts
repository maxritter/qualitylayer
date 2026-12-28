// What is taken out of a page before it leaves, and what is told instead of taken out.

import { describe, expect, test } from "bun:test"
import type { Comment } from "../../src/core/gate/comment-types.ts"
import { cleaned, cleanerFor } from "../../src/core/share/clean.ts"
import { openComments } from "../../src/core/share/comments.ts"
import { datedProof } from "../../src/core/share/gather-stop.ts"
import { foundKeys, keyWarning } from "../../src/core/share/keys.ts"
import { travelName } from "../../src/core/share/paths.ts"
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
    ['<a href="#"data-ql-code="src/auth.ts">', '<a href="#">'],
    ['<a href="#"data-ql-code="src/auth.ts"id="x">', '<a href="#"id="x">'],
    ['<span data-ql-code="src/db.ts"class="y">', '<span class="y">'],
    ["<p/data-ql-code='src/a.ts'>", "<p/>"],
    ['a{} /* left out "../../secret/tokens.css": no such file */ b{}', "a{}  b{}"],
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
    ["/Users/anna/My Projects/secret.ts", "[path]"],
    ["/Users/ben/My Projects (old)/R&D/plan b.ts.", "[path]"],
    ["/Users/ben/Tide Clock/very secret plan.md", "[path]"],
    [String.raw`C:\Users\ben\My Projects\x.txt`, "[path]"],
    [String.raw`"\/Users\/anna\/repos\/tide"`, '"[path]"'],
    ["/Users/anna/a.ts and src/b.ts", "[path] and src/b.ts"],
    ["url(/Users/anna/a.woff2) format(x)", "url([path]) format(x)"],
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
      `document.querySelector("[data-ql-code]")`,
      "/* left out on purpose */",
      "<!-- a plain comment -->",
    ])
      expect(clean(text)).toBe(text)
  })
})

test("a key is told by its first letters and its place, never repeated", () => {
  const key = `sk_live_${"9aB".repeat(8)}`
  const found = foundKeys([
    { place: "file", name: "index.html", text: `<code>${key}</code>` },
    { place: "page", text: `again ${key}` },
    { place: "file", name: "a.js", text: `"next\\nghp_${"a1B2".repeat(8)}"` },
  ])
  expect(found).toEqual([
    { what: "a Stripe key", where: "in index.html" },
    { what: "a GitHub token", where: "in a.js" },
  ])
  const warning = keyWarning(found)
  expect(warning).toContain("a Stripe key in index.html")
  expect(warning).not.toContain(key)
  expect(
    foundKeys([
      {
        place: "file",
        name: "a.html",
        text: `<img src="data:image/png;base64,AKIA${"A".repeat(16)}">`,
      },
    ]),
  ).toEqual([])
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

test("every word of a comment's place and of a canvas is cleaned, and no file is named", () => {
  const home = "/Users/anna/My Projects/tide.ts"
  const spot = {
    ...{ x: 1, y: 2, section: home, page: home, quote: home },
    target: { id: home, text: home, selector: home, screen: home, file: home },
    targets: [{ testId: home, role: home, file: home }],
    places: [{ x: 1, y: 1, section: home }],
  }
  const comments = [
    { ...{ id: "c", doc: "a.html", quote: "", section: home, remark: home, created: 1 }, spot },
  ]
  const said = JSON.stringify(openComments(comments, new Set(["a.html", "b.html"]), clean))
  expect(said).not.toContain("anna")
  expect(said).not.toContain("tide.ts")
  const frame = { page: home, group: home, section: home, reference: home, note: home }
  const layout = { frames: [frame], links: [{ element: home }], pages: [home] }
  expect(JSON.stringify(cleaned(layout, clean))).not.toContain("anna")
})

test("a picture that stands in a file here leaves its words, however it is written", () => {
  const text = sharedDocument(
    [
      "![Dial][one] ![Two][] ![three] ![a [b] c](evidence/a(1).png) ![Web][web]",
      "",
      "[one]: evidence/secret-one.png",
      "[Two]: <evidence/secret two.png> 'Title'",
      "[three]:",
      "  evidence/secret-three.png",
      "[web]: https://tide.test/web.png",
      '<img src="evidence/secret-four.png"> <img src="https://tide.test/b.png">',
    ].join("\n"),
    clean,
  )
  expect(text).not.toContain("secret")
  expect(text).not.toContain("evidence")
  expect(text).toContain("Dial Two three a [b] c ![Web][web]")
  expect(text).toContain("[web]: https://tide.test/web.png")
  expect(text).toContain('<img src="https://tide.test/b.png">')
})

test("the rows of proof say when they were read; an empty section says nothing", () => {
  const at = Date.UTC(2026, 11, 26, 12)
  const page = (rows: string) => `<main><section data-ql-proof id="p">${rows}</section></main>`
  const dated = datedProof(page('<table><tr data-ql-proof="1"><td>Ticks</td></tr></table>'), at)
  expect(dated).toContain("As recorded on 26 December 2026")
  expect(dated.indexOf("As recorded")).toBeLessThan(dated.indexOf("</section>"))
  expect(datedProof(page(""), at)).toBe(page(""))
})

test("only the kinds of file a page is made of travel, under plain names", () => {
  for (const path of ["index.html", "look/a.woff2", "a/b.json", "schema.js", "launch.js"])
    expect(travelName(path)).toBe(path)
  expect(travelName("bilder/Größe 1.png")).toBe("bilder/Grosse-1.png")
  for (const path of ["deploy.key", "db.sqlite", "run.sh", ".env", "notes", "a.log", "id_rsa.pem"])
    expect(travelName(path)).toBeNull()
})
