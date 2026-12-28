// The shell of a task in the browser, on the demo adapter: the three-step track with a person on
// Plan and Verify, the Files tab's Documents with each file's state, and the Reader opening a whole
// file with its outline.

import type { Locator } from "@playwright/test"
import { accessible, expect, geometry, test } from "./fixtures.ts"
import { openFiles, openMoment, tooltipsSettled } from "./task-helpers.ts"

test("the Reader opens a whole step file in file order, with its outline", async ({ page }) => {
  await openMoment(page, "plan-approve")
  const files = await openFiles(page)
  await files.locator("[data-testid=document-row][data-step=plan]").click()
  const reader = page.getByTestId("doc-reader")
  await expect(reader).toBeVisible()
  // Every section of the people's file, in the file's order; the working sections are in the agents' file.
  const headings = await reader.locator("h2").allInnerTexts()
  expect(headings.slice(0, 3)).toEqual(["Summary", "Success measure", "Problem"])
  expect(headings).not.toContain("Code to imitate")
  // On this page: the outline names every section.
  // The outline is a column where the page is wide enough and the Sections button where it is not.
  const column = page.getByTestId("doc-outline")
  let outline: Locator
  if (await column.isVisible()) {
    await expect(column).toContainText("On this page")
    outline = column
  } else {
    await page.getByTestId("outline-button").click()
    outline = page.getByTestId("outline-scroll")
  }
  await expect(outline.getByRole("button", { name: "Summary" })).toHaveAttribute(
    "data-show",
    "lead",
  )
  await geometry(page)
  await tooltipsSettled(page)
  await accessible(page)
})
