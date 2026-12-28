// The task's More menu for the browser tests that drive a page by selectors.

type Driven = {
  click(selector: string): Promise<unknown>
  waitFor(expression: string): Promise<unknown>
  evaluate<T>(expression: string): Promise<T>
}

const ROW = "[...document.querySelectorAll('[role=menu] [role=menuitem]')]"

/** Opens the menu and picks the row that starts with these words. */
export async function pickMore(page: Driven, start: string): Promise<void> {
  const row = `${ROW}.find((item) => item.textContent.trim().startsWith(${JSON.stringify(start)}))`
  await page.click("[data-testid=task-more]")
  await page.waitFor(`${row} !== undefined`)
  await page.evaluate(`${row}.click(); true`)
}

/** Opens "Copy as", with one row for each way to copy the page. */
export async function openCopyAs(page: Driven): Promise<void> {
  await page.click("[data-testid=task-more]")
  await page.waitFor("document.querySelector('[role=menu] [data-testid=copy-menu]')")
  await page.click("[role=menu] [data-testid=copy-menu]")
  await page.waitFor("document.querySelector('[data-testid=copy-markdown]')")
}

/** Opens a fact of the task's first row, also one that waits behind "+N". */
export async function showFact(page: Driven, key: string): Promise<void> {
  const fact = JSON.stringify(`[data-fact="${key}"]`)
  await page.waitFor(`document.querySelector('.tb-facts ' + ${fact})`)
  await page.evaluate(
    `(document.querySelector('.tb-facts > ' + ${fact}) ?? document.querySelector('[data-testid=more-facts]')).click(); true`,
  )
  await page.waitFor(
    `document.querySelector('[data-testid=fact-panel]') || document.querySelector('.tb-rest-list ' + ${fact})`,
  )
  await page.evaluate(`document.querySelector('.tb-rest-list ' + ${fact})?.click(); true`)
  await page.waitFor("document.querySelector('[data-testid=fact-panel]')")
}
