import type { Page } from "@playwright/test"
import { accessible, expect, geometry, test } from "./fixtures.ts"
import { openStartChoice, tooltipsSettled } from "./task-helpers.ts"

const NEW = "ql/usage-based-billing"

const card = (page: Page) => page.getByTestId("implement-start")
const row = (page: Page) => card(page).getByTestId("launch-branch")

const group = (page: Page) => row(page).getByRole("radiogroup", { name: "Build: branch" })

async function openBranch(page: Page) {
  await expect(group(page)).toBeVisible()
}

async function choose(page: Page, name: "Current branch" | "New branch") {
  await openBranch(page)
  await group(page).getByRole("radio", { name, exact: true }).click()
  if (name === "New branch")
    await expect(row(page).getByRole("textbox", { name: "Build: branch name" })).toHaveValue(NEW)
}

async function inside(page: Page) {
  await geometry(page)
  const result = await row(page).evaluate((el) => {
    const box = el.getBoundingClientRect()
    const card = el.closest("[data-testid=implement-start]")?.getBoundingClientRect()
    return {
      within: !!card && box.left >= card.left - 1 && box.right <= card.right + 1,
      escaped: [...el.querySelectorAll("*")]
        .filter((child) => {
          const rect = child.getBoundingClientRect()
          return rect.width > 0 && (rect.left < box.left - 1 || rect.right > box.right + 1)
        })
        .map((child) => child.textContent?.slice(0, 40)),
    }
  })
  expect(result.within).toBe(true)
  expect(result.escaped).toEqual([])
  const control = await group(page).boundingBox()
  expect(control?.height ?? 0).toBeGreaterThanOrEqual(28)
}

test("App branch choice remains pending and can be revised before Start", async ({ page }) => {
  await openStartChoice(page, "impl-start")
  await expect(card(page).getByRole("radio", { name: "In the App", exact: true })).toBeChecked()
  await choose(page, "New branch")
  await expect(row(page).getByRole("textbox", { name: "Build: branch name" })).toHaveValue(NEW)
  await expect(card(page)).not.toContainText("just created")
  await expect(card(page).getByTestId("start-command")).toHaveCount(0)
  await choose(page, "Current branch")
  await expect(row(page).locator(".q-launch-branch-line b")).toHaveText("dev")
  await expect(
    card(page).getByRole("button", { name: "Start the build", exact: true }),
  ).toBeEnabled()
  await inside(page)
  await tooltipsSettled(page)
  await accessible(page)
})
