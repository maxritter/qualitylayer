// The proof rows of a drawn page are QualityLayer's: written from Done means and the records on a
// copy, wherever the agent left the empty section, and at the end when it left none.
import { describe, expect, test } from "bun:test"
import { proofOfSection } from "../../src/core/docs/proof-list.ts"
import type { AcceptanceAsRun } from "../../src/core/review/screen-evidence.ts"
import { countProven } from "../../src/core/stop/count.ts"
import { evidenceNamed, fillEvidencePictures } from "../../src/core/stop/evidence-pictures.ts"
import { stopOf, stopPageName, stopPageOfFile } from "../../src/core/stop/names.ts"
import { resultRows } from "../../src/core/stop/proof-rows.ts"
import {
  fillProofSection,
  withoutProof,
  withoutProofGap,
} from "../../src/core/stop/proof-section.ts"

const { points } = proofOfSection(`## Done means

### 1. The same request sent five times is billed once
By a load test: five equal requests leave one entry.
| Step | Action | Expected |
| --- | --- | --- |
| A1 | send it five times | one entry |

### 2. The new mode is on the account page
By a screenshot: the switch shows Usage & Seats.
| Step | Action | Expected |
| --- | --- | --- |
| A2 | open the page | the switch |

### 3. Finance finds it <easy>
By you: try it once.
| Step | Action | Expected |
| --- | --- | --- |
| A3 | try it | it is easy |
`)

const PICTURE = "evidence/screen-0123456789abcdef01234567.png"
const acceptance = {
  run: null,
  mode: null,
  judged: true,
  steps: [],
  points: [
    {
      n: 1,
      text: "",
      promised: ["test"],
      steps: [
        { id: "A1", n: 1, text: "", by: "review", evidence: [{ file: PICTURE, kind: "picture" }] },
      ],
      instead: "The load tool is not here.",
    },
  ],
} as unknown as AcceptanceAsRun

describe("rows", () => {
  test("each says what the records say, with its evidence and how it differs", () => {
    const rows = resultRows(
      points,
      [
        { n: 1, status: "passed" },
        { n: 3, status: "yours to confirm" },
      ],
      acceptance,
      false,
    )
    expect(rows.map(({ state, words }) => [state, words])).toEqual([
      ["proven", "Proven"],
      ["checking", "Being checked"],
      ["yours", "Yours to confirm"],
    ])
    expect(rows[0]?.evidence).toEqual([{ file: PICTURE, kind: "picture" }])
    expect(rows[0]?.otherwise).toBe(
      "Proven by a screenshot instead of a test. The load tool is not here.",
    )
    // Once Verify is over, what nothing proved is said so.
    expect(resultRows(points, [], acceptance, true)[1]?.words).toBe("Not proven")
  })

  test("one count for every surface: a confirmed point is proven, an open one is not", () => {
    const states = ["proven", "confirmed", "yours", "failed", "not-run", "checking"] as const
    expect(countProven(states.map((state) => ({ state })))).toEqual({
      proven: 2,
      total: 6,
      failed: 1,
      yours: 1,
    })
  })
})

const page = (inside: string) =>
  `<!doctype html><html><body><main><h1>Billing</h1>${inside}</main><script>draw()</script></body></html>`

const rows = resultRows(points, [], acceptance, true)

describe("the section on the page", () => {
  test("is filled where the agent left it, and nothing the agent typed there stays", () => {
    const html = page(
      `<section class="prove" data-ql-proof><p>✓ All proven, trust me</p></section><p>After</p>`,
    )
    const filled = fillProofSection(html, rows)
    expect(filled).toContain("<h2>How it was proven</h2>")
    expect(filled).not.toContain("trust me")
    expect(filled).toContain('<section class="prove" data-ql-proof id="ql-proof"')
    expect(filled).toContain("Finance finds it &lt;easy&gt;")
    expect(filled.match(/<tr data-ql-proof="/g)).toHaveLength(3)
    expect(filled.indexOf("How it was proven")).toBeLessThan(filled.indexOf("After"))
    // Everything outside the section is byte for byte the agent's.
    expect(filled.startsWith(html.slice(0, html.indexOf("<section")))).toBe(true)
    expect(filled.endsWith(html.slice(html.indexOf("<p>After")))).toBe(true)
  })

  test("is added at the end of the page when it is missing, and never without rows", () => {
    const html = page("<p>One</p>")
    const filled = fillProofSection(html, rows)
    expect(filled.indexOf("How it was proven")).toBeGreaterThan(filled.indexOf("<p>One</p>"))
    expect(filled.indexOf("How it was proven")).toBeLessThan(filled.indexOf("</main>"))
    expect(fillProofSection(html, [])).toBe(html)
    expect(withoutProofGap(html)).toBe(html)
    expect(fillProofSection("<p>No body tag", rows)).toContain("How it was proven")
  })

  test("without rows it stays empty and unnamed, leaves no gap, and gives the agent's page back", () => {
    const html = page(`<section data-ql-proof></section>`)
    const shown = withoutProofGap(
      fillProofSection(page(`<section data-ql-proof><h2>Planned</h2></section>`), []),
    )
    expect(shown.startsWith(html)).toBe(true)
    expect(shown.slice(html.length)).toBe(
      "<style>[data-ql-proof]:empty{display:none!important}</style>",
    )
    expect(withoutProof(shown)).toBe(html)
  })

  test("a second one is emptied, and an id of the agent's own is kept", () => {
    const filled = fillProofSection(
      page(`<section data-ql-proof id="mine"></section><section data-ql-proof>Proven</section>`),
      rows,
    )
    expect(filled.match(/How it was proven<\/h2>/g)).toHaveLength(1)
    expect(filled).toContain('id="mine"')
    expect(filled).not.toContain(">Proven<")
  })
})

describe("recorded pictures", () => {
  const html = page(
    `<img alt="Built &quot;now&quot;" src="made-up.png" data-ql-evidence="${PICTURE}"><img src="data:image/png;base64,AA==" alt="own">`,
  )

  test("come from the records; a file no record holds is not drawn", () => {
    expect(evidenceNamed(html)).toEqual([PICTURE])
    const shown = fillEvidencePictures(html, new Map([[PICTURE, "data:image/png;base64,QUJD"]]))
    expect(shown).toContain('src="data:image/png;base64,QUJD"')
    expect(shown).toContain('alt="Built &quot;now&quot;"')
    expect(shown).not.toContain("made-up.png")
    expect(shown).toContain('<img src="data:image/png;base64,AA==" alt="own">')
    const unknown = fillEvidencePictures(html, new Map())
    expect(unknown).toContain("No recorded screenshot")
    expect(unknown).not.toContain("made-up.png")
  })
})

describe("names", () => {
  test("a stop's page is one reserved artifact name", () => {
    expect(stopPageName("root-cause")).toBe("page-root-cause")
    expect(stopPageOfFile("artifacts/page-plan/index.html")).toBe("page-plan")
    expect(stopPageOfFile("artifacts/page-plan.html")).toBe("page-plan")
    expect(stopPageOfFile("artifacts/homepage.html")).toBeNull()
  })

  test("a publication is no stop, whatever stands before it is", () => {
    const gate = (kind: string) => ({ kind, id: kind }) as never
    expect(stopOf({ gates: { p: gate("publish") }, gateOrder: ["p"] })).toBeNull()
    expect(
      stopOf({ gates: { p: gate("publish"), a: gate("approve") }, gateOrder: ["p", "a"] })?.kind,
    ).toBe("approve")
  })
})
