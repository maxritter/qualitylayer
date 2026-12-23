// The page picker in an artifact's header, driven the way a person does: read the open page off the
// button, open the menu, pick a row.

import type { Locator, Page } from "@playwright/test"
import { webExpect as expect } from "./webExpect.ts"

export const pagePicker = (page: Page): Locator => page.getByTestId("artifact-page-picker")

/** The menu's rows, once it is open. */
export const pageRows = (page: Page): Locator =>
  page.getByRole("menu", { name: "Pages of this artifact" }).getByRole("menuitemradio")

/** The picker names the open page and its place: `Page: Settings, 2 of 3`. */
export async function expectOpenPage(page: Page, title: string, place?: string): Promise<void> {
  await expect(pagePicker(page)).toHaveAccessibleName(
    new RegExp(`^Page: ${title}, ${place ?? "\\d+ of \\d+"}$`),
  )
}

/** Opens the menu, picks the page whose title starts with `title`, and waits for the menu to close. */
export async function pickPage(page: Page, title: string | RegExp): Promise<void> {
  await pagePicker(page).click()
  await pageRows(page).filter({ hasText: title }).first().click()
  await expect(page.getByRole("menu", { name: "Pages of this artifact" })).toHaveCount(0)
}
