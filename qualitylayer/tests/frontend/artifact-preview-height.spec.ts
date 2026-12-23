// A document's artifact preview stays compact (Plan decision d14, kept by Max on 5 November 2026): a short
// page shows whole; a tall page fits the 320 px cap at rest with no scroll inside it, and Enlarge opens
// the whole page. A stop without a drawn page shows them in its document, one under the other.

import type { Locator, Page } from "@playwright/test"
import { PRODUCT_TALL_PAGE, PRODUCT_WIREFRAME } from "../../src/ui/demo/fixtures.ts"
import { expect, test } from "./fixtures.ts"
import { mountDocument } from "./stop-document.ts"
import { accessibleWithin, tooltipsSettled } from "./task-helpers.ts"

const MARKDOWN = ["short", "tall"]
  .map((name) => `<!-- ql:artifact ${name} -->\n<!-- /ql:artifact -->`)
  .join("\n\n")

/** The document with both screens, and the preview of the short or the tall one. */
async function open(page: Page, which: "short" | "tall"): Promise<Locator> {
  await mountDocument(page, {
    markdown: `## Interface\n\n${MARKDOWN}\n`,
    artifacts: { short: PRODUCT_WIREFRAME, tall: PRODUCT_TALL_PAGE },
  })
  const previews = page.getByTestId("stop-document").getByTestId("artifact-preview")
  await expect(previews).toHaveCount(2)
  return previews.nth(which === "short" ? 0 : 1)
}

const view = (preview: Locator) => preview.getByTestId("artifact-preview-viewport")

/** The preview's frame is laid out: 96 px is its least height, which a short page in a narrow column takes. */
async function drawn(preview: Locator, marker: string) {
  await preview.scrollIntoViewIfNeeded()
  await expect(preview.frameLocator("iframe").locator(marker)).toBeAttached()
  await expect
    .poll(async () => (await view(preview).boundingBox())?.height ?? 0)
    .toBeGreaterThanOrEqual(96)
}

/** An element of the page, in the preview, lies inside the visible part of the viewport. */
async function shows(preview: Locator, marker: string) {
  const box = await view(preview).boundingBox()
  const frame = await preview.locator("iframe").evaluate((el) => {
    const iframe = el as HTMLIFrameElement
    const rect = iframe.getBoundingClientRect()
    return { top: rect.top, scale: rect.height / iframe.offsetHeight, border: iframe.clientTop }
  })
  const inside = await preview
    .frameLocator("iframe")
    .locator(marker)
    .evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return { top: rect.top, bottom: rect.bottom }
    })
  expect(box).not.toBeNull()
  expect(frame.scale).toBeGreaterThan(0)
  if (box === null) return
  // Frame-local CSS pixels need the iframe's scale before comparison with the outer viewport.
  const top = frame.top + (frame.border + inside.top) * frame.scale
  const bottom = frame.top + (frame.border + inside.bottom) * frame.scale
  expect(top).toBeGreaterThanOrEqual(box.y - 1)
  expect(bottom).toBeLessThanOrEqual(box.y + box.height + 1)
}

test("a short page shows whole in its preview, with nothing to scroll", async ({ page }) => {
  const short = await open(page, "short")
  await drawn(short, "#screen-2 .box.action")
  await expect(view(short)).not.toHaveAttribute("data-scrolls", "true")
  await expect(short.getByText("Scroll for the rest")).toHaveCount(0)
  await shows(short, "#screen-2 .box.action")
  const metrics = await view(short).evaluate((el) => ({
    shown: el.clientHeight,
    whole: el.scrollHeight,
  }))
  expect(metrics.whole).toBeLessThanOrEqual(metrics.shown + 1)
})

test("a tall page stays compact at rest, never scrolls inside, and Enlarge opens all of it", async ({
  page,
}) => {
  const tall = await open(page, "tall")
  await drawn(tall, "#top")
  const viewport = view(tall)
  await expect(viewport).not.toHaveAttribute("data-scrolls", "true")
  await expect(tall.getByText("Scroll for the rest")).toHaveCount(0)
  const height = (await viewport.boundingBox())?.height ?? 0
  expect(height).toBeGreaterThan(96)
  expect(height).toBeLessThanOrEqual(320)
  const metrics = await viewport.evaluate((el) => ({
    shown: el.clientHeight,
    whole: el.scrollHeight,
  }))
  expect(metrics.whole).toBeLessThanOrEqual(metrics.shown + 1)
  // The top of the page is what the preview shows; the rest is one click away, not cut off.
  await shows(tall, "#top")
  await tall.getByRole("button", { name: /^Enlarge/ }).click()
  const overlay = page.getByTestId("artifact-preview-overlay")
  await expect(overlay).toBeVisible()
  await expect(overlay.frameLocator("iframe").locator("#last-action")).toBeAttached()
  await page.keyboard.press("Escape")
  await expect(overlay).toHaveCount(0)
})

test("the preview keeps its compact cap whatever the window's height", async ({ page }) => {
  const tall = await open(page, "tall")
  await drawn(tall, "#top")
  const viewport = view(tall)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await expect.poll(async () => (await viewport.boundingBox())?.height ?? 0).toBeGreaterThan(96)
  const tallWindow = (await viewport.boundingBox())?.height ?? 0
  expect(tallWindow).toBeLessThanOrEqual(320)
  await page.setViewportSize({ width: 1024, height: 720 })
  await expect
    .poll(async () => (await viewport.boundingBox())?.height ?? 0)
    .toBeLessThanOrEqual(320)
  await tall.scrollIntoViewIfNeeded()
  const box = await tall.boundingBox()
  expect(box?.height ?? 9999).toBeLessThanOrEqual(720)
})

test("clicking a preview still enlarges it, and the cue and frame are accessible", async ({
  page,
}) => {
  const tall = await open(page, "tall")
  await drawn(tall, "#top")
  await tooltipsSettled(page)
  await accessibleWithin(page, "[data-testid=stop-document] [data-testid=artifact-preview]")
  await tall.getByRole("button", { name: /^Enlarge/ }).click()
  await expect(page.getByTestId("artifact-preview-overlay")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByTestId("artifact-preview-overlay")).toHaveCount(0)
})
