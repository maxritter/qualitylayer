import { accessible, expect, test } from "./fixtures.ts"

const modelRow = (page: import("@playwright/test").Page) =>
  page
    .locator(".lib-prj .lib-row")
    .filter({ has: page.locator('.lib-title[data-lib="web:app-model"]') })

test("one artifact header spans both panes and keeps a long title inside the bar", async ({
  page,
}, info) => {
  await page.goto("/app-demo/#/artifact/web/.qualitylayer%2Fartifacts%2Fapp-model%2Findex.html")
  const header = page.getByTestId("artifact-header")
  await expect(header).toHaveAttribute("role", "toolbar")
  await expect(page.getByRole("toolbar", { name: "Artifact", exact: true })).toHaveCount(1)
  await expect(page.getByTestId("new-task-on-artifact")).toHaveCount(0)
  await expect(page.getByTestId("sidebar-close")).toHaveCount(0)
  await header.getByRole("button", { name: "Artifact actions", exact: true }).click()
  await page.getByRole("menuitem", { name: "Rename…", exact: true }).click()
  const rename = page.getByTestId("library-rename")
  const title = "App Model for a project with a long descriptive name and several working artifacts"
  await rename.getByRole("textbox", { name: "Name", exact: true }).fill(title)
  await rename.getByRole("button", { name: "Rename", exact: true }).click()
  await expect(rename).toHaveCount(0)
  await expect(header.getByTestId("artifact-name")).toHaveText(title)
  await expect(header.getByTestId("artifact-name")).toHaveAttribute("title", title)
  await expect(header.getByTestId("interaction-bell")).toHaveCount(0)
  const geometry = await header.evaluate((element) => {
    const bar = element.getBoundingClientRect()
    const shell = document.querySelector('[data-testid="artifact-shell"]')?.getBoundingClientRect()
    const title = element.querySelector('[data-testid="artifact-name"]')?.getBoundingClientRect()
    const escaped = Array.from(element.querySelectorAll("button"))
      .filter((button) => {
        const box = button.getBoundingClientRect()
        return (
          box.width > 0 &&
          (box.left < bar.left - 1 ||
            box.right > bar.right + 1 ||
            box.top < bar.top - 1 ||
            box.bottom > bar.bottom + 1)
        )
      })
      .map((button) => button.getAttribute("aria-label"))
    return {
      bar: { left: bar.left, right: bar.right, height: bar.height },
      shell: shell ? { left: shell.left, right: shell.right } : null,
      titleRight: title?.right,
      escaped,
    }
  })
  expect(geometry.shell).not.toBeNull()
  expect(geometry.bar.height).toBeLessThan(60)
  expect(Math.abs(geometry.bar.left - (geometry.shell?.left ?? Infinity))).toBeLessThanOrEqual(1)
  expect(Math.abs(geometry.bar.right - (geometry.shell?.right ?? -Infinity))).toBeLessThanOrEqual(1)
  expect(geometry.escaped).toEqual([])
  await accessible(page)
  const picture = info.outputPath("single-artifact-header.png")
  await page.screenshot({ path: picture })
  await info.attach("single-artifact-header", { path: picture, contentType: "image/png" })
})

test("fullscreen preserves the viewer favorite and blocked-save Retry", async ({ page }) => {
  await page.goto("/app-demo/#/artifacts")
  await modelRow(page)
    .getByRole("button", { name: "Add App Model to favorites", exact: true })
    .click()
  await page
    .getByRole("region", { name: "Favorites", exact: true })
    .getByRole("button", { name: "App Model", exact: true })
    .click()
  const toggle = async () => {
    await page.getByTestId("artifact-canvas").focus()
    await page.keyboard.press("f")
  }
  await toggle()
  await expect(page.getByTestId("artifact-header")).toHaveCount(0)
  // The star is in the tools menu: "More artifact tools" in full screen, Actions in the header.
  const tools = () => page.getByRole("button", { name: /^(Artifact actions|More artifact tools)$/ })
  const star = (name: "Add to favorites" | "Remove from favorites") =>
    page.getByRole("menuitem", { name, exact: true })
  await tools().click()
  await expect(star("Remove from favorites")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menu")).toBeHidden()
  await page.evaluate(() => {
    const original = Storage.prototype.setItem
    let blocked = true
    Storage.prototype.setItem = function (key, value) {
      if (blocked && key === "qualitylayer-artifact-favorites-v1")
        throw new DOMException("Storage denied", "SecurityError")
      original.call(this, key, value)
    }
    Object.defineProperty(window, "allowFullscreenFavoriteStorage", {
      value: () => {
        blocked = false
      },
    })
  })
  await tools().click()
  await star("Remove from favorites").click()
  await expect(page.getByRole("alert")).toContainText("Your favorites have not changed")
  await expect(page.getByRole("menu")).toBeHidden()
  await tools().click()
  await expect(star("Remove from favorites")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menu")).toBeHidden()
  await page.evaluate(() =>
    (
      window as unknown as { allowFullscreenFavoriteStorage: () => void }
    ).allowFullscreenFavoriteStorage(),
  )
  await page.getByRole("alert").getByRole("button", { name: "Retry", exact: true }).click()
  await expect(page.getByRole("alert")).toHaveCount(0)
  await tools().click()
  await star("Add to favorites").click()
  await expect(page.getByRole("menu")).toBeHidden()
  await toggle()
  await page
    .getByTestId("artifact-header")
    .getByRole("button", { name: "Artifact actions" })
    .click()
  await expect(star("Remove from favorites")).toBeVisible()
})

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
  await header.getByRole("button", { name: "Artifact actions" }).click()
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
  // The last star takes Favorites with it: focus goes to the current view's switch.
  await expect(favorites).toHaveCount(0)
  await expect(page.locator('.lib-views [aria-pressed="true"]')).toBeFocused()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await accessible(page)
})

test("other windows observe the star and a failed storage write keeps the selection until Retry succeeds", async ({
  page,
  context,
}) => {
  await page.goto("/app-demo/#/artifacts")
  const other = await context.newPage()
  try {
    await other.goto("/app-demo/#/artifacts")
    await modelRow(page)
      .getByRole("button", { name: "Add App Model to favorites", exact: true })
      .click()
    await expect(
      modelRow(other).getByRole("button", { name: "Remove App Model from favorites", exact: true }),
    ).toHaveAttribute("aria-pressed", "true")
    await page.evaluate(() => {
      const original = Storage.prototype.setItem
      let blocked = true
      Storage.prototype.setItem = function (key, value) {
        if (blocked && key === "qualitylayer-artifact-favorites-v1")
          throw new DOMException("Storage denied", "SecurityError")
        original.call(this, key, value)
      }
      Object.defineProperty(window, "unblockFavoriteStorage", {
        configurable: true,
        value: () => {
          blocked = false
        },
      })
    })
    await modelRow(page)
      .getByRole("button", { name: "Remove App Model from favorites", exact: true })
      .click()
    await expect(page.getByRole("alert")).toContainText("Your favorites have not changed")
    await expect(
      modelRow(page).getByRole("button", { name: "Remove App Model from favorites", exact: true }),
    ).toHaveAttribute("aria-pressed", "true")
    await page.evaluate(() =>
      (window as unknown as { unblockFavoriteStorage: () => void }).unblockFavoriteStorage(),
    )
    await page.getByRole("alert").getByRole("button", { name: "Retry", exact: true }).click()
    await expect(page.getByRole("alert")).toHaveCount(0)
    await expect(
      modelRow(other).getByRole("button", { name: "Add App Model to favorites", exact: true }),
    ).toHaveAttribute("aria-pressed", "false")
  } finally {
    await other.close()
  }
})

test("rename, archive and recoverable deletion preserve the original favorite without starring a duplicate", async ({
  page,
}) => {
  await page.goto("/app-demo/#/artifacts")
  const favorites = page.getByRole("region", { name: "Favorites", exact: true })
  await modelRow(page)
    .getByRole("button", { name: "Add App Model to favorites", exact: true })
    .click()
  await favorites.getByRole("button", { name: "Actions for App Model", exact: true }).click()
  await page.getByRole("menuitem", { name: "Rename…", exact: true }).click()
  const dialog = page.getByRole("dialog")
  await dialog.getByLabel("Name", { exact: true }).fill("Favorite app model")
  await dialog.getByRole("button", { name: "Rename", exact: true }).click()
  await expect(favorites.locator(".lib-title")).toHaveText(["Favorite app model"])
  await favorites
    .getByRole("button", { name: "Actions for Favorite app model", exact: true })
    .click()
  await page.getByRole("menuitem", { name: "Duplicate…", exact: true }).click()
  await dialog.getByLabel(/^Name of the copy/).fill("Independent model")
  await dialog.getByRole("button", { name: "Duplicate", exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(favorites.locator(".lib-title")).toHaveText(["Favorite app model"])
  await expect(
    page.getByRole("button", { name: "Add Independent model to favorites", exact: true }),
  ).toHaveAttribute("aria-pressed", "false")
  await favorites
    .getByRole("button", { name: "Actions for Favorite app model", exact: true })
    .click()
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click()
  await expect(favorites.locator(".lib-title")).toHaveCount(0)
  await page
    .locator(".lib-views")
    .getByRole("button", { name: /^Archived/ })
    .click()
  await page.getByRole("button", { name: "Actions for Favorite app model", exact: true }).click()
  await page.getByRole("menuitem", { name: "Restore to the Library", exact: true }).click()
  await page.locator(".lib-views").getByRole("button", { name: "Active", exact: true }).click()
  await expect(favorites.locator(".lib-title")).toHaveText(["Favorite app model"])
  await favorites
    .getByRole("button", { name: "Actions for Favorite app model", exact: true })
    .click()
  await page.getByRole("menuitem", { name: "Delete…", exact: true }).click()
  const confirmation = dialog.getByRole("checkbox", { name: "Delete it anyway", exact: true })
  if (await confirmation.count()) await confirmation.check()
  await dialog.getByRole("button", { name: "Delete", exact: true }).click()
  await expect(favorites.locator(".lib-title")).toHaveCount(0)
  await page
    .locator(".lib-views")
    .getByRole("button", { name: /^Archived/ })
    .click()
  const deleted = page.getByTestId("recently-deleted")
  await deleted.getByRole("button", { name: /^Recently deleted/ }).click()
  const row = deleted
    .getByTestId("deleted-row")
    .filter({ has: page.getByRole("button", { name: "Favorite app model", exact: true }) })
  await row.getByRole("button", { name: "Restore", exact: true }).click()
  await page.locator(".lib-views").getByRole("button", { name: "Active", exact: true }).click()
  await expect(favorites.locator(".lib-title")).toHaveText(["Favorite app model"])
})
