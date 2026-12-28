// Code opens in the place of any page of a task, and leads back to it: one pair of rows stands above it all
// the time, with the code's own tools in the second, whatever was open before.

import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"
import { openMoment, taskMore } from "./task-helpers.ts"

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

const STEPS = [
  { from: "Plan", at: "01-plan.md", tab: "Plan" },
  { from: "Implement", at: "implement", tab: "Implement" },
  { from: "Verify", at: undefined, tab: "Verify" },
  { from: "the pull request", at: "pull-request", tab: "Verify" },
]
const WITHIN = [
  { from: "an artifact", at: "artifacts/billing-mode.html", name: "Billing mode" },
  { from: "a file", at: "02-implement.md", name: "02-implement.md" },
]

for (const width of [1280, 1440]) {
  test.describe(`${width} px`, () => {
    test.beforeEach(({ page }) => page.setViewportSize({ width, height: 900 }))

    for (const step of STEPS)
      test(`from ${step.from} into the code and back`, async ({ page }) => {
        await openMoment(page, "verify", step.at)
        await page.getByTestId("code-tab").click()
        await expectCode(page)
        await page.keyboard.press("Escape")
        await expectPage(page)
        await expect(tab(page, step.tab)).toBeVisible()
      })

    for (const { from, at, name } of WITHIN)
      test(`from ${from} into the code, which names it and leads back`, async ({ page }) => {
        await openMoment(page, "verify", at)
        await page.getByTestId("code-tab").click()
        await expectCode(page)
        await expect(back(page)).toHaveAccessibleName(`Back to ${name}`)
        await back(page).click()
        await expectPage(page)
        await expect(page.getByTestId("task-head").getByRole("heading")).toHaveText(name)
        await expect(back(page)).not.toHaveAccessibleName(`Back to ${name}`)
      })

    for (const at of [undefined, "artifacts/billing-mode.html"])
      test(`Edit stays open under the code, from ${at ?? "Verify"}`, async ({ page }) => {
        await openMoment(page, "verify", at)
        const hint = page.getByText("Click a text to rewrite it", { exact: false })
        await page.getByTestId("page-tools").getByRole("button", { name: "Edit" }).click()
        await expect(hint).toBeVisible()
        await page.getByTestId("code-tab").click()
        await expectCode(page)
        await expect(page.getByRole("button", { name: "Done" })).toBeVisible()
        await expect(hint).toHaveCount(0)
        await page.keyboard.press("Escape")
        await expectPage(page)
        await expect(hint).toBeVisible()
      })

    test("from a Chat into the code and back", async ({ page }) => {
      await page.goto("/app-demo/?chat=answered#/task/demo")
      const said = page.getByText("Why does the usage export skip archived accounts?")
      await expect(said).toBeVisible()
      await page.getByTestId("code-tab").click()
      await expectCode(page)
      await expect(said).toBeHidden()
      await page.getByRole("button", { name: "Chat", exact: true }).click()
      await expectPage(page)
      await expect(said).toBeVisible()
    })
  })
}

test("a changed file in the sidebar opens over an artifact, and a step leads on", async ({
  page,
}) => {
  await openMoment(page, "verify", "artifacts/billing-mode.html")
  const files = page.locator("#rs-tab-files")
  if (!(await files.isVisible())) await page.getByTestId("sidebar-button").click()
  await files.click()
  await page.getByTestId("card-view-changes").click()
  await expectCode(page)
  await page.locator(".tb-steps nav .tb-step[data-step=implement]").click()
  await expectPage(page)
  await expect(tab(page, "Implement")).toBeVisible()
})

test("code that is asked for over a full-screen artifact brings the rows back", async ({
  page,
}) => {
  await openMoment(page, "verify", "artifacts/billing-mode.html")
  await taskMore(page).click()
  await page.getByRole("menuitem", { name: /Full screen/ }).click()
  await expect(page.getByTestId("task-steps")).toHaveCount(0)
  await page.keyboard.press("ControlOrMeta+p")
  await page.keyboard.type("meter.ts")
  await expect(page.getByRole("option").first()).toContainText("meter.ts")
  await page.keyboard.press("Enter")
  await expectCode(page)
})
