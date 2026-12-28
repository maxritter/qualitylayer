import { expect, geometry, test } from "./fixtures.ts"
import { accessibleWithin, openFiles, openMoment, tooltipsSettled } from "./task-helpers.ts"

test("Approve waits for a word in the build dialog, and the Plan's file opens in the Reader", async ({
  page,
}) => {
  await openMoment(page, "plan-approve", "01-plan.md")
  const step = page.getByTestId("step-page")
  await expect(step.getByTestId("artifact-page-frame")).toBeVisible()
  // Nothing labels a risk or asks the person to look.
  await expect(step.getByTestId("needs-index")).toHaveCount(0)
  await expect(step.getByTestId("look-here")).toHaveCount(0)
  const actions = page.getByRole("group", { name: "Plan review actions" })
  await expect(actions.getByRole("button", { name: "Give feedback" })).toHaveCount(0)
  await actions.getByRole("button", { name: "Approve Plan" }).click()
  const build = page.getByRole("dialog", { name: "Start the build" })
  await expect(build).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(build).toHaveCount(0)
  await geometry(page)
  await tooltipsSettled(page)
  await accessibleWithin(page, '[data-testid="step-page"]')
  const files = await openFiles(page)
  await files.getByRole("button", { name: "Plan 01-plan.md", exact: true }).click()
  await expect(page.getByTestId("doc-reader")).toBeVisible()
})
