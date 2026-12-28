// The Cockpit's script stays small and its diagrams still draw: Mermaid is a file of its own,
// fetched the first time a document with a diagram opens. A headless Chrome opens the Plan of
// a real task in the real Cockpit and must find the diagram drawn. Without Chrome the drawing is
// skipped, unless QUALITYLAYER_REQUIRE_RENDER=1 (as CI sets it).

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { runAgent, SCRIPTED_PLAN } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

/**
 * The page's own script: the Cockpit without Mermaid is under this (3.42 MB in 16.0 with the
 * component protocol and the page formats every step page draws, the design canvas and the pull request sheet, while custom
 * factory stage pages, Factory Studio, Settings and the demo's factory data load lazily; 2.78 MB in 12.1 with the
 * loading states, comment status, the outside-build views and Home's queue; 2.65 MB with Base UI,
 * the seven agents, the Settings sections and the Conversation's virtual list; 2.39 MB before
 * them); with Mermaid, which alone is 5.3 MB, it is over 7 MB.
 */
const APP_JS_MAX = 3_600_000

let repo: TmpRepo
let cockpit: Cockpit | null = null

beforeAll(async () => {
  await ensureBuilt()
})

afterEach(async () => {
  await cockpit?.kill()
  cockpit = null
  repo?.cleanup()
})

describe("the Cockpit's diagrams", () => {
  test("the page's script leaves Mermaid out, keeps it cached, and an artifact's diagram still draws", async () => {
    repo = await tmpRepo()
    cockpit = await startCockpit(repo)
    // The Plan shows today's and the changed shape as a diagram: the one the page draws.
    const plan = SCRIPTED_PLAN.replace(
      "## Approach",
      `## Diagrams

\`\`\`mermaid
flowchart LR
  P["package.json"] -->|"build define"| B["binary"]
  B -->|"--version"| U["stdout"]
\`\`\`

\`\`\`wireframe
name: bundle-grammar
surface: desktop
title: Bundle grammar fixture

<div class="screen" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px"><button id="save">Save settings</button><div class="box" style="padding:12px;max-width:840px">Account settings</div></div>
\`\`\`

## Approach`,
    )
    const trace = await runAgent(repo, "add a --version flag to the cli", { plan })
    expect(trace.final.json.stop).toBe("implement")

    const script = await cockpit.api("/app.js")
    // Count static imports as well. Lazy routes do not count toward the initial download.
    const pending = [await script.text()]
    const seen = new Set<string>()
    let bytes = 0
    for (const text of pending) {
      bytes += new TextEncoder().encode(text).byteLength
      for (const match of text.matchAll(/(?:from|import)\s*["']\.?\/(app-[\w-]+\.js)["']/g)) {
        const name = match[1]
        if (!name || seen.has(name)) continue
        seen.add(name)
        const dependency = await cockpit.api(`/${name}`)
        expect(dependency.headers.get("content-type")).toContain("javascript")
        pending.push(await dependency.text())
      }
    }
    expect(seen.size).toBeGreaterThan(0)
    expect(bytes).toBeLessThan(APP_JS_MAX)
    const diagrams = await cockpit.api("/mermaid.js")
    expect(diagrams.status).toBe(200)
    expect(diagrams.headers.get("content-type")).toContain("javascript")
    expect((await diagrams.arrayBuffer()).byteLength).toBeGreaterThan(1_000_000)
    // A reload asks whether the script changed and is told it did not.
    const tag = script.headers.get("etag") ?? ""
    expect(tag).not.toBe("")
    const again = await cockpit.api("/app.js", { headers: { "if-none-match": tag } })
    expect(again.status).toBe(304)

    const executable = findChrome()
    if (executable === null) {
      expect(process.env.QUALITYLAYER_REQUIRE_RENDER).not.toBe("1")
      return
    }
    const listed = await cockpit.json("/api/tasks")
    const id = (listed.tasks as { id: string }[])[0]?.id ?? ""
    const browser = await launchChrome(executable)
    try {
      const page = await browser.open(
        `${cockpit.base}/?token=${cockpit.token}#/task/${encodeURIComponent(id)}/01-plan.md/summary`,
      )
      // The Plan's diagram is drawn its picture: Mermaid is fetched for it, once.
      await page.waitFor(`document.querySelector('svg[aria-roledescription^="flowchart"]')`)
      expect(page.requests.filter((url) => url.endsWith("/mermaid.js"))).toHaveLength(1)
      // The built App's reduced CSS grammar still validates and renders a real fenced visual.
      await page.waitFor(`document.querySelector('iframe[title="Bundle grammar fixture"]')`)
      const wireframe = await page.evaluate<{
        grid: string
        columns: string
        gap: string
        button: string
        sandbox: string
      }>(`(() => {
        const frame = document.querySelector('iframe[title="Bundle grammar fixture"]');
        const doc = new DOMParser().parseFromString(frame.getAttribute('srcdoc'), 'text/html');
        const style = doc.querySelector('.screen').style;
        return {grid: style.display, columns: style.gridTemplateColumns, gap: style.gap,
          button: doc.querySelector('#save').textContent, sandbox: frame.getAttribute('sandbox')};
      })()`)
      expect(wireframe).toEqual({
        grid: "grid",
        columns: "repeat(2, minmax(0px, 1fr))",
        gap: "12px",
        button: "Save settings",
        sandbox: "allow-scripts",
      })
    } finally {
      await browser.close()
    }
  })
})
