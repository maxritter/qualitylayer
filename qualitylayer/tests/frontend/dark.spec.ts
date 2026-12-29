// The dark theme once: the main pages draw, and axe finds no violation, contrast included.

import { accessible, expect, geometry, test } from "./fixtures.ts"
import { animationsSettled } from "./task-helpers.ts"

test.use({ colorScheme: "dark" })

for (const [name, address, shown] of [
  ["Home", "#/home", "home"],
  ["a Plan", "?moment=plan-approve#/task/demo", "task-view"],
  ["a build", "?moment=now#/task/demo", "build-page"],
  ["a result", "?moment=verify#/task/demo", "task-view"],
  ["Artifacts", "#/artifacts", "artifacts-group"],
  ["Settings", "#/settings/agents", "settings"],
] as const)
  test(`${name} in dark`, async ({ page }) => {
    await page.goto(`/app-demo/${address}`)
    await expect(page.getByTestId(shown).first()).toBeVisible()
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe(
      "dark",
    )
    await animationsSettled(page)
    await geometry(page)
    await accessible(page)
  })
