// Pages of a task in the browser, on the demo adapter: the Plan before anything is written, and each of
// the three steps' pages in the column.

import { expect, geometry, test } from "./fixtures.ts"
import { accessibleWithin, openMoment } from "./task-helpers.ts"

const PLAN = "01-plan.md"

test("plan-quiet: before anything is written the Plan says who works and what comes", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" })
  await openMoment(page, "plan-quiet", PLAN)
  const step = page.getByTestId("step-page")
  await expect(step.getByRole("heading", { name: "Plan", level: 1, exact: true })).toBeVisible()
  await expect(step.getByTestId("step-meta")).toContainText("you are not needed")
  await expect(step.getByTestId("stage-list-empty")).toHaveText(
    "The Plan opens here when it is ready.",
  )
  await expect(step.getByRole("button", { name: /^Back to/ })).toHaveCount(0)
  // No rotating ring: nothing on the page moves.
  const moving = await step.evaluate((el) =>
    [el, ...el.querySelectorAll("*")]
      .filter((x) => getComputedStyle(x).animationName !== "none")
      .map((x) => x.className),
  )
  expect(moving).toEqual([])
  await geometry(page)
  await accessibleWithin(page, "[data-testid=step-page]")
})

// The Plan's page is its file's address; Implement and Verify draw their page at the task's own
// address (the board), and their file opens in the whole Reader.
for (const [moment, step, file] of [
  ["plan-approve", "plan", "01-plan.md"],
  ["now", "implement", undefined],
  ["verify", "verify", undefined],
] as const)
  test(`${moment} ${step}: the page stays inside the column and passes axe`, async ({ page }) => {
    await openMoment(page, moment, file)
    const bands = page.getByTestId("step-page")
    await expect(bands).toBeVisible()
    // Nothing in the bands is wider than the bands: one column everywhere it is narrow.
    const overflow = await bands.evaluate((el) => {
      const box = el.getBoundingClientRect()
      return [...el.querySelectorAll("*")].filter((child) => {
        const rect = child.getBoundingClientRect()
        const clipped = child.closest("pre, .sp-diagram, iframe, svg")
        // What a closed fold holds is not drawn: a preview inside it fits its width once it opens.
        const hidden = child.parentElement?.closest("details:not([open])") !== null
        // A line cut with an ellipsis inside a box that fits (a fact chip) is not drawn past it.
        let cut = false
        for (let up = child.parentElement; up && up !== el; up = up.parentElement)
          if (
            getComputedStyle(up).overflowX !== "visible" &&
            up.getBoundingClientRect().right <= box.right + 2
          )
            cut = true
        return rect.width > 0 && clipped === null && !hidden && !cut && rect.right > box.right + 2
      }).length
    })
    expect(overflow).toBe(0)
    await geometry(page)
    await accessibleWithin(page, "[data-testid=step-page]")
  })
