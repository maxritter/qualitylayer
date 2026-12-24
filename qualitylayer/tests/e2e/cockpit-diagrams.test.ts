// The Cockpit's script stays small and its diagrams still draw: Mermaid is a file of its own,
// fetched the first time a document with a diagram opens. A headless Chrome opens the Plan of
// a real task in the real Cockpit and must find the diagram drawn. Without Chrome the drawing is
// skipped, unless QUALITYLAYER_REQUIRE_RENDER=1 (as CI sets it).

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { TOUR_CONTENT_REVISION } from "../../src/ui/tour/session.ts"
import { findChrome, launchChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { leaveAtPlan, runAgent, SCRIPTED_PLAN, taskFolder } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

/**
 * The page's own script: the Cockpit without Mermaid is under this (3.42 MB in 16.0 with the
 * component protocol and the page formats every step page draws, the design canvas and the pull request sheet, while custom
 * factory stage pages, Factory Studio, Settings and the demo's factory data load lazily; 2.78 MB in 12.1 with the
 * loading states, comment status, the outside-build views and Home's queue; 2.65 MB with Base UI,
 * the seven agents, the Settings sections and the Conversation's virtual list; 2.39 MB before
 * them); with Mermaid, which alone is 5.3 MB, it is over 7 MB.
 */
const APP_JS_MAX = 3_500_000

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
  test("the plain document draws an older Plan's diagrams and keeps a tall flow readable", async () => {
    const executablePath = findChrome()
    if (!executablePath) {
      expect(process.env.QUALITYLAYER_REQUIRE_RENDER).not.toBe("1")
      return
    }
    repo = await tmpRepo()
    const trace = await runAgent(repo, "show the order lookup", { gate: leaveAtPlan })
    const file = join(taskFolder(repo.repo, trace.taskSlug), "01-plan.md")
    const legacy = `## Diagrams

### Routing overview

\`\`\`mermaid
flowchart LR
  ask[Request] --> reply[Answer]
\`\`\`

### Flow

\`\`\`mermaid
flowchart TD
  ask[Lookup requested] --> known{Order number?}
  known -->|Yes| access{Access allowed?}
  known -->|No| missing[Ask for the order number]
  access -->|Yes| lookup[Call the order tool]
  access -->|No| refuse[Explain why access is required]
  lookup --> found{Order found?}
  found -->|Yes| reply[Share status and delivery date]
  found -->|No| retry[Ask the person to check the order number]
\`\`\`

When an order lookup is allowed.

### Flow

\`\`\`mermaid
flowchart LR
  find[Order lookup] --> result[Order found]
\`\`\`
`
    const old = await Bun.file(file).text()
    const updated = old.replace(/^## Approach/m, `${legacy}\n## Approach`)
    expect(updated).toContain("### Routing overview")
    await Bun.write(file, updated)
    cockpit = await startCockpit(repo)
    const id = ((await cockpit.json("/api/tasks")).tasks as { id: string }[])[0]?.id ?? ""
    const browser = await chromium.launch({ executablePath })
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
      page.setDefaultTimeout(45_000)
      await page.addInitScript((revision) => {
        if (window === window.top) localStorage.setItem("ql-tour-content-revision-v1", revision)
      }, TOUR_CONTENT_REVISION)
      await page.goto(
        await pairedUrl(
          `${cockpit.base}/?token=${cockpit.token}#/task/${encodeURIComponent(id)}/01-plan.md`,
        ),
      )
      const tour = page.locator("[data-testid=tour] button.skip")
      if (await tour.isVisible()) await tour.click()
      // The plain document draws every diagram in its place, one under the other.
      const written = page.getByTestId("stop-document")
      const figures = written.getByTestId("block").filter({ has: page.locator(".mermaid-body") })
      await figures.nth(2).waitFor()
      expect(await figures.count()).toBe(3)
      const panel = figures.nth(1)
      await panel.scrollIntoViewIfNeeded()
      const drawing = panel.locator(".mermaid-body svg.flowchart")
      await drawing.waitFor()
      const geometry = () =>
        drawing.evaluate((svg) => {
          const labels = [...svg.querySelectorAll("text")].filter((node) =>
            node.textContent?.trim(),
          )
          return {
            height: svg.getBoundingClientRect().height,
            minLabel: Math.min(
              ...labels.map((text) => {
                const scale = text.getScreenCTM()
                return (
                  parseFloat(getComputedStyle(text).fontSize) *
                  Math.hypot(scale?.c ?? 0, scale?.d ?? 0)
                )
              }),
            ),
          }
        })
      expect((await geometry()).height).toBeGreaterThan(550)
      expect((await geometry()).minLabel).toBeGreaterThanOrEqual(12)
      const evidence = process.env.QUALITYLAYER_FOCUSED_EVIDENCE
      if (evidence) await page.screenshot({ path: join(evidence, "compiled-diagram-desktop.png") })
      await panel.getByRole("button", { name: "Open the diagram fullscreen" }).click()
      const dialog = page.getByRole("dialog")
      await dialog.waitFor()
      await dialog.getByRole("button", { name: "Zoom in" }).click()
      await page.waitForFunction(
        () => Number(document.querySelector("[data-zoom]")?.getAttribute("data-zoom")) > 100,
      )
      await dialog.getByRole("button", { name: "Close fullscreen" }).click()
      await dialog.waitFor({ state: "hidden" })
      // A small window: the words keep their size, and a drawing wider than its box scrolls in it.
      await page.setViewportSize({ width: 760, height: 844 })
      await panel.scrollIntoViewIfNeeded()
      expect((await geometry()).minLabel).toBeGreaterThanOrEqual(12)
      if (evidence) await page.screenshot({ path: join(evidence, "compiled-diagram-small.png") })
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
    } finally {
      await browser.close()
    }
  })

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
