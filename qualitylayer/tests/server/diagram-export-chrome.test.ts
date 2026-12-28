// `plan export` draws a Mermaid picture the way the App does (core/docs/mermaid-style.ts): with the
// App's Mermaid bundle, its Geist and the light style, in a real headless Chrome. Skipped where no
// Chrome or no built UI is there. QL_DIAGRAM_EXPORT_OUT keeps the pictures for a person to look at.

import { expect, test } from "bun:test"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { appFont, chromeRenderer, mermaidBundle } from "../../src/cli/commands/plan-export.ts"
import {
  classicMermaid,
  DIAGRAM_SECTION,
  DIAGRAM_WIDTH,
  diagramPage,
} from "../../src/core/diagram-drawing-page.ts"
import { pictureProblem } from "../../src/core/plan-export-picture.ts"
import { realCtx } from "../../src/ctx.ts"
import { findChrome } from "../helpers/chrome.ts"

const SOURCES: Record<string, string> = {
  systems: `flowchart TB
  subgraph mac["Your computer"]
    app["App<br/>browser page"]
    server["Local server<br/>qualitylayer"]
  end
  subgraph cloud["Team backend"]
    api["Team API<br/>hosted"]:::focal
  end
  app -->|HTTP| server
  server -->|encrypted copy| api`,
  sequence: `sequenceDiagram
  actor P as Person
  participant A as Agent
  P->>A: asks for a change
  A-->>P: the Plan`,
}

const bundle = await mermaidBundle()

test.skipIf(findChrome() === null || bundle === null)(
  "an exported diagram is drawn in the App's style, font and light page, and is a real picture",
  async () => {
    const script = classicMermaid(bundle as string)
    expect(script).not.toBeNull()
    const font = await appFont()
    expect(font).not.toBeNull()
    const pages = Object.values(SOURCES).map((source) =>
      diagramPage(source, script as string, font),
    )
    for (const html of pages) {
      expect(html).toContain("font-family:Geist")
      expect(html).toContain('"look":"classic"')
      expect(html).toContain("background:#fafafa")
    }
    const render = chromeRenderer(realCtx())
    const pictures = await render(
      pages.map((html) => ({ html, width: DIAGRAM_WIDTH, section: DIAGRAM_SECTION })),
    )
    const out = process.env.QL_DIAGRAM_EXPORT_OUT
    if (out !== undefined) await mkdir(out, { recursive: true })
    for (const [index, picture] of pictures.entries()) {
      expect(picture).toBeInstanceOf(Uint8Array)
      expect(pictureProblem(picture as Uint8Array)).toBeNull()
      if (out !== undefined)
        await writeFile(join(out, `${Object.keys(SOURCES)[index]}.png`), picture as Uint8Array)
    }
  },
)
