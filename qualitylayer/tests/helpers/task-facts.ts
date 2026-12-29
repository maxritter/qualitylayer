// The facts of a stop, for the Playwright tests: a click on one opens what is behind it.
import type { Locator, Page } from "playwright-core"

/** Opens a fact, in the task's first row or in Behind this page under the page, and returns its panel. */
export async function openFact(page: Page, key: string): Promise<Locator> {
  const behind = page.getByTestId("behind-page").locator(`[data-fact="${key}"]`)
  const shown = page.locator(`.tb-facts > [data-fact="${key}"]`)
  await behind.or(shown).first().waitFor()
  const under = await behind.isVisible()
  await (under ? behind : shown).click()
  return under ? page.getByTestId("behind-panel") : page.getByTestId("fact-panel")
}
