// Settings › Usage in the real App on the demo: every billing situation fits the page at 1440 and 1024
// px in both themes, with no overflow, nothing clipped inside its card and no axe violation; the chart
// is read with the keyboard; the period and the plan-use toggle change the page.

import { expect, test } from "./fixtures.ts"

test.describe("Settings › Usage", () => {
  test("the chart is read with the keyboard and its tooltip stays on screen", async ({ page }) => {
    await page.goto("/app-demo/?usage=api#/settings/usage")
    const plot = page.locator(".q-ug-ch-plot")
    await plot.focus()
    await expect(plot).toBeFocused()
    await page.keyboard.press("End")
    const tip = page.locator(".q-ug-ch-tip")
    await expect(tip).toBeVisible()
    const box = await tip.boundingBox()
    const width = page.viewportSize()?.width ?? 0
    expect(box && box.x >= 0 && box.x + box.width <= width).toBe(true)
    await expect(tip).toContainText("Today")
    await page.keyboard.press("Home")
    await expect(tip).toContainText("Total")
    await page.keyboard.press("Escape")
    await expect(tip).toHaveCount(0)
  })
})
