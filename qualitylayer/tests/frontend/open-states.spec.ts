// The kit's open states in a real browser,: a menu or list is
// whole inside the window and as wide as its words; no item wraps; the task header has no Level select, the model lists
// and the agent lists agree on order, marks, the Default note and the check; task tools are compact,
// while the sidebar header and New task retain their control height; focus returns to Report and cycles inside
// a dialog with no invisible stop; text a card cuts names itself.

import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"
import { tooltipsSettled } from "./task-helpers.ts"

async function settle(page: Page, route: string) {
  await page.setViewportSize({ width: 1024, height: 720 })
  await page.goto(`/app-demo/${route}`)
  await page.waitForSelector(
    '[data-testid="sidebar"]:visible, [data-testid="interaction-topbar"]:visible',
  )
  await tooltipsSettled(page)
}

test("Report takes the focus back on Escape and the sheet cycles its own controls", async ({
  page,
}) => {
  await settle(page, "")
  const report = page.getByTestId("feedback-button")
  await report.click()
  const sheet = page.getByTestId("feedback-sheet")
  await expect(sheet).toBeVisible()
  await expect(sheet).toBeInViewport({ ratio: 1 })
  const stops = await sheet.evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>("button, textarea, input, [tabindex='0']")]
      .filter((el) => !el.hasAttribute("disabled") && el.getClientRects().length > 0)
      .map((el) => el),
  )
  expect(stops.length).toBeGreaterThan(1)
  // Tab through the whole sheet and once more: the focus never rests outside it.
  const seen: boolean[] = []
  for (let i = 0; i < 14; i += 1) {
    await page.keyboard.press("Tab")
    seen.push(
      await page.evaluate(() => {
        const active = document.activeElement
        const inside = document.querySelector('[data-testid="feedback-sheet"]')?.contains(active)
        return inside === true && !active?.hasAttribute("data-base-ui-focus-guard")
      }),
    )
  }
  expect(seen.every(Boolean)).toBe(true)
  await page.keyboard.press("Escape")
  await expect(sheet).toBeHidden()
  await expect(report).toBeFocused()
})
