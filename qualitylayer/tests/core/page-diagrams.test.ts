// A diagram an agent writes on a page as Mermaid text: found, drawn in its place in both themes, and still
// text where a person or a tool reads the page's words.

import { expect, test } from "bun:test"
import { mayHoldDiagram } from "../../src/core/artifact/diagram-look.ts"
import { diagramsNamed, fillDiagrams } from "../../src/core/artifact/diagrams.ts"
import { markParts } from "../../src/core/docs/page-diagram-parts.ts"
import { asPartOfPage, pageDiagramSource } from "../../src/core/docs/page-diagram-style.ts"
import { pageMarkdown } from "../../src/core/stop/markdown.ts"

const SOURCE = 'flowchart TD\n  A["Card<br/>dropped"] --> B{"Fits?"}'
const page = (pre: string) =>
  `<!doctype html><html><body><main><h2>How it runs</h2>${pre}</main></body></html>`
const PRE = `<pre class="mermaid" id="runs">
    flowchart TD
      A["Card<br/>dropped"] --&gt; B{"Fits?"}
</pre>`
const drawn = new Map([[SOURCE, '<svg viewBox="0 0 400 200"><text>Drawn</text></svg>']])

test("a diagram's text is read as it was written, line breaks in a label with it", () => {
  expect(diagramsNamed(page(PRE + PRE))).toEqual([SOURCE])
  expect(diagramsNamed(page('<pre class="mermaid"> </pre>'))).toEqual([])
  expect(mayHoldDiagram(page("<pre>flowchart TD</pre>"))).toBe(false)
})

test("the drawing takes its place in the page's colours, and is not drawn again", () => {
  const html = fillDiagrams(page(PRE), drawn)
  expect(html).toContain('<div id="runs" data-ql-diagram="flowchart TD')
  expect(html).toContain('style="--ql-d-width:400px"><svg')
  expect(html).toContain("--ql-d-accent:var(--page-accent,")
  expect(diagramsNamed(html)).toEqual([])
})

test("one that could not be drawn keeps its text", () => {
  expect(fillDiagrams(page(PRE), new Map())).toBe(page(PRE))
})

test("as Markdown it is a Mermaid block, drawn or not", () => {
  const words = `## How it runs\n\n\`\`\`mermaid\n${SOURCE}\n\`\`\`\n`
  expect(pageMarkdown(fillDiagrams(page(PRE), drawn))).toBe(words)
  expect(pageMarkdown(page(`<pre class="mermaid">${SOURCE}</pre>`))).toBe(words)
})

test("every colour of the drawing becomes the page's own", () => {
  const svg =
    '<svg><style>rect{fill:#fefefe}i{fill:rgb(23, 23, 23)}</style><path fill="#2076c5"/></svg>'
  const own = asPartOfPage(svg, "flowchart TD")
  expect(own).toContain("rect{fill:var(--ql-d-ground)}")
  expect(own).toContain("i{fill:var(--ql-d-text)}")
  expect(own).toContain('<path fill="var(--ql-d-accent)"/>')
})

test("a question gets six corners, and nothing else of a flowchart changes", () => {
  const source =
    'flowchart TD\n  a["{x}"] --> b{"Fits?"}\n  b -->|yes| c{{"Done"}}\n  b --> d{Again?}'
  expect(pageDiagramSource(source)).toBe(
    'flowchart TD\n  a["{x}"] --> b{{"Fits?"}}\n  b -->|yes| c{{"Done"}}\n  b --> d{{"Again?"}}',
  )
  const data = "erDiagram\n  TRIP {\n    number limit\n  }"
  expect(pageDiagramSource(data)).toBe(data)
})

test("each part carries its name, what its shape says, and the author's line about it", () => {
  const source =
    'flowchart TD\n  a["Say {hi}"] --> db[("Cards")]\n  subgraph app\n    a\n  end\n  %% db: Keeps "every" card.\n  %% nobody: Not a part.'
  const svg =
    '<svg id="d1"><g class="cluster" id="d1-app"></g><g class="node default" id="d1-flowchart-a-0"><g class="node default" id="d1-flowchart-db-1"></svg>'
  expect(markParts(svg, source)).toBe(
    '<svg id="d1"><g class="cluster" id="d1-app" data-ql-part="app" data-ql-tone="1"></g><g class="node default" id="d1-flowchart-a-0" data-ql-part="a"><g class="node default" id="d1-flowchart-db-1" data-ql-part="db" data-ql-kind="store" data-ql-note="Keeps &quot;every&quot; card."></svg>',
  )
})

test("a message of a sequence has its number and its sender's colour", () => {
  const svg =
    '<svg id="d2"><g id="root-1" data-et="participant" data-id="B"><line data-et="message" data-from="B" data-to="A" class="messageLine0"/></svg>'
  expect(markParts(svg, "sequenceDiagram\n  B->>A: go\n  %% 1: Why it goes.")).toContain(
    'class="messageLine0" data-ql-step="1" data-ql-tone="2" data-ql-note="Why it goes."/>',
  )
})
