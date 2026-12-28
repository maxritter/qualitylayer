// The Board's drag order, the All projects card link and the Ask agent label, in the real App
// components over the in-browser demo. App Model: board.html.

import type { Page } from "@playwright/test"
import { expect, skipTour, test } from "./fixtures.ts"

const ideaTitles = (page: Page) =>
  page.getByRole("region", { name: "Ideas" }).locator("[data-card] strong").allTextContents()

test("dragging an idea down lands where the drop line showed", async ({ page }) => {
  await skipTour(page)
  await page.goto("/app-demo/#/board/pay")
  const ideas = page.getByRole("region", { name: "Ideas" })
  await expect(ideas.getByText("Recover a declined payment")).toBeVisible()
  expect(await ideaTitles(page)).toEqual([
    "Export a month of invoices at once",
    "Recover a declined payment",
    "Show the tax breakdown on receipts",
    "Remember the currency filter",
  ])
  // Recover already sits right above "Show the tax breakdown" on screen (the Low card between them
  // in the stored order does not count): the drop changes nothing and writes no Activity line.
  await ideas
    .getByRole("button", { name: /Recover a declined payment/ })
    .dragTo(ideas.getByRole("button", { name: /Show the tax breakdown/ }))
  await page.getByRole("button", { name: "Activity" }).click()
  await expect(page.getByRole("region", { name: "Activity" })).toBeVisible()
  await expect(page.getByRole("region", { name: "Activity" }).getByText(/B-23/)).toHaveCount(0)
  await page.getByRole("button", { name: "Overview" }).click()
  expect(await ideaTitles(page)).toEqual([
    "Export a month of invoices at once",
    "Recover a declined payment",
    "Show the tax breakdown on receipts",
    "Remember the currency filter",
  ])
  // Up: Show the tax breakdown onto Recover lands above it.
  await ideas
    .getByRole("button", { name: /Show the tax breakdown/ })
    .dragTo(ideas.getByRole("button", { name: /Recover a declined payment/ }))
  await expect
    .poll(() => ideaTitles(page))
    .toEqual([
      "Export a month of invoices at once",
      "Show the tax breakdown on receipts",
      "Recover a declined payment",
      "Remember the currency filter",
    ])
})

test("a card opened on All projects survives reload and closes with Back", async ({ page }) => {
  await skipTour(page)
  await page.goto("/app-demo/#/board")
  const board = page.getByRole("main", { name: "All project boards" })
  await board.getByText("Export a month of invoices at once").click()
  await expect(page).toHaveURL(/#\/board\/pay\/B-24\?scope=all$/)
  const card = page.getByRole("dialog", { name: /B-24/ })
  await expect(card).toBeVisible()
  await page.reload()
  await expect(page.getByRole("dialog", { name: /B-24/ })).toBeVisible()
  await expect(page.getByRole("main", { name: "All project boards" })).toBeAttached()
  await page.goBack()
  await expect(page).toHaveURL(/#\/board$/)
  await expect(page.getByRole("dialog", { name: /B-24/ })).toHaveCount(0)
  // Close returns to All projects, not to the project's own board.
  await board.getByText("Export a month of invoices at once").click()
  await page
    .getByRole("dialog", { name: /B-24/ })
    .getByRole("button", { name: "Close card" })
    .click()
  await expect(page).toHaveURL(/#\/board$/)
  await expect(page.getByRole("main", { name: "All project boards" })).toBeVisible()
  // Keyboard focus goes back to the card that opened the dialog.
  await expect(
    board.getByRole("button", { name: /Export a month of invoices at once/ }),
  ).toBeFocused()
})
