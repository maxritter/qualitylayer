// The Artifacts place in the source demo, at 1440 px: the Library's project
// groups and compact rows (a preview on demand, a row's menu, Archived, search), no horizontal
// overflow, axe clean; an artifact opened from its row clicks like the real thing (a button inside the
// App Model's fixture counts, a link inside it switches the page in the picker) and Artifacts brings the list back
// as it was; and its sidebar is a column.

import type { Page } from "@playwright/test"
import { actualSize } from "../helpers/artifactView.ts"
import { expectOpenPage, pagePicker, pageRows } from "../helpers/pagePicker.ts"
import { accessible, expect, leaveArchive, pickLibraryView, test } from "./fixtures.ts"

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const escaped = await page.locator("[data-testid=artifacts-page] .ds-body").evaluate((body) => {
    const box = body.getBoundingClientRect()
    return [...body.querySelectorAll("button, section")]
      .filter((el) => {
        const rect = el.getBoundingClientRect()
        return rect.width > 0 && (rect.right > box.right + 1 || rect.left < box.left - 1)
      })
      .map((el) => el.getAttribute("data-artifact") ?? el.getAttribute("aria-label"))
  })
  expect(escaped, "nothing may spill out of the page").toEqual([])
}

const appModel = (page: Page) => page.locator('.lib-title[data-lib="web:app-model"]')

test("the Artifacts place is the Library: project groups, compact rows, a preview on demand, Archived and search", async ({
  page,
}) => {
  await page.goto("/app-demo/#/artifacts")
  await expect(page.getByRole("heading", { name: "Artifacts", exact: true })).toBeVisible()
  const groups = page.getByTestId("artifacts-group")
  // The project groups stay available regardless of recency ordering.
  await expect(groups).toHaveCount(3)
  await expect(
    groups
      .filter({ has: page.locator(".lib-title[data-lib='web:app-model']") })
      .locator(".lib-pc")
      .first(),
  ).toHaveAttribute("aria-label", "4 artifacts")
  await expect(page.getByText("Shared with you")).toHaveCount(0)
  await expect(page.getByTestId("library-row").first()).toBeVisible()
  // Task drafts stay in their task's Files.
  await expect(page.getByTestId("draft-row")).toHaveCount(0)
  await noOverflow(page)
  await accessible(page)

  // A preview opens on demand, under its row, and folds again.
  const preview = page.getByRole("button", { name: "Preview App Model" })
  await preview.click()
  await expect(page.locator(".lib-preview").first()).toBeVisible()
  await expect(page.getByRole("button", { name: "Hide the preview of App Model" })).toHaveAttribute(
    "aria-expanded",
    "true",
  )
  await noOverflow(page)
  await accessible(page)
  await page.getByRole("button", { name: "Hide the preview of App Model" }).click()
  await expect(page.locator(".lib-preview")).toHaveCount(0)

  // A row's menu: the lifecycle actions, and Escape closes it.
  await page.getByRole("button", { name: "Actions for Website" }).click()
  const menu = page.getByRole("menu")
  await expect(menu.getByRole("menuitem", { name: "Rename…" })).toBeVisible()
  await expect(menu.getByRole("menuitem", { name: "Archive" })).toBeVisible()
  await expect(menu.getByRole("menuitem", { name: "Delete…" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(menu).toHaveCount(0)

  await pickLibraryView(page, "Show archived")
  await expect(page.getByTestId("artifacts-nothing")).toHaveText("Nothing archived")
  await leaveArchive(page)

  await page.getByLabel("Find an artifact").fill("checkout")
  await expect(groups).toHaveCount(1)
  await expect(page.getByTestId("library-row")).toHaveCount(1)
  await noOverflow(page)
})

test("a lasting artifact opens, clicks through like the App Model and follows its own links", async ({
  page,
}) => {
  await page.goto("/app-demo/#/artifacts")
  await appModel(page).click()
  await expect(page.getByTestId("artifact-header")).toBeVisible()
  await expect(page.getByTestId("artifact-name")).toHaveText("App Model")
  await expect(page.getByTestId("open-claude-design")).toHaveCount(0)
  await expectOpenPage(page, "Home", "1 of 3")
  await pagePicker(page).click()
  await expect(pageRows(page)).toHaveCount(3)
  await expect(pageRows(page).first()).toHaveAttribute("aria-checked", "true")
  await page.keyboard.press("Escape")

  await actualSize(page)
  const frame = page.frameLocator("iframe.dg-frame")
  await expect(page.locator("iframe.dg-frame")).toHaveAttribute("sandbox", "allow-scripts")
  await expect(frame.locator("#n")).toHaveText("0")
  await frame.locator("#plus").click()
  await frame.locator("#plus").click()
  await expect(frame.locator("#n")).toHaveText("2")
  await frame.locator("#mode").click()
  await expect(frame.locator("#mode")).toHaveText("Notifications on")
  // A link inside the artifact switches the page in the picker.
  await frame.getByRole("link", { name: "Settings" }).click()
  await expectOpenPage(page, "Settings", "2 of 3")
  await expect(frame.locator("h1")).toHaveText("Settings")
  await accessible(page)
  // The way back brings the Library with focus on the row it opened.
  await page.getByRole("button", { name: "Back to Artifacts" }).click()
  await expect(page.getByTestId("artifacts-page")).toBeVisible()
  await expect(appModel(page)).toBeFocused()
})
