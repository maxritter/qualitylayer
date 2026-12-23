// The Plan and Verify overwork (docs/artifacts/plan-verify-overwork.html): the header's facts strip
// replaces the Summary's bold label lines, and a Mermaid front-matter title names its tab instead of
// being drawn a second time under it.

import { describe, expect, test } from "bun:test"
import { artifactMeta, titleOfName } from "../../src/core/artifact/format.ts"
import { diagramsOf, splitMermaidTitle } from "../../src/ui/steps/plan/plan-diagrams.ts"
import { diagramsOf as verifyDiagramsOf } from "../../src/ui/steps/verify/record.ts"

describe("a Mermaid title never repeats under its tab", () => {
  const titled = "---\ntitle: Remote dispatch\n---\nsequenceDiagram\n  A->>B: go"

  test("the front matter's title is taken out of the source", () => {
    expect(splitMermaidTitle(titled)).toEqual({
      title: "Remote dispatch",
      code: "sequenceDiagram\n  A->>B: go",
    })
    const config = "---\ntitle: 'Flow'\nconfig:\n  theme: base\n---\nflowchart LR\n  A --> B"
    expect(splitMermaidTitle(config)).toEqual({
      title: "Flow",
      code: "---\nconfig:\n  theme: base\n---\nflowchart LR\n  A --> B",
    })
    expect(splitMermaidTitle("flowchart LR\n  A --> B").title).toBe("")
  })

  test("the Plan's and Verify's tabs take the title and draw the rest", () => {
    const section = `## Diagrams\n\n\`\`\`mermaid\n${titled}\n\`\`\`\n`
    const [plan] = diagramsOf(section)
    expect(plan).toMatchObject({ title: "Remote dispatch", kind: "sequence" })
    expect(plan?.code.startsWith("sequenceDiagram")).toBe(true)
    const [verify] = verifyDiagramsOf(section)
    expect(verify).toMatchObject({ title: "Remote dispatch", kind: "sequence" })
    expect(verify?.code).not.toContain("title:")
  })

  test("a ### heading still names the tab", () => {
    const section = `## Diagrams\n\n### Dispatch\n\n\`\`\`mermaid\n${titled}\n\`\`\`\n`
    expect(diagramsOf(section)[0]?.title).toBe("Dispatch")
  })
})

describe("artifact titles prefer <title> and preserve common acronyms on fallback", () => {
  test("reads HTML <title> first and preserves acronyms like DLQ and UI on slug fallback", () => {
    expect(
      artifactMeta("<head><title>Webhook Dead-Letter Queue</title></head>", "dlq-replay-ui.html")
        .title,
    ).toBe("Webhook Dead-Letter Queue")
    expect(titleOfName("dlq-replay-ui.html")).toBe("DLQ replay UI")
    expect(titleOfName("api-sla-pdf-export.html")).toBe("API SLA PDF export")
    expect(titleOfName("settings-page.html")).toBe("Settings page")
  })
})
