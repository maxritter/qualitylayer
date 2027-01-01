// The result at Verify's stop, in the browser on the demo adapter: the fact beside the task's name, the
// page the agent drew with the rows under it, the recorded screens beside their designs, and the state after the merge.

import { openFact } from "../helpers/task-facts.ts"
import { expect, test } from "./fixtures.ts"
import { goToStep, openMoment } from "./task-helpers.ts"

const REVIEW = '[data-testid="step-page"][data-step="verify"]'

async function openReview(page: Parameters<typeof openMoment>[0], moment = "verify") {
  await openMoment(page, moment)
  await goToStep(page, /^Verify/)
  await expect(page.locator(REVIEW).getByTestId("artifact-page-frame")).toBeVisible()
}

test("verify: the fact leads to the rows, and the checks open under them", async ({ page }) => {
  await openReview(page)
  const review = page.locator(REVIEW)
  const facts = page.getByTestId("task-facts")
  await facts.getByRole("button", { name: /7 of 7/ }).click()
  const proven = review.getByRole("button", { name: "How it was proven 7 of 7" })
  await expect(proven).toBeInViewport()
  // What holds was agreed before: it stands behind its count.
  await expect(review.getByTestId("proof-rows")).toHaveCount(0)
  await proven.click()
  await expect(review.getByTestId("proof-rows").getByRole("listitem")).toHaveCount(7)
  await expect(facts.getByRole("button")).toHaveCount(1)
  const checks = await openFact(page, "stop-checks")
  await expect(checks.getByTestId("stage-list")).toBeVisible()
  await page.getByRole("button", { name: /All checks/ }).click()
  await expect(checks).toHaveCount(0)
})

test("verify: a screen shows what was built with the design a switch away", async ({ page }) => {
  await openReview(page)
  const screens = await openFact(page, "stop-screens")
  const panel = screens.getByTestId("screen-compare")
  await expect(screens.getByRole("radio")).toHaveText(["Before", "Split", "Side-by-Side", "After"])
  await expect(screens.getByRole("radio", { name: "After" })).toBeChecked()
  await expect(panel.getByRole("img", { name: /^Built / }).first()).toBeVisible()
  await expect(panel.locator("figure, figcaption")).toHaveCount(0)
  // The verdict line stands below the picture.
  await expect(screens.getByTestId("screen-verdict")).toBeVisible()
  await expect(panel).not.toContainText(/840|scripted run|run it2|No comparison recorded/)
  // The screens can redraw once the artifact titles load, which resets the switch to After.
  await expect(async () => {
    await screens.getByRole("radio", { name: "Before" }).click()
    await expect(screens.getByRole("radio", { name: "Before" })).toBeChecked({ timeout: 1_000 })
  }).toPass()
  await expect(panel.getByTestId("artifact-preview")).toBeVisible()
  await expect(panel.getByRole("img", { name: /^Built / })).toHaveCount(0)
  await expect(screens.getByTestId("screen-verdict")).toHaveCount(0)
  await expect(screens.getByRole("button", { name: /in card$/ })).toBeVisible()
})
