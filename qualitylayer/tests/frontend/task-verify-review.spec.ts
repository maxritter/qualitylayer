// The result at Verify's stop, in the browser on the demo adapter: the line of facts, the page the agent
// drew with the rows under it, the recorded screens beside their designs, and the state after the merge.

import { expect, geometry, test } from "./fixtures.ts"
import { accessibleWithin, goToStep, openMoment } from "./task-helpers.ts"

const REVIEW = '[data-testid="step-page"][data-step="verify"]'

async function openReview(page: Parameters<typeof openMoment>[0], moment = "verify") {
  await openMoment(page, moment)
  await goToStep(page, /^Verify/)
  await expect(page.locator(REVIEW).getByTestId("artifact-page-frame")).toBeVisible()
}

test("verify: the facts, the drawn result and how each point was proven", async ({ page }) => {
  await openReview(page)
  const review = page.locator(REVIEW)
  const facts = review.getByTestId("stop-facts")
  await expect(facts).toContainText("6 of 6")
  await expect(facts).toContainText("proven")
  await expect(facts).toContainText("All checks")
  await expect(
    review.getByTestId("artifact-page-frame").contentFrame().getByRole("heading").first(),
  ).toBeVisible()
  const proof = review.getByRole("region", { name: "How it was proven", exact: true })
  await expect(proof.getByRole("button")).toHaveCount(6)
  await expect(proof.getByRole("button", { name: /Proven$/ })).toHaveCount(6)
  await expect(review).not.toContainText(/Look here|yours to confirm|Not finished/)
  await geometry(page)
  await accessibleWithin(page, REVIEW)
})

test("verify: the facts open the checks behind them and lead to the rows", async ({ page }) => {
  await openReview(page)
  const review = page.locator(REVIEW)
  const facts = review.getByTestId("stop-facts")
  await facts.getByRole("button", { name: /All checks/ }).click()
  await expect(review.getByTestId("stop-checks").getByTestId("stage-list")).toBeVisible()
  await facts.getByRole("button", { name: /All checks/ }).click()
  await expect(review.getByTestId("stop-checks")).toHaveCount(0)
  await facts.getByRole("button", { name: /6 of 6/ }).click()
  await expect(
    review.getByRole("heading", { name: "How it was proven", exact: true }),
  ).toBeInViewport()
})

test("verify: a row opens what was recorded for it", async ({ page }) => {
  await openReview(page)
  await page
    .getByTestId("stop-proof")
    .getByRole("button", { name: /Finance can switch an account/ })
    .click()
  const dialog = page.getByTestId("proof-dialog")
  await expect(dialog.getByRole("img").first()).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
})

test("verify: a screen shows what was built with the design a switch away", async ({ page }) => {
  await openReview(page)
  const screens = page.getByTestId("stop-screens")
  await screens.locator(":scope > summary").click()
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

test("verify: nothing on the page scrolls sideways at the content width", async ({ page }) => {
  await openReview(page)
  const sideways = await page.locator(REVIEW).evaluate((el) => el.scrollWidth - el.clientWidth)
  expect(sideways).toBeLessThanOrEqual(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test("verify: once merged the header says so, and the result stays readable", async ({ page }) => {
  await openReview(page, "pr-merged")
  await expect(page.getByTestId("landing-line")).toContainText("Merged into main")
  await expect(page.getByTestId("review-approval-actions")).toHaveCount(0)
})
