// Code opens in the place of any page of a task, and leads back to it: one pair of rows stands above it all
// the time, with the code's own tools in the second, whatever was open before.

import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"
import { openMoment } from "./task-helpers.ts"

const code = (page: Page) => page.getByTestId("review-workspace")

const rows = (page: Page) => page.locator(".tb-bars").filter({ visible: true })
const tab = (page: Page, name: string) =>
  page.locator(".tb-steps nav [aria-current]").filter({ hasText: name })
const back = (page: Page) => page.locator(".tb-up")

/** The code stands alone under one pair of rows, and its tools are in them. */
async function expectCode(page: Page) {
  await expect(code(page)).toBeVisible()
  await expect(rows(page)).toHaveCount(1)
  await expect(tab(page, "Code")).toBeVisible()
  await expect(page.getByTestId("review-progress")).toBeVisible()
  await expect(page.getByTestId("code-view")).toBeVisible()
  const under = await rows(page).evaluate((bar) => bar.getBoundingClientRect().bottom)
  const top = await code(page).evaluate((el) => el.getBoundingClientRect().top)
  expect(Math.abs(top - under)).toBeLessThan(2)
}

async function expectPage(page: Page) {
  await expect(code(page)).toHaveCount(0)
  await expect(rows(page)).toHaveCount(1)
  await expect(page.getByTestId("code-view")).toHaveCount(0)
}

test.describe("from a page and back", () => {
  test.beforeEach(({ page }) => page.setViewportSize({ width: 1280, height: 900 }))

  test("from an artifact into the code, which names it and leads back", async ({ page }) => {
    await openMoment(page, "verify", "artifacts/order-payments.html")
    await page.getByTestId("code-tab").click()
    await expectCode(page)
    // The files give the code their room, by a drag of their edge or altogether, and come back.
    const files = page.getByRole("navigation", { name: "Changed files" })
    const edge = page.getByRole("separator", { name: "Resize the files" })
    const width = async () => (await files.boundingBox())?.width ?? 0
    const before = await width()
    await edge.focus()
    await page.keyboard.press("ArrowRight")
    await expect.poll(width).toBeGreaterThan(before)
    await page.getByRole("button", { name: "Hide the files" }).click()
    await expect(files).toHaveCount(0)
    await page.getByRole("button", { name: "Show the files" }).click()
    await expect(files).toBeVisible()
    await expect(back(page)).toHaveAccessibleName("Back to Payments of an order")
    await back(page).click()
    await expectPage(page)
    await expect(page.getByTestId("task-head").getByRole("heading")).toHaveText(
      "Payments of an order",
    )
    await expect(back(page)).not.toHaveAccessibleName("Back to Payments of an order")
  })

  test("Edit stays open under the code", async ({ page }) => {
    await openMoment(page, "verify")
    const hint = page.getByText("Click a text to rewrite it", { exact: false })
    await page.getByTestId("page-tools").getByRole("button", { name: "Edit" }).click()
    await expect(hint).toBeVisible()
    await page.getByTestId("code-tab").click()
    await expectCode(page)
    await expect(page.getByRole("button", { name: "Done", exact: true })).toBeVisible()
    await expect(hint).toHaveCount(0)
    await page.keyboard.press("Escape")
    await expectPage(page)
    await expect(hint).toBeVisible()
  })
})

test("a changed file in the sidebar opens over an artifact, and a step leads on to the slices it built", async ({
  page,
}) => {
  await openMoment(page, "verify", "artifacts/order-payments.html")
  const files = page.locator("#rs-tab-files")
  if (!(await files.isVisible())) await page.getByTestId("sidebar-button").click()
  await files.click()
  await page.getByTestId("card-view-changes").click()
  await expectCode(page)
  await page.locator(".tb-steps nav .tb-step[data-step=implement]").click()
  await expectPage(page)
  await expect(tab(page, "Implement")).toBeVisible()
  // The slices stay after the build, a line each until one is opened.
  const slices = page.getByTestId("slice")
  await expect(slices).toHaveCount(4)
  await expect(page.getByTestId("build-files")).toBeVisible()
  await expect(slices.last()).not.toContainText("Show support every step")
  await slices.last().locator(".bs-open").click()
  await expect(slices.last()).toContainText("Show support every step of a payment")
  // Its files open Code on exactly those, and one click leads to all of them.
  const few = slices.first().getByRole("button", { name: "7 files" })
  await few.click()
  await expectCode(page)
  const progress = page.getByTestId("review-progress")
  await expect(progress).toContainText("of 7")
  await page.getByTestId("code-among").getByRole("button", { name: "All files" }).click()
  await expect(progress).not.toContainText("of 7")
})
