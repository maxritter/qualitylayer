import { expect, test } from "bun:test"
import { textFile } from "../../src/core/share/bundle.ts"
import { sortedComments } from "../../src/core/share/stale-comments.ts"
import type { SharedComment } from "../../src/core/share/types.ts"

const shown = (html: string, comments: SharedComment[], plan = "") => ({
  readable: [{ title: "Tide", html, width: 1280, file: "index.html" }],
  files: [textFile("index.html", html), textFile("late.html", "<p>On a hidden page</p>")],
  documents: plan ? [textFile("plan.md", plan)] : [],
  comments,
})
const at = { x: 1, y: 1 }
const goes = (html: string, comment: Omit<SharedComment, "remark">, plan = "") =>
  sortedComments(shown(html, [{ remark: "Why?", ...comment }], plan)).go.length === 1

const PAGE =
  '<h1 id="top">High   water</h1><p>At <b>six</b> o’clock, and an email at 80&nbsp;%.</p><style>.gone{}</style>'

test("a comment goes along while its words are on the page, however they are set", () => {
  expect(goes(PAGE, { quote: "At six o’clock" })).toBe(true)
  expect(goes(PAGE, { quote: "an email at 80 %" })).toBe(true)
  expect(goes(PAGE, { quote: "At seven" })).toBe(false)
  expect(goes(PAGE, { quote: ".gone" })).toBe(false)
})

test("words that are gone stay here also when their element is still there", () => {
  const target = { id: "top", tag: "h1", text: "High water" }
  expect(goes(PAGE, { quote: "Low water", spot: { ...at, target } })).toBe(false)
  expect(goes(PAGE, { quote: "High water", spot: { ...at, target } })).toBe(true)
  expect(goes(PAGE, { spot: { ...at, target: { ...target, text: "Low water" } } })).toBe(false)
  expect(goes(PAGE, { spot: { ...at, target: { tag: "p", text: "Taken out" } } })).toBe(false)
})

test("a comment on a spot, an area or the whole page has no words to lose", () => {
  expect(goes(PAGE, {})).toBe(true)
  expect(goes(PAGE, { spot: at })).toBe(true)
  expect(goes(PAGE, { quote: "Hero", section: "Hero", spot: { ...at, section: "Hero" } })).toBe(
    true,
  )
  const field = { tag: "input", text: "Name · Anna" }
  expect(goes(PAGE, { quote: "Name · Anna", spot: { ...at, target: field } })).toBe(true)
  expect(goes(PAGE, { spot: { ...at, target: { tag: "svg", selector: "svg.dial" } } })).toBe(true)
})

test("a plan's text counts with its page, and a page of a folder is asked by its name", () => {
  const plan = "The **dial** shows [the tide](https://example.com/x)."
  expect(goes(PAGE, { quote: "The dial shows the tide" }, plan)).toBe(true)
  expect(goes(PAGE, { quote: "On a hidden page", page: "late.html" })).toBe(true)
  expect(goes(PAGE, { quote: "At six", page: "late.html" })).toBe(false)
})

test("a page its scripts draw is searched in what they draw it from", () => {
  const drawn = '<div id="root"></div><script>h("p",{},"Bill the ",h("b",{},"extra"))</script>'
  expect(goes(drawn, { quote: "Bill the extra" })).toBe(true)
  expect(goes(drawn, { quote: "Bill nobody" })).toBe(false)
  expect(goes(drawn, { quote: "extra bill" })).toBe(false)
  const coded = '<script>h("p","Gr\\xf6\\u00dfe")</script>'
  expect(goes(coded, { quote: "Größe" })).toBe(true)
})

const SECRET = "Get an email at 80 % for ACME"
const sent = (html: string, comment: Omit<SharedComment, "remark">) =>
  sortedComments(shown(html, [{ remark: "Why?", ...comment }]))

test("no part of a comment names what the page no longer shows", () => {
  const target = { tag: "p", id: "acme-offer", selector: "#acme-offer", text: SECRET }
  const selected = sent(PAGE, {
    quote: "At six",
    section: "Offer to ACME",
    spot: { ...at, kind: "text", section: "Offer to ACME", target, targets: [target] },
  })
  expect(selected.go).toHaveLength(1)
  expect(JSON.stringify(selected.go)).not.toMatch(/acme/i)
  expect(selected.go[0]).toMatchObject({ quote: "At six", spot: { target: { tag: "p" } } })
  // What a person typed into a field is in no page's source.
  const typed = { tag: "input", text: "Name · Anna Tide" }
  const field = sent(PAGE, { quote: "Name · Anna Tide", spot: { ...at, target: typed } })
  expect(field.go).toHaveLength(1)
  expect(JSON.stringify(field.go)).not.toContain("Anna")
})

test("a passage is compared to its last letter", () => {
  const long = `At six, ${"and again ".repeat(12)}`
  const page = `<p>${long}</p>`
  expect(goes(page, { quote: long })).toBe(true)
  expect(goes(page, { quote: `${long} for ACME` })).toBe(false)
})

test("a page of any size and depth is read in one pass", () => {
  for (const seed of ["<div>", "<b>", "<ql-comments>", "<p title='x'>"]) {
    const deep = `${seed.repeat(400_000)}six`
    expect(sent(deep, { quote: "six" }).go).toHaveLength(1)
  }
})

test("those that stay are counted", () => {
  const all = [{ remark: "a", quote: "six" }, { remark: "b", quote: "nine" }, { remark: "c" }]
  expect(sortedComments(shown(PAGE, all))).toMatchObject({
    stale: 1,
    go: [{ remark: "a" }, { remark: "c" }],
  })
})
