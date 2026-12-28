import { accessible, expect, test } from "./fixtures.ts"

const modelRow = (page: import("@playwright/test").Page) =>
  page
    .locator(".lib-prj .lib-row")
    .filter({ has: page.locator('.lib-title[data-lib="web:app-model"]') })

test("personal favorites survive reload and agree between the Library, viewer and project filter", async ({
  page,
}) => {
  await page.goto("/app-demo/#/artifacts")
  const favorites = page.getByRole("region", { name: "Favorites", exact: true })
  // Nothing is starred: there is no Favorites block yet.
  await expect(favorites).toHaveCount(0)
  await modelRow(page)
    .getByRole("button", { name: "Add App Model to favorites", exact: true })
    .click()
  await expect(favorites.locator(".lib-title")).toHaveText(["App Model"])
  await page.reload()
  await expect(favorites.locator(".lib-title")).toHaveText(["App Model"])
  await page.getByRole("combobox", { name: "Project", exact: true }).click()
  await page.getByRole("option", { name: "acme/payments", exact: true }).click()
  // Favorites says nothing when none of them match.
  await expect(favorites).toHaveCount(0)
  await page.getByRole("combobox", { name: "Project", exact: true }).click()
  await page.getByRole("option", { name: "All projects", exact: true }).click()
  await page.keyboard.press("Escape")
  await page.getByLabel("Find an artifact").fill("no-artifact-matches")
  await expect(favorites).toHaveCount(0)
  await page.getByLabel("Find an artifact").fill("")
  await favorites.getByRole("button", { name: "App Model", exact: true }).click()
  const header = page.getByTestId("artifact-header")
  await header.getByRole("button", { name: "More: this artifact" }).click()
  await expect(
    page.getByRole("menuitem", { name: "Remove from favorites", exact: true }),
  ).toBeVisible()
  await page.getByRole("menuitem", { name: "Remove from favorites", exact: true }).click()
  await header.getByRole("button", { name: "Back to Artifacts", exact: true }).click()
  await expect(favorites).toHaveCount(0)
  await modelRow(page)
    .getByRole("button", { name: "Add App Model to favorites", exact: true })
    .click()
  const star = favorites.getByRole("button", {
    name: "Remove App Model from favorites",
    exact: true,
  })
  await star.focus()
  await page.keyboard.press("Enter")
  // The last star takes Favorites with it: focus goes to the View menu.
  await expect(favorites).toHaveCount(0)
  await expect(page.locator(".lib-view")).toBeFocused()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await accessible(page)
})
