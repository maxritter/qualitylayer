import { inCode } from "../../src/core/text-boundaries.ts"

// The task's More menu for the browser tests that drive a page by selectors.

type Driven = {
  click(selector: string): Promise<unknown>
  waitFor(expression: string): Promise<unknown>
  evaluate<T>(expression: string): Promise<T>
}

const ROW = "[...document.querySelectorAll('[role=menu] [role=menuitem]')]"

/** Opens the menu and picks the row that starts with these words. */
export async function pickMore(page: Driven, start: string): Promise<void> {
  const row = `${ROW}.find((item) => item.textContent.trim().startsWith(${inCode(start)}))`
  await page.click("[data-testid=task-more]")
  await page.waitFor(`${row} !== undefined`)
  await page.evaluate(`${row}.click(); true`)
}
