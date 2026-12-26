// A drawn page as text: what the pull request, the commit message, Jira and the Markdown export say.

import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { APP_EXPORT_THEME_CONTROL } from "../../src/core/export/theme-toggle.ts"
import { drawings, pageLead, pageMarkdown, pageStory } from "../../src/core/stop/markdown.ts"

const page = (body: string) =>
  `<!doctype html><html lang="en"><head><title>Tab title</title><style>p{color:red}</style></head><body>${body}</body></html>`
const text = (body: string, options = {}) => pageMarkdown(page(body), options)

describe("a drawn page as Markdown", () => {
  test("headings, paragraphs, lists, code and web links; no scripts, styles or drawings", () => {
    expect(
      text(`<main><h1>Retry <b>once</b></h1><p>The job waits <em>two</em> seconds.<br>Then it runs <code>retry()</code>.</p>
        <svg><text>drawn</text></svg><script>const hidden = "no"</script>
        <h2>Why</h2><ul><li>One</li><li>Two<ul><li>Inner</li></ul></li></ul>
        <ol start="3"><li>Three</li></ol>
        <p>See <a href="https://example.com/a">the ticket</a> and <a href="#part">the part above</a>.</p>
        <pre><b>$ run</b>
ok  \`1\`</pre></main>`),
    ).toBe(`# Retry once

The job waits _two_ seconds. Then it runs \`retry()\`.

## Why

- One
- Two
  - Inner

3. Three

See [the ticket](https://example.com/a) and the part above.

\`\`\`
$ run
ok  \`1\`
\`\`\`
`)
  })

  test("the light and dark switch of an exported file is none of the page's words", () => {
    expect(text(`${APP_EXPORT_THEME_CONTROL}<main><h1>Invoice 431</h1><p>Open</p></main>`)).toBe(
      "# Invoice 431\n\nOpen\n",
    )
  })

  test("a table keeps its columns, a spanned cell is said in each row, a bar in a cell stays text", () => {
    expect(
      text(`<table><thead><tr><th>Who</th><th>Today</th></tr></thead><tbody>
        <tr><td rowspan="2">Sales</td><td>a | b</td></tr><tr><td>c</td></tr></tbody></table>`),
    ).toBe("| Who | Today |\n| --- | --- |\n| Sales | a \\| b |\n| Sales | c |\n")
  })

  test("rows without a heading row, as the proof rows are, become a list", () => {
    expect(
      text(
        `<table><tr data-ql-proof="1"><td>Billed once<small>Proven by a test</small></td><td>✓ Proven</td></tr></table>`,
      ),
    ).toBe("- Billed once: Proven by a test · ✓ Proven\n")
  })

  test("every alternative of a switch comes with its caption, also the hidden ones", () => {
    expect(
      text(`<section><h2>Screen</h2><button>Before</button><button>Built</button>
        <div data-ql-view="Before" hidden><p>14 seats</p></div>
        <div data-ql-view="Built"><p>138 requests</p></div>
        <div data-ql-view="Drawn" hidden><img alt="x" src="x.png"></div>
        <p hidden>Not on the page</p></section>`),
    ).toBe("## Screen\n\n**Before**\n\n14 seats\n\n**Built**\n\n138 requests\n")
  })

  test("a view a script hid from readers comes too; what is hidden inside it stays out", () => {
    expect(
      text(`<section data-ql-view="Before"><p>Old</p></section>
        <section data-ql-view="After" aria-hidden="true" hidden><p>New</p><p aria-hidden="true">Decoration</p><svg></svg></section>`),
    ).toBe("**Before**\n\nOld\n\n**After**\n\nNew\n")
    const drawn = page(
      '<section id="a" data-screen-label="A"><div data-ql-view="After" aria-hidden="true"><svg></svg></div></section>',
    )
    expect(drawings(drawn).sections).toEqual([{ id: "a", label: "A" }])
  })

  test("a step or a term with its sentence reads as one line", () => {
    expect(
      text(`<ol><li><h3>Count</h3><p>Runs beside today's billing.</p></li></ol>
        <dl><dt>You decided</dt><dd>Keep serving.</dd></dl>
        <ul><li>Credits<small>Its own ticket.</small></li></ul>`),
    ).toBe(
      "1. **Count:** Runs beside today's billing.\n\n- **You decided:** Keep serving.\n\n- Credits: Its own ticket.\n",
    )
  })

  test("the page's words never turn into markup or HTML", () => {
    expect(text("<p>- not a list &lt;script&gt; *stars*</p><p>1. not a list</p>")).toBe(
      "\\- not a list \\<script> \\*stars\\*\n\n1\\. not a list\n",
    )
  })

  test("the title can stay out, and a drawn section can carry its picture", () => {
    const body = `<h1>Title</h1><section id="a" data-screen-label="Screen 1"><h2>Screen</h2><img alt="" src="x.png"></section>
      <section id="b" data-screen-label="Words"><h2>Words</h2><p>Only.</p></section>`
    expect(drawings(page(body))).toEqual({
      sections: [{ id: "a", label: "Screen 1" }],
      loose: false,
    })
    expect(drawings(page('<svg><path d=""/></svg>'))).toEqual({ sections: [], loose: true })
    expect(
      text(body, { title: false, picture: ({ id }: { id: string }) => `assets/${id}.png` }),
    ).toContain("## Screen\n\n![Screen 1](assets/a.png)\n\n## Words")
    expect(text(body, { title: false })).not.toContain("# Title")
  })

  test("one part can come alone, and a page with states says the first", () => {
    const body = `<section id="a" data-screen-label="First"><h2>A</h2><p>One.</p></section><section id="b" data-screen-label="Second"><h2>B</h2><p>Two.</p></section>`
    expect(text(body, { part: "b" })).toBe("## B\n\nTwo.\n")
    expect(text(body, { part: "First" })).toBe("## A\n\nOne.\n")
    const states = '<p data-ql-state="Empty">Nothing yet.</p><p data-ql-state="Full">Ten rows.</p>'
    expect(text(states)).toBe("Nothing yet.\n")
    expect(text(states, { state: "Full" })).toBe("Ten rows.\n")
  })

  test("the story leaves out a heading with only pictures under it, and never a line of code", () => {
    const page = `<!doctype html><html><body><h1>Export</h1><p>One click exports.</p>
      <section><h2>Before and after</h2><img src="data:," alt=""></section>
      <section><h2>How it works</h2><h3>The server</h3><pre># first\n\n# second\n\nrun</pre></section>
      <section><h2>Screens</h2><img src="data:," alt=""></section></body></html>`
    const story = pageStory(page)
    expect(story).not.toContain("Before and after")
    expect(story).not.toContain("Screens")
    expect(story).toContain("## How it works\n\n### The server")
    expect(story).toContain("# first\n\n# second\n\nrun")
  })

  test("the lead is the opening paragraph in plain words, not a short line above the title", () => {
    expect(
      pageLead(
        page(
          "<p>23 December</p><h1>Title</h1><p>Every <b>billable</b> request is counted once, <code>retry</code> or not.</p><p>More of it, which is long enough as well.</p>",
        ),
      ),
    ).toBe("Every billable request is counted once, retry or not.")
    expect(pageLead(page("<p>Short.</p>"))).toBe("Short.")
    expect(pageLead(page("<h1>T</h1><div>In a <b>box</b>.</div>"))).toBe("In a box.")
    expect(pageLead(page("<svg></svg>"))).toBe("")
  })

  test("the lead is never one side of a comparison, wherever the switch stands", () => {
    const before = "Customers cannot download their receipts in this version."
    const built = "Customers can download their receipts in this version."
    const views = (tag: string) =>
      `<${tag} data-ql-view="Before" hidden>${before}</${tag}><${tag} data-ql-view="Built">${built}</${tag}>`
    for (const compared of [views("div"), views("p"), `<p>${views("span")}</p>`]) {
      expect(pageLead(page(`<h1>Receipts</h1>${compared}`))).toBe("")
      expect(pageLead(page(`${compared}<p>Receipts come as a file.</p>`))).toBe(
        "Receipts come as a file.",
      )
      expect(text(compared)).toContain(before)
    }
  })

  test("a hidden draft stays out of code, terms and tables; a hidden side of a switch does not", () => {
    expect(
      text(`<pre>$ run<span hidden> Agent note: try again</span><button>Copy</button><i>=</i>1</pre>
        <p>Use <code>run<span aria-hidden="true"> draft</span></code>.</p>`),
    ).toBe("```\n$ run=1\n```\n\nUse `run`.\n")
    expect(
      text(`<dl><div hidden><dt>Draft</dt><dd>Internal feedback</dd></div><div><dt>Name</dt><dd>Kept</dd></div>
        <div data-ql-view="Before" hidden><dt>Price</dt><dd>One</dd></div></dl>`),
    ).toBe("- **Name:** Kept\n- **Price:** One\n")
    expect(
      text(`<table><thead><tr><th>State</th><th>Who</th></tr></thead>
        <tbody hidden><tr><td>Draft only</td><td>me</td></tr></tbody>
        <tbody><tr><td>Published</td><td>all<span hidden> but one</span></td></tr><tr><td hidden>Secret</td><td>x</td></tr></tbody>
        <tbody data-ql-view="Before" hidden><tr><td>Old</td><td>y</td></tr></tbody></table>`),
    ).toBe("| State | Who |\n| --- | --- |\n| Published | all |\n|  | x |\n| Old | y |\n")
  })

  test("every heading of an artifact is kept", async () => {
    const html = await Bun.file(
      join(import.meta.dir, "../../src/workflow/artifacts/artifact.html.tmpl"),
    ).text()
    const markdown = pageMarkdown(html)
    for (const [, heading] of html.matchAll(/<h2>([^<]+)<\/h2>/g))
      expect(markdown).toContain(`## ${heading}`)
  })
})
