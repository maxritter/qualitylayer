import { expect, test } from "./fixtures.ts"
import { goToStep, openFiles, openMoment, TASK_STEP_NAMES } from "./task-helpers.ts"

test("all three step pages share compact insets, one title scale and the known branch in Files", async ({
  page,
}) => {
  await openMoment(page, "verify")
  const files = await openFiles(page)
  for (const name of TASK_STEP_NAMES) {
    await goToStep(page, new RegExp(`^${name}\\b`))
    const title = page.getByTestId("step-gist").getByRole("heading", { level: 1 })
    await expect(title).toBeVisible()
    expect(
      await title.evaluate((node) => {
        const style = getComputedStyle(node)
        return { size: style.fontSize, weight: style.fontWeight, lineHeight: style.lineHeight }
      }),
      name,
    ).toEqual({ size: "19px", weight: "600", lineHeight: "24.7px" })
    expect(
      await title.evaluate((node) => {
        const page = node.closest(".sp-page")
        const gutter = page ? getComputedStyle(page) : null
        return {
          canonicalTop: gutter?.paddingTop === "10px",
          // The left inset is the wide layout's at every width, so opening or closing the right
          // sidebar never moves the column sideways (step-page.css, 62882ca25).
          canonicalLeft: gutter?.paddingLeft === "28px",
        }
      }),
      name,
    ).toEqual({ canonicalTop: true, canonicalLeft: true })
    await expect(page.getByTestId("task-branch")).toHaveCount(0)
    const branch = files.getByTestId("card-branch")
    await expect(branch).toHaveCount(1)
    await expect(branch).toBeVisible()
    await expect(branch).toHaveText("feat/usage-billing")
    await expect(files.getByTestId("changes-line")).toBeVisible()
  }
})
