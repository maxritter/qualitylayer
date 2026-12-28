// QualityLayer v16 Settings: General (New tasks + preferences + ql/standard link), Models (4 machine
// role defaults without global Second Opinion pairing matrix), Webhooks (renamed outbound),
// Memory (Git-sharing boundary block), legacy route aliases, and Settings search aliases.

import { accessible, expect, geometry, test } from "./fixtures.ts"

test("General › Add override pins one repository, keeps it after a reload, and Follow default removes it", async ({
  page,
}, info) => {
  await page.goto("/app-demo/#/settings/general")
  const overrides = page.getByTestId("repository-overrides")
  await expect(page.getByTestId("overrides-count")).toHaveText("4 repositories follow Standard.")
  const add = overrides.getByRole("button", { name: "Add override" })
  await add.click()
  const dialog = page.getByTestId("add-override-dialog")
  await expect(dialog.getByRole("heading", { name: "Add repository override" })).toBeVisible()
  const find = dialog.getByRole("searchbox", { name: "Repository" })
  await expect(find).toBeFocused()
  const settled = () =>
    dialog.evaluate((node) => Promise.all(node.getAnimations().map((motion) => motion.finished)))
  await settled()
  const top = (await dialog.boundingBox())?.y ?? 0
  await find.fill("platform")
  await find.press("Enter")
  await expect(dialog.getByTestId("override-chosen")).toContainText("/demo/acme/platform")
  // The dialog's top edge holds between its two steps.
  expect(Math.abs(((await dialog.boundingBox())?.y ?? 0) - top)).toBeLessThanOrEqual(1)
  const save = dialog.getByRole("button", { name: "Save override" })
  await expect(save).toBeDisabled()
  await dialog.getByRole("combobox", { name: "Factory" }).click()
  const menu = page.getByRole("listbox")
  await expect(menu.getByRole("option", { name: /Standard/ })).toContainText("Current default")
  await expect(menu.getByRole("option", { name: /pr-watcher/ })).toHaveCount(0)
  await page.screenshot({ path: info.outputPath("add-override-factory.png") })
  await menu.getByRole("option", { name: /acme-delivery/ }).click()
  await expect(save).toBeEnabled()
  await accessible(page)
  await save.click()
  await expect(dialog).toHaveCount(0)
  await expect(add).toBeFocused()
  await expect(page.getByTestId("overrides-count")).toHaveText("3 repositories follow Standard.")
  const row = page.getByTestId("default-factory-repo-platform")
  await expect(
    row.getByRole("combobox", { name: "Default factory for acme/platform" }),
  ).toContainText("acme-delivery")
  await geometry(page)
  await page.screenshot({ path: info.outputPath("general-pinned.png") })

  await page.reload()
  await expect(page.getByTestId("default-factory-repo-platform")).toBeVisible()
  await page.getByRole("button", { name: "Follow default for acme/platform" }).click()
  await expect(page.getByTestId("default-factory-repo-platform")).toHaveCount(0)
  await expect(page.getByTestId("overrides-count")).toHaveText("4 repositories follow Standard.")
  await expect(page.getByTestId("overrides-count")).toBeFocused()
})
