// The build in the browser, on the demo task: the header line and the list of steps, nothing below it.

import { accessible, expect, geometry, test } from "./fixtures.ts"
import { openMoment } from "./task-helpers.ts"

test.describe("Implement · the list of steps", () => {
  test("the build as it runs: since when, that nobody is needed, and the steps", async ({
    page,
  }) => {
    await openMoment(page, "now")
    const gist = page.getByTestId("step-gist")
    await expect(gist.locator("h1")).toHaveText("Implement")
    await expect(gist.getByTestId("step-meta")).toHaveText(
      /^Building since .*\d{2}:\d{2} · you are not needed$/,
    )
    await expect(page.getByTestId("stage-list")).toBeVisible()
    await expect(page.getByRole("heading", { name: "Steps" })).toBeVisible()
    await expect(page.locator("[data-fold=Checks]")).toHaveCount(0)
    await geometry(page)
    await accessible(page)
  })

  test("a stopped session offers recovery without a duplicate Look here warning", async ({
    page,
  }) => {
    await openMoment(page, "impl-stopped")
    await expect(page.locator('[data-testid="look-line"][data-source="stopped"]')).toHaveCount(0)
    await expect(page.getByTestId("attention-banner")).toContainText("stopped")
    await expect(page.getByTestId("step-gist")).toBeVisible()
    await geometry(page)
    await accessible(page)
  })
})
