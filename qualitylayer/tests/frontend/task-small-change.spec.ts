// The small change and the verification rounds in the browser, on the demo adapter: no intake row on
// a full task (plan-q), the rounds count while Verify checks (verify-checking) and the review once a
// comment reopened a pass (verify-rechecking). The intake row itself is checked in
// tests/ui/small-change-parts.test.tsx, and the demo's plan-light shows it above the drawn page. The App
// Model keeps its intake page as a historical prototype (coverage.json: historical-discuss-small.html).
// At desktop and small desktop, light and dark.

import { expect, geometry, test } from "./fixtures.ts"
import { accessibleWithin, openMoment } from "./task-helpers.ts"

const STEP = "[data-testid=step-page]"

test("plan-q: a full task shows no row, the choice is not open", async ({ page }) => {
  await openMoment(page, "plan-q")
  await expect(page.getByTestId("intake-row")).toHaveCount(0)
})

test("verify-checking: the first round is not named, and the header has no counts row", async ({
  page,
}) => {
  await openMoment(page, "verify-checking")
  await expect(page.getByTestId("stage-list")).toBeVisible()
  await expect(page.getByTestId("task-facts")).not.toContainText("round")
  await expect(page.getByTestId("fact-row")).toHaveCount(0)
  await geometry(page)
  await accessibleWithin(page, STEP)
})

test("verify-rechecking: the review opens with the page of the model and no rounds meter", async ({
  page,
}) => {
  await openMoment(page, "verify-rechecking")
  const gist = page.getByTestId("task-head")
  await expect(gist).toContainText(/Code changed\s*since this was checked/)
  await expect(page.getByTestId("review-unverified")).toHaveCount(0)
  await expect(page.getByTestId("rounds-meter")).toHaveCount(0)
  await geometry(page)
  await accessibleWithin(page, "body")
})
