// What a page's own boxes cut off, measured in a real browser: each fault by its words, and none of the
// cases where a page hides or shortens something on purpose.

import { expect, test } from "bun:test"
import { cutFindings } from "../../src/cli/commands/artifact-cuts.ts"
import type { PageCut } from "../../src/core/artifact/page-cut.ts"
import { findChrome, renderArtifacts } from "../../src/server/render.ts"

const chrome = findChrome((name) => process.env[name])

async function cutsOf(body: string, width = 1280): Promise<PageCut[]> {
  if (chrome === null) throw new Error("no Chrome")
  let cuts: PageCut[] = []
  const html = `<!doctype html><html lang="en"><head><title>t</title><style>body{margin:20px;font:16px/1.5 sans-serif}.box{width:120px;white-space:nowrap;overflow:hidden}</style></head><body>${body}</body></html>`
  const [picture] = await renderArtifacts(chrome, [
    {
      html,
      spec: {
        width,
        theme: "light",
        probeCuts: true,
        onDiagnostics: (found) => {
          cuts = found.cuts ?? []
        },
      },
    },
  ])
  expect(picture).toBeInstanceOf(Uint8Array)
  return cuts
}

const drawing = (width: number, words: string) =>
  `<svg aria-roledescription="flowchart-v2" width="${width}" height="40"><text x="5" y="20">${words}</text></svg>`

test.skipIf(chrome === null).each([
  ["a line in a narrow box", '<div class="box">A line <b>that goes</b> on and on</div>', "right"],
  [
    "lines in a low box",
    '<div style="width:120px;height:40px;overflow:hidden">Three lines of words in a box for one and a half</div>',
    "bottom",
  ],
  [
    "a table wider than its card",
    '<div style="width:120px;overflow:clip"><table><tr><td style="white-space:nowrap">A cell that runs out of it</td></tr></table></div>',
    "right",
  ],
  [
    "a chart's label",
    '<svg width="100" height="40"><text x="60" y="20">September</text></svg>',
    "right",
  ],
  [
    "a select's choice",
    '<select style="width:60px"><option>Not decided yet</option></select>',
    "right",
  ],
  [
    "words past a page that hides its overflow",
    '<style>body{overflow-x:hidden}</style><p style="white-space:nowrap;margin-left:1240px">Beyond the window</p>',
    "right",
  ],
] as const)("%s is cut", async (_name, body, side) => {
  const cuts = await cutsOf(body)
  expect(cuts).toHaveLength(1)
  expect(cuts[0]).toMatchObject({ kind: "words", side })
  expect(cuts[0]?.by).toBeGreaterThan(3)
})

test.skipIf(chrome === null)(
  "a drawn diagram is cut by its own frame, though that scrolls, and not by one its author lets scroll",
  async () => {
    const frame = (width: number) => `data-ql-diagram="x" style="width:${width}px;overflow-x:auto"`
    const cuts = await cutsOf(
      `<div id="narrow" ${frame(200)}>${drawing(400, "Gateway")}</div>
       <div style="width:200px;overflow-x:auto"><div ${frame(400)}>${drawing(400, "Ledger")}</div></div>
       <div ${frame(500)}>${drawing(400, "Invoice")}</div>`,
    )
    expect(cuts).toEqual([
      { kind: "diagram", text: "Gateway", side: "right", by: 200, box: "div#narrow" },
    ])
  },
)

test.skipIf(chrome === null)("what a page hides or shortens on purpose is no fault", async () => {
  const cuts = await cutsOf(`
    <div class="box" style="text-overflow:ellipsis">Shortened with an ellipsis here</div>
    <div class="box" style="overflow:auto">Scrolls sideways to its very end</div>
    <div class="box"><div style="overflow-x:auto"><pre>Code that scrolls inside a hidden card</pre></div></div>
    <div class="box" style="-webkit-mask-image:linear-gradient(90deg,#000,transparent)">Fades out at the end of it</div>
    <div style="width:120px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">Clamped after two lines of words by the card's design</div>
    <span style="position:absolute;width:1px;height:1px;overflow:hidden">For a screen reader</span>
    <div class="box"><span aria-hidden="true">Decorative words in the background</span></div>
    <div style="height:0;overflow:hidden">Closed for now</div>
    <div style="font-size:40px;line-height:1;height:40px;overflow:hidden">Tight gjpq</div>
    <div class="box"><span style="position:absolute">Stands outside of the unpositioned box</span></div>
    <br><div style="width:200px;overflow:hidden;display:flex"><p style="flex:0 0 200px">Slide one</p><p style="flex:0 0 200px">Slide two</p></div>
    <select><option>a</option><option>A longer choice</option></select>`)
  expect(cuts).toEqual([])
})

test.skipIf(chrome === null)(
  "every side of a switch is looked at in its place, and the page is put back",
  async () => {
    const cuts = await cutsOf(`
      <div style="height:60px;overflow:hidden">
        <p data-ql-view="Before">Fits</p>
        <div data-ql-view="After" hidden><p class="box">Only the second side is cut</p></div>
        <div data-ql-view="Empty" hidden></div>
        <div data-ql-view="Picture" hidden><img alt="The invoice" src="data:image/png;base64,AAAA">.</div>
      </div>
      <script>addEventListener("load", () => setTimeout(() => {
        new MutationObserver(() => {
          const shown = [...document.querySelectorAll("[data-ql-view]")].filter((view) => view.checkVisibility());
          if (shown.length > 1) console.error("two sides at once");
        }).observe(document.body, { attributes: true, subtree: true });
      }))</script>`)
    expect(cuts.map(({ kind, text, view }) => [kind, text, view])).toEqual([
      ["words", "Only the second side is cut", "After"],
      ["empty", "Empty", "Empty"],
      ["picture", "The invoice", "Picture"],
    ])
  },
)

test("a finding names the width, the words, the side and by how much, and a repeated one once", () => {
  const cut: PageCut = {
    ...{ kind: "words", text: "Not set", view: "After" },
    ...{ side: "right", by: 3, box: "select.payer" },
  }
  const [one, ...rest] = cutFindings([{ width: 390, cuts: [cut, cut] }, { width: 1280 }])
  expect(rest).toEqual([])
  expect(one?.rule).toBe("cut-text")
  expect(one?.message).toContain(
    '390px: "Not set", on the side "After" runs 3px past the right of select.payer',
  )
  expect(one?.message).toContain("(2 times)")
  const many = Array.from({ length: 15 }, (_, at) => ({ ...cut, text: `Row ${at}` }))
  expect(cutFindings([{ width: 390, cuts: many }]).at(-1)?.message).toContain("3 more")
})
