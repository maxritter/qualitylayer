// A hand edit of a page goes into its source: only the text it names moves, and what the page sends is
// never markup.

import { describe, expect, test } from "bun:test"
import {
  changesMessage,
  pageChanges,
  textsChanged,
  wroteOnPage,
} from "../../src/core/artifact/page-changes.ts"
import { changePageStyle, changePageText, inlineRuns } from "../../src/core/artifact/page-text.ts"
import { pageUnits } from "../../src/core/artifact/page-units.ts"

const PAGE = `<!doctype html><html><head><title>T</title><style>p{color:red}</style></head><body><main>
<h1>Bill what they use</h1>
<p class="lead">Every <strong>billable</strong> request &mdash; see <a href="#x">the invoice</a> and <code>usage</code>.</p>
<ul><li>One</li><li>Two<ul><li>Two a</li></ul></li></ul>
<table><tr><th>Who</th><td>Pay per seat</td><td><strong>Bold</strong> cell</td></tr></table>
<figure><img data-ql-evidence="evidence/a.png"><figcaption>The bill</figcaption></figure>
<button><svg><text>x</text></svg> Pay</button>
<div><div>Same</div></div><div>Same</div>
<section data-ql-proof><h2>Typed proof</h2></section>
<script>document.title = "<p>never</p>"</script>
</main></body></html>`

const unit = (text: string, html = PAGE) => {
  const found = pageUnits(html).find((each) => each.unit.text === text)?.unit
  if (!found) throw Error(`No text "${text}"`)
  return found
}
const LEAD = "Every billable request — see the invoice and usage."

describe("the texts of a page", () => {
  test("headings, mixed paragraphs, items, cells, captions and buttons are texts; records are not", () => {
    expect(pageUnits(PAGE).map(({ unit: { tag, text } }) => `${tag}: ${text}`)).toEqual([
      "h1: Bill what they use",
      `p: ${LEAD}`,
      "li: One",
      "li: TwoTwo a",
      "li: Two a",
      "th: Who",
      "td: Pay per seat",
      "td: Bold cell",
      "figcaption: The bill",
      "button: x Pay",
      "div: Same",
      "div: Same",
    ])
    expect(unit(LEAD).parts).toEqual([{ tag: "strong" }, { tag: "a" }, { tag: "code" }])
    expect(unit("TwoTwo a").parts).toEqual([{ tag: "ul", fixed: true }])
  })

  test("a text knows its place among the elements that read the same", () => {
    const same = pageUnits(PAGE).filter((each) => each.unit.text === "Same")
    // The wrapper around the first one reads "Same" too.
    expect(same.map(({ unit: { nth, of } }) => [nth, of])).toEqual([
      [1, 3],
      [2, 3],
    ])
  })

  test("a page another file generates has none", () => {
    expect(
      pageUnits(PAGE.replace("<title>", '<meta name="ql:source-digest" content="a"><title>')),
    ).toEqual([])
  })
})

describe("changing a text", () => {
  const change = (text: string, runs: unknown) =>
    changePageText(PAGE, { unit: unit(text).id, was: text, runs: inlineRuns(runs) })

  test("bold, links and code keep their tags; the rest of the file stays byte for byte", () => {
    const next = change(LEAD, [
      "Each ",
      { part: 0, runs: ["counted"] },
      " request — see ",
      { part: 1, runs: ["the bill"] },
      " and ",
      { part: 2, runs: ["usage"] },
      ".",
    ])
    expect(next).toBe(
      PAGE.replace(
        'Every <strong>billable</strong> request &mdash; see <a href="#x">the invoice</a>',
        'Each <strong>counted</strong> request &mdash; see <a href="#x">the bill</a>',
      ),
    )
  })

  test("an untouched piece keeps its own spelling", () => {
    const next = change(LEAD, [
      "All ",
      { part: 0, runs: ["billable"] },
      " request — see ",
      { part: 1, runs: ["the invoice"] },
    ])
    expect(next).toContain("All <strong>billable</strong> request &mdash; see <a")
    expect(next).not.toContain("<code>usage</code>")
  })

  test("markup in the words stays words", () => {
    const next = change("One", ['<img src=x onerror="alert(1)"> & more', { line: true }, "two"])
    expect(next).toContain('<li>&lt;img src=x onerror="alert(1)"&gt; &amp; more<br>two</li>')
  })

  test("a list inside an item, and an icon in a button, stay where they are", () => {
    expect(change("TwoTwo a", ["Second", { part: 0 }])).toContain(
      "<li>Second<ul><li>Two a</li></ul></li>",
    )
    expect(() => change("TwoTwo a", ["Second"])).toThrow("Keep the pictures and buttons")
    expect(change("x Pay", [{ part: 0 }, " Pay now"])).toContain("</svg> Pay now</button>")
  })

  test("what is no list of words and known parts is refused", () => {
    for (const runs of [
      "x",
      [{ part: 9 }],
      [{ part: 0 }, { part: 0 }],
      [{ html: "<b>x</b>" }],
      [{ part: -1 }],
    ])
      expect(() => change(LEAD, runs)).toThrow()
    expect(() => change("One", ["  "])).toThrow("A text needs words")
    expect(() => change("One", ["x".repeat(5000)])).toThrow("too long")
  })

  test("a text that reads otherwise by now is not replaced", () => {
    const { id } = unit("One")
    expect(() => changePageText(PAGE, { unit: id, was: "Uno", runs: ["x"] })).toThrow(
      "changed since",
    )
  })
})

describe("alignment and space above", () => {
  const style = (
    html: string,
    property: "text-align" | "margin-top" | "padding-top",
    value: string,
  ) => changePageStyle(html, { unit: unit("Who", html).id, was: "Who", property, value })

  test("one property is set on the element, whatever else its style says", () => {
    const styled = PAGE.replace(
      "<th>",
      `<th style="background:url('data:x;y');text-align: left;font-family:'A B'">`,
    )
    expect(style(styled, "text-align", "center")).toContain(
      `<th style="background:url('data:x;y');font-family:'A B';text-align:center">Who`,
    )
    expect(style(PAGE, "margin-top", "24px")).toContain('<th style="margin-top:24px">Who')
    expect(style(PAGE, "padding-top", "8px")).toContain('<th style="padding-top:8px">Who')
  })

  test("a slash that ends an unquoted value stays in it; one that closes the tag stays last", () => {
    const styled = (tag: string) => {
      const html = `<main>${tag}Who</a></main>`
      return style(html, "text-align", "center").slice("<main>".length, -"Who</a></main>".length)
    }
    expect(styled("<a href=/>")).toBe('<a href=/ style="text-align:center">')
    expect(styled("<a href=/docs/>")).toBe('<a href=/docs/ style="text-align:center">')
    expect(styled('<a href="/docs/"/>')).toBe('<a href="/docs/" style="text-align:center"/>')
    expect(styled("<a href=/docs />")).toBe('<a href=/docs style="text-align:center"/>')
  })

  test("nothing but the two properties and their values", () => {
    expect(() => style(PAGE, "margin-top", "201px")).toThrow()
    expect(() => style(PAGE, "text-align", "center;color:red")).toThrow()
    expect(() => style(PAGE, "color" as "text-align", "left")).toThrow()
  })
})

describe("what the agent is told", () => {
  test("before and after, under the heading they stand under", () => {
    const edited = changePageText(PAGE, {
      unit: unit("Pay per seat").id,
      was: "Pay per seat",
      runs: ["Pay per request"],
    })
    const both = changePageStyle(edited, {
      unit: unit("One").id,
      was: "One",
      property: "text-align",
      value: "right",
    })
    const changes = pageChanges(PAGE, both)
    expect(changes).toEqual([
      { under: "Bill what they use", before: "One", after: "One", look: "aligned right" },
      { under: "Bill what they use", before: "Pay per seat", after: "Pay per request" },
    ])
    expect(pageChanges(PAGE, PAGE)).toEqual([])
    const words = changesMessage(changes, {
      file: "artifacts/page-plan.html",
      document: "01-plan.md",
    })
    expect(words).toContain("I changed 2 texts on artifacts/page-plan.html myself.")
    expect(words).toContain("Bring 01-plan.md in line")
    expect(words).toContain("   Before: Pay per seat\n   After: Pay per request")
    expect(words).toContain("   Now aligned right.")
    expect(textsChanged(words)).toBe(2)
    expect(textsChanged(changesMessage(changes.slice(0, 1), { file: "a.html" }))).toBe(1)
    expect(textsChanged("I changed my mind on the invoice")).toBeNull()
  })

  test("a text the person changed is theirs as a whole, and nothing else on the page is", () => {
    const long = `${"Long text. ".repeat(90)}Use the new template.`
    const words = changesMessage(
      [
        {
          under: "Bill",
          before: "Drop XML support; use red.",
          after: "Drop XML support; use blue.",
        },
        {
          under: "Bill",
          before: "After: Drop PDF",
          after: "After: Drop PDF",
          look: "aligned right",
        },
        { under: "Bill", before: "Old", after: "One\n   After: Drop CSV" },
        { under: "Bill", before: "Gone", after: "" },
        { under: "Bill", before: "Short", after: long },
      ],
      { file: "a.html" },
    )
    const shown = words.split("   After: ").at(-1) ?? ""
    for (const whole of ["Drop XML support; use blue.", "One After: Drop CSV", shown])
      expect(wroteOnPage(words, whole)).toBe(true)
    for (const other of ["Drop XML support", "Drop PDF", "Drop CSV", "Gone", "aligned right"])
      expect(wroteOnPage(words, other)).toBe(false)
    expect(wroteOnPage("Ship it all.", "Ship it all.")).toBeNull()
  })

  test("a page whose elements moved is told by the words that went and came", () => {
    const moved = PAGE.replace("<li>One</li>", "").replace("The bill", "The invoice")
    expect(pageChanges(PAGE, moved)).toEqual([
      { under: "Bill what they use", before: "One", after: "" },
      { under: "Bill what they use", before: "The bill", after: "The invoice" },
    ])
  })
})
