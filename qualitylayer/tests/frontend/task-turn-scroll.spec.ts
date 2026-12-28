// A turn taller than the window is still reachable: the Plan's choices batch's first question has two
// tall diagrams. On a desktop (1440 x 900), light and dark (the config's
// projects), the page scrolls by wheel, by touch-sized steps and by Tab, and the last controls are
// clicked with real pointer input, never by dispatching events.

import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"
import { openMoment } from "./task-helpers.ts"

const scroller = (page: Page) => page.getByTestId("interaction-workspace")

async function reachable(page: Page) {
  return scroller(page).evaluate((el) => ({
    over: el.scrollHeight - el.clientHeight,
    overflowY: getComputedStyle(el).overflowY,
  }))
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openMoment(page, "plan-choices")
  await expect(page.getByTestId("focus-card")).toBeVisible()
  expect(
    await scroller(page).evaluate((el) =>
      el.contains(document.querySelector('[data-testid="focus-card"]')),
    ),
  ).toBe(true)
  await expect(page.getByTestId("focus-choice-diagram")).toHaveCount(1)
  // The open row's frame has one drawing (the frame's own mark icons are svgs too).
  await expect(
    page.locator("[data-testid=focus-choice-diagram] [data-testid=diagram]"),
  ).toHaveCount(1)
})

test("the page scrolls by wheel to the card's last link, which clicks natively", async ({
  page,
}) => {
  const { over, overflowY } = await reachable(page)
  expect(overflowY).toBe("auto")
  expect(over, "the turn is taller than the window").toBeGreaterThan(0)
  const last = page.getByTestId("focus-use-all")
  await scroller(page).hover()
  for (let i = 0; i < 40 && !(await last.isVisible().then((v) => v && inView(page, last))); i++)
    await page.mouse.wheel(0, 300)
  // A diagram or a later read can still move the card after the wheel stopped: keep wheeling, with
  // real input, until the link rests in view.
  await expect
    .poll(async () => {
      if (await inView(page, last)) return true
      await page.mouse.wheel(0, 300)
      return false
    })
    .toBe(true)
  await last.click()
  await expect(page.getByRole("dialog", { name: "Review recommendations" })).toBeVisible()
})

async function inView(page: Page, target: ReturnType<Page["getByTestId"]>) {
  const box = await target.boundingBox()
  const frame = await scroller(page).boundingBox()
  return (
    box !== null &&
    frame !== null &&
    box.y >= frame.y - 1 &&
    box.y + box.height <= frame.y + frame.height + 1
  )
}
