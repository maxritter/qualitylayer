import { join } from "node:path"
import type { Page } from "@playwright/test"
import type { ArtifactAnchor } from "../../src/core/artifact/format.ts"
import type { StopView } from "../../src/core/stop/types.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"

export type AppAddress = { base: string; token: string }
export type StopPictures = {
  files: string[]
  fallback: boolean | null
  spot?: ArtifactAnchor
  errors: string[]
}

async function observeFrame(page: Page, view: StopView, theme: string, result: StopPictures) {
  const front = page.locator(".stop-frame:not([data-behind]) iframe")
  const document = page.locator('[data-testid="stop-document"],[data-testid="stage-card"]').first()
  await front.or(document).first().waitFor({ state: "visible" })
  if ((await page.locator(".stage-frame:visible").getAttribute("data-stage")) !== view.stop)
    throw new Error("The App opened another stop")
  // The Code tab loads from the walkthrough independently of the page, notably on PRs.
  if (view.gate === "final")
    await page.getByTestId("code-tab").first().waitFor({ state: "visible" })
  const fallback = await document.isVisible()
  if (result.fallback !== null && result.fallback !== fallback)
    result.errors.push("Stop view changed between themes")
  result.fallback = fallback
  if (!fallback) {
    await page.locator(`.stop-frame:not([data-behind]) iframe[data-theme="${theme}"]`).waitFor()
    const frame = front.contentFrame()
    const body = frame.locator("body")
    await body.waitFor({ state: "visible" })
    await body.evaluate(
      async (body) => {
        await body.ownerDocument.fonts.ready
        await Promise.all([...body.ownerDocument.images].map((img) => img.decode().catch(() => {})))
      },
      undefined,
      { timeout: 30000 },
    )
    // pageForFrame keeps a hidden, empty insertion point. Only the App may draw proof.
    const rows = frame.locator(
      "tr[data-ql-proof], [data-ql-proof-state], [data-ql-proof] tr, .ql-proof tr, .stop-proof-row",
    )
    const headings = frame.getByRole("heading", {
      name: /^How (we prove it|it was proven)$/i,
      includeHidden: true,
    })
    if (await rows.or(headings).count()) result.errors.push(`Proof inside ${theme} frame`)
    const heading = frame.locator("h1:visible,h2:visible,h3:visible,main:visible p:visible").first()
    if (await heading.count())
      result.spot = await heading.evaluate((el) => {
        const rect = el.getBoundingClientRect()
        const tag = el.tagName.toLowerCase()
        const text = (el.textContent ?? "").trim().slice(0, 160)
        return {
          x: Math.max(0, Math.round(rect.x + 5)),
          y: Math.max(0, Math.round(rect.y + 5)),
          kind: "element" as const,
          section: text,
          target: { tag, text, ...(el.id ? { id: el.id } : { selector: tag }) },
        }
      })
  }
  // The results that hold are folded behind their count.
  const folded = page.locator('[data-testid="stop-proof"] button[aria-expanded="false"]:enabled')
  if (await folded.count()) await folded.first().click()
  const states = await page
    .locator('[data-testid="proof-rows"] .stop-proof-row')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-state")))
  if (states.length !== view.proof.length || view.proof.some((row, i) => row.state !== states[i]))
    result.errors.push("App proof states differ from the API")
  const ends = await page.locator('[data-testid="proof-rows"] .stop-proof-end').allTextContents()
  const expected = view.proof.map((row) => row.words)
  if (JSON.stringify(ends) !== JSON.stringify(expected))
    result.errors.push("App proof rows differ from the API")
  // Before the approval the count stands in the first row, unless the code changed after it was given.
  const points = view.facts?.points
  const said = await page
    .locator("[data-testid=task-facts] .tb-ruler [data-fact=stop-points]")
    .allTextContents()
  if (points && said[0] !== undefined && !said[0].startsWith(`${points.proven} of ${points.total}`))
    result.errors.push("App facts differ from the API")
}

/** A fresh paired App for each reading. Never capture the artifact viewer in place of the stop. */
export async function captureStop(
  app: AppAddress,
  id: string,
  view: StopView,
  folder: string,
): Promise<StopPictures> {
  const result: StopPictures = { files: [], fallback: null, errors: [] }
  const browser = await chromium.launch({
    executablePath: findChrome() ?? undefined,
    headless: true,
  })
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1050 },
      colorScheme: "light",
      reducedMotion: "reduce",
    })
    page.setDefaultTimeout(30000)
    const route = `#/task/${encodeURIComponent(id)}?stage=${encodeURIComponent(view.stop)}`
    await page.goto(
      await pairedUrl(`${app.base}/?in=app&token=${encodeURIComponent(app.token)}${route}`),
    )
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme })
      try {
        await page
          .locator(
            '[data-testid="stop-page"],[data-testid="stop-document"],[data-testid="stage-card"]',
          )
          .first()
          .waitFor()
        const themed = page.locator(theme === "dark" ? "html.dark" : "html:not(.dark)")
        // Let the system theme listener run first. A fixed preference needs the App's switch.
        if ((await page.locator("html[data-theme]").count()) && !(await themed.count()))
          await page.getByTestId("theme-toggle").click()
        await themed.waitFor()
        await observeFrame(page, view, theme, result)
      } catch (cause) {
        result.errors.push(`${theme}: ${String(cause).slice(0, 400)}`)
      }
      // A loaded frame posts its measured height after layout. Include the App's native rows
      // below the fold without changing the desktop width or the page's scrolling styles.
      const content = await page
        .locator(".stage-frame:visible")
        .first()
        .boundingBox({ timeout: 1000 })
        .catch(() => null)
      if (content && content.y + content.height > 1050)
        await page.setViewportSize({
          width: 1440,
          height: Math.min(12000, Math.ceil(content.y + content.height + 48)),
        })
      await page.screenshot({ path: join(folder, `${theme}.png`), animations: "disabled" })
      result.files.push(`${theme}.png`)
    }
    return result
  } finally {
    await browser.close()
  }
}
