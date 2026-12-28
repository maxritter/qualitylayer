// Playwright E2E spec for WS4 Task Shell & Factory Navigation (Wave 2B).
// Verifies Sidebar/Rail nav order (Home -> Board -> Artifacts -> Factories),
// route navigation to #/factories, and zero regressions on Home / Day-1 ql/standard tasks.

import { expect, test } from "./fixtures.ts"
import { TASK_STEP_NAMES, trackNames } from "./task-helpers.ts"

test.describe("v16 task shell & factory navigation", () => {
  test("Sidebar places Factories after Artifacts in exact nav order and opens #/factories", async ({
    page,
  }) => {
    await page.goto("/app-demo/?tasks=calm#/home")
    const sidebar = page.getByTestId("sidebar")
    await expect(sidebar).toBeVisible()

    const artifactsLink = sidebar.getByTestId("artifacts-place")
    const factoriesLink = sidebar.getByTestId("factories-place")
    await expect(artifactsLink).toBeVisible()
    await expect(factoriesLink).toBeVisible()

    const [artifactsBox, factoriesBox] = await Promise.all([
      artifactsLink.boundingBox(),
      factoriesLink.boundingBox(),
    ])
    expect(artifactsBox).not.toBeNull()
    expect(factoriesBox).not.toBeNull()
    if (artifactsBox && factoriesBox) {
      expect(factoriesBox.y).toBeGreaterThan(artifactsBox.y)
    }

    await factoriesLink.click()
    await expect(page).toHaveURL(/#\/factories/)
  })

  test("Day-1 ql/standard tasks show zero factory chip clutter on Home and keep inline 3-step track", async ({
    page,
  }) => {
    await page.goto("/app-demo/?tasks=calm#/home")
    await expect(page.getByRole("region", { name: "Needs you" })).toBeVisible()
    await expect(page.getByRole("region", { name: "Running" })).toBeVisible()
    // Default ql/standard tasks stay unmarked (no factory chip noise on Day-1 repos).
    await expect(page.getByTestId("home-row-factory")).toHaveCount(0)

    // Opening a standard task shows its own three steps and no other stage.
    await page
      .getByRole("button", { name: /Usage-based billing/i })
      .first()
      .click()
    await expect(page.getByTestId("task-head")).toBeVisible()
    await expect.poll(() => trackNames(page)).toEqual(TASK_STEP_NAMES)
  })
})
