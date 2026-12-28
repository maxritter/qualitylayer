import { openFact } from "../helpers/task-facts.ts"
import { expect, geometry, test } from "./fixtures.ts"
import { openFiles, openMoment } from "./task-helpers.ts"

test("the published Plan gallery shows its drawn page with the results it promises", async ({
  page,
}) => {
  await page.goto("/app-demo/?gallery=plan#/task/demo")
  const stop = page.getByTestId("step-page")
  await expect(stop.getByTestId("artifact-page-frame")).toBeVisible()
  await expect(
    stop.getByTestId("artifact-page-frame").contentFrame().getByRole("heading").first(),
  ).toBeVisible()
  const proof = stop.getByRole("region", { name: "How we prove it", exact: true })
  await proof.scrollIntoViewIfNeeded()
  await expect(proof.getByRole("button")).toHaveCount(6)
  await geometry(page)
})

test("the example's result compares a captured screen with its design", async ({ page }) => {
  await openMoment(page, "verify")
  // The person's turn on Verify is the approval beside the step track.
  await expect(page.getByRole("group", { name: "Review actions", exact: true })).toBeVisible()
  const screens = await openFact(page, "stop-screens")
  await expect(screens.getByTestId("screen-compare")).toBeVisible()
  await expect(screens.getByRole("img", { name: /^Built / }).first()).toBeVisible()
  await geometry(page)
  await page.keyboard.press("Escape")
  // Earlier remarks stay as read-only history under Files (the Feedback tab is gone).
  const history = (await openFiles(page)).getByTestId("files-feedback-history")
  await history.locator("summary").click()
  await expect(history.locator("details")).toHaveAttribute("open", "")
})
