// The facts in a task's first row, for the Playwright tests: a click on one opens what is behind it.
import type { Locator, Page } from "playwright-core"

/** Opens a fact, also one that waits behind "+N", and returns the panel under the row. */
export async function openFact(page: Page, key: string): Promise<Locator> {
  const shown = page.locator(`.tb-facts > [data-fact="${key}"]`)
  const more = page.getByTestId("more-facts")
  await shown.or(more).first().waitFor()
  // The page may bring the fact a moment after the row's others.
  await page.locator(`.tb-facts [data-fact="${key}"]`).first().waitFor({ state: "attached" })
  if (await shown.isVisible()) await shown.click()
  else {
    await more.click()
    await page.locator(`.tb-rest-list [data-fact="${key}"]`).click()
  }
  return page.getByTestId("fact-panel")
}
