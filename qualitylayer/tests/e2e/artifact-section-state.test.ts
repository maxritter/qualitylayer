// The actual App on a built binary: `artifact open --section <id>` for a part that belongs to a
// declared state (`data-ql-state`) shows that state first, so the browser shows what
// `artifact shot --section <id>` captures. A part outside the states keeps the shown state, and a
// missing or ambiguous section is still reported.

import { expect, test } from "bun:test"
import { join } from "node:path"
import type { Page } from "@playwright/test"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { seedPlanWithArtifact } from "../helpers/taskWalk.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()
const FILE = "artifacts/export-retry.html"
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Export</title><style>body{font:16px/1.5 system-ui;margin:0;padding:32px;background:#fff;color:#171717}section{padding:16px;margin:12px 0;border:1px solid #999}.tall{height:900px}</style></head><body>
<section id="summary" data-screen-label="Summary"><h1>Export</h1><p class="tall">The export runs nightly.</p></section>
<div data-ql-state="Ready"><section id="ready" data-screen-label="Ready">Ready to export</section></div>
<div data-ql-state="Failed"><section id="retry" data-screen-label="Retry"><p>The export failed.</p><button>Retry</button></section></div>
<section id="done" data-screen-label="Done" data-ql-state="Done" hidden>Exported</section>
<section id="twin" data-screen-label="Twin">One</section><section id="twin-2" data-screen-label="Twin">Two</section>
</body></html>`

async function entered(view: Page) {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (await view.locator('[data-testid="tour"] button.skip').isVisible())
      await view.locator('[data-testid="tour"] button.skip').click()
    if (await view.locator('[data-testid="blocked"] .foot button').isVisible())
      await view.locator('[data-testid="blocked"] .foot button').click()
    if (await view.locator('[data-testid="artifact-page"]').isVisible()) return
    await view.waitForTimeout(100)
  }
  throw new Error("The actual App artifact viewer did not open")
}

test.skipIf(!chrome)(
  "a section jump into a declared state shows that state, as artifact shot --section does",
  async () => {
    const repo = await tmpRepo()
    repo.env.QUALITYLAYER_CHROME = chrome as string
    const made = await repo.run(["task", "start", "Section jump into a state"])
    expect(made.code).toBe(0)
    const slug = String(made.json.task)
    const dir = await seedPlanWithArtifact(repo, slug)
    await Bun.write(join(dir, FILE), PAGE)
    // The route the CLI hands the App, and what the CLI's own capture shows for it.
    const opened = await repo.run([
      "artifact",
      "open",
      "export-retry",
      "--section",
      "retry",
      "--no-open",
      "--task",
      slug,
    ])
    expect(opened.code).toBe(0)
    const route = String(opened.json.route)
    expect(route).toContain("/retry")
    const cockpit = await startCockpit(repo)
    const id = ((await cockpit.json("/api/tasks")).tasks as { id: string }[])[0]?.id as string
    const browser = await chromium.launch({ executablePath: chrome as string, headless: true })
    const view = await (
      await browser.newContext({ viewport: { width: 1440, height: 900 } })
    ).newPage()
    const errors: string[] = []
    view.on("pageerror", (error) => errors.push(error.message))
    const visit = async (section: string) => {
      await view.goto(
        await pairedUrl(
          `${cockpit.base}/?token=${cockpit.token}&in=app#/task/${encodeURIComponent(id)}/${encodeURIComponent(FILE)}/${encodeURIComponent(section)}`,
        ),
      )
      await entered(view)
    }
    try {
      const frame = view.frameLocator('[data-testid="artifact-page"] iframe.dg-frame')
      const strip = view.getByRole("tablist", { name: /^States of / })

      await visit("retry")
      await webExpect(strip.getByRole("tab", { name: "Failed" })).toHaveAttribute(
        "aria-selected",
        "true",
        { timeout: 45_000 },
      )
      await webExpect(frame.locator("#retry")).toBeVisible()
      await webExpect(frame.locator("#ready")).toBeHidden()
      // The canvas scrolled to the part: it sits below the tall summary.
      const canvas = view.getByTestId("artifact-canvas")
      await webExpect
        .poll(async () => canvas.evaluate((el) => el.scrollTop), { timeout: 45_000 })
        .toBeGreaterThan(100)
      if (process.env.QUALITYLAYER_ARTIFACT_PROOF_DIR)
        await view.screenshot({
          path: join(process.env.QUALITYLAYER_ARTIFACT_PROOF_DIR, "section-state.png"),
        })
      await expect(
        view.getByText(/is not in this page|More than one section/).count(),
      ).resolves.toBe(0)

      // The person can still pick another state after the jump.
      await strip.getByRole("tab", { name: "Ready" }).click()
      await webExpect(frame.locator("#ready")).toBeVisible()
      await webExpect(frame.locator("#retry")).toBeHidden()

      // A section outside the states keeps the first state.
      await visit("summary")
      await webExpect(strip.getByRole("tab", { name: "Ready" })).toHaveAttribute(
        "aria-selected",
        "true",
      )

      // A part that is itself a state, hidden by the author, is shown the same way.
      await visit("done")
      await webExpect(strip.getByRole("tab", { name: "Done" })).toHaveAttribute(
        "aria-selected",
        "true",
        { timeout: 45_000 },
      )
      await webExpect(frame.locator("#done")).toBeVisible()

      // Exact matching and ambiguity are still reported.
      await visit("Twin")
      await webExpect(view.getByText(/More than one section matches “Twin”/)).toBeVisible()
      await visit("nowhere")
      await webExpect(view.getByText(/Section “nowhere” is not in this page/)).toBeVisible()
      expect(errors).toEqual([])
    } finally {
      await browser.close()
      await cockpit.stop()
      repo.cleanup()
    }
  },
)
