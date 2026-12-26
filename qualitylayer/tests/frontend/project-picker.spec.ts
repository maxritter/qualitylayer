import { accessible, expect, geometry, openNavigation, test } from "./fixtures.ts"

for (const fixture of ["zero", "one", "checkouts"] as const) {
  test(`Home New task chooses a folder with ${fixture} projects`, async ({ page }) => {
    await page.goto(`/app-demo/?moment=impl-start&project-folders=${fixture}#/home`)
    await openNavigation(page)
    await page.getByRole("button", { name: "New", exact: true }).click()
    await page.getByRole("menuitem", { name: /^Task/ }).click()
    const card = page.getByTestId("new-task")
    await card.getByTestId("new-task-field").fill("Keep the chosen folder and my complete request")
    const select = card.getByLabel("Project / folder")
    await expect(select).toBeVisible()
    await expect(card.getByRole("button", { name: "Choose folder…" })).toBeEnabled()
    if (fixture === "checkouts") {
      await select.click()
      // The search field's focus line follows its rounded corners.
      const search = page.getByRole("textbox", { name: "Search projects or folders" })
      await expect(search).toBeFocused()
      await expect(search).toHaveCSS("border-radius", "6px")
      await page
        .getByRole("option", { name: "acme/payments · /demo/acme/payments-worktree", exact: true })
        .click()
      await expect(card.getByRole("combobox", { name: "Project / folder" })).toContainText(
        "/demo/acme/payments-worktree",
      )
    }
    await card.getByRole("button", { name: "Choose folder…" }).click()
    await card.getByLabel("Folder path").fill("/does-not-exist")
    await card.getByRole("button", { name: "Use folder", exact: true }).click()
    await expect(card.getByRole("alert")).toContainText("does not exist")
    await expect(card.getByRole("button", { name: "Start planning", exact: true })).toBeDisabled()
    await card.getByLabel("Folder path").fill("/demo/empty-project")
    await card.getByRole("button", { name: "Use folder", exact: true }).click()
    await expect(card.getByRole("button", { name: "Initialize Git and use folder" })).toBeDisabled()
    await card.getByLabel("Initialize Git in this empty folder").check()
    await geometry(page)
    await accessible(page)
    await page.screenshot({
      path: test.info().outputPath(`new-task-${fixture}-folder.png`),
      fullPage: true,
    })
    await card.getByRole("button", { name: "Cancel folder selection" }).click()
    await expect(card.getByTestId("new-task-field")).toHaveValue(
      "Keep the chosen folder and my complete request",
    )
    if (fixture === "checkouts")
      await expect(card.getByRole("combobox", { name: "Project / folder" })).toContainText(
        "/demo/acme/payments-worktree",
      )
    await card.getByRole("button", { name: "Choose folder…" }).click()
    await card.getByLabel("Folder path").fill("/demo/empty-project")
    await card.getByRole("button", { name: "Use folder", exact: true }).click()
    await card.getByLabel("Initialize Git in this empty folder").check()
    await card.getByRole("button", { name: "Initialize Git and use folder" }).click()
    await expect(card.getByRole("combobox", { name: "Project / folder" })).toContainText(
      "/demo/empty-project",
    )
    await card.getByRole("button", { name: "Start planning", exact: true }).click()
    await expect(card).toHaveCount(0)
    await expect(page.locator(".q-run-dock")).toBeVisible()
  })
}
