// The build in the browser, on the demo task: what the task's row says and the list of steps, nothing below it.

import { accessible, expect, geometry, test } from "./fixtures.ts"
import { openMoment } from "./task-helpers.ts"

test.describe("Implement · the list of steps", () => {
  test("the build as it runs: since when, that nobody is needed, and the steps", async ({
    page,
  }) => {
    await openMoment(page, "now")
    const gist = page.getByTestId("task-head")
    await expect(gist.locator("h1")).toHaveText("Usage-based billing")
    await expect(gist.getByTestId("task-facts")).toContainText("Step 3 of 4")
    await expect(page.getByTestId("task-ask")).toHaveCount(0)
    // The four steps of the Plan, all open, with one in work.
    const steps = page.getByTestId("board").getByTestId("slice")
    await expect(steps).toHaveCount(4)
    await expect(steps.and(page.locator("[data-open=true]"))).toHaveCount(4)
    await expect(steps.and(page.locator("[data-status=run]"))).toHaveCount(1)
    await expect(page.getByRole("heading", { name: "Steps" })).toBeVisible()
    await expect(page.locator("[data-fold=Checks]")).toHaveCount(0)
    await geometry(page)
    await accessible(page)
  })
})
