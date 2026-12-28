import { accessible, expect, geometry, pickLibraryView, test } from "./fixtures.ts"

test("Artifacts keeps its header in one row at both desktop widths and themes", async ({
  page,
}, info) => {
  for (const width of [1024, 1440]) {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height: width === 1024 ? 720 : 900 })
      await page.emulateMedia({ colorScheme })
      await page.goto("/app-demo/#/artifacts")
      await expect(page.getByTestId("artifacts-group").first()).toBeVisible()
      const header = page.locator(".lib-head")
      await expect(header.locator('[role="status"]')).toHaveCount(1)
      expect((await header.boundingBox())?.height).toBeLessThanOrEqual(57)
      await header.getByRole("combobox", { name: "Project" }).click()
      await page.getByRole("option", { name: "website", exact: true }).click()
      await pickLibraryView(page, "Name A–Z")
      await expect(header.getByRole("combobox", { name: "Project" })).toContainText("website")
      await expect(page.getByTestId("artifacts-group")).toHaveCount(1)
      await expect(page.getByRole("listbox")).toHaveCount(0)
      for (const name of ["View", "Open shared", "New artifact"])
        await expect(header.getByRole("button", { name, exact: true })).toBeVisible()
      await geometry(page)
      await accessible(page)
      await page.screenshot({
        path: info.outputPath(`artifacts-header-${width}-${colorScheme}.png`),
      })
    }
  }
})

test("New artifact reuses the native project picker and starts only its illustrative artifact agent", async ({
  page,
}, info) => {
  await page.goto("/app-demo/#/artifacts")
  await page.getByRole("button", { name: "New artifact", exact: true }).click()
  const dialog = page.getByTestId("new-artifact")
  await expect(dialog.getByRole("button", { name: "Create and start" })).toBeDisabled()
  await dialog.getByRole("textbox", { name: /^Name/ }).fill("Artifact browser acceptance")
  await dialog
    .getByRole("textbox", { name: "Describe it" })
    .fill("Draw the checkout states and their transitions.")
  const picker = dialog.getByTestId("project-picker")
  const select = picker.getByRole("combobox", { name: "Project" })
  await select.click()
  await page.getByRole("option", { name: /^website ·/ }).click()
  const bounds = await picker.evaluate((node) => {
    const heading = node.querySelector(".q-project-heading")?.getBoundingClientRect()
    const field = node.querySelector(".q-project-trigger")?.getBoundingClientRect()
    const choose = node.querySelector(".q-project-choose")?.getBoundingClientRect()
    return heading && field && choose
      ? {
          captionAbove: heading.bottom <= field.top,
          chooseRight: choose.left >= field.right,
          alignedCenters:
            Math.abs(choose.top + choose.height / 2 - (field.top + field.height / 2)) <= 1,
        }
      : null
  })
  expect(bounds).toEqual({ captionAbove: true, chooseRight: true, alignedCenters: true })
  await expect(dialog.getByRole("button", { name: "Choose folder…" })).toBeEnabled()
  for (const label of ["agent", "model", "effort"])
    await expect(dialog.getByRole("combobox", { name: `New artifact: ${label}` })).toBeVisible()
  await expect(dialog.getByTitle("The agent runs beside your artifact.")).toBeVisible()
  await geometry(page)
  await accessible(page)
  await page.screenshot({ path: info.outputPath("new-artifact-native.png") })
  await dialog.getByRole("button", { name: "Create and start" }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page).toHaveURL(/#\/artifact\/web\//)
  await expect(page.getByTestId("artifact-name")).toHaveText("Artifact browser acceptance")
})

test("external creation retains a selectable copied prompt and its one artifact", async ({
  page,
}, info) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (_text: string) => {} },
    })
  })
  await page.goto("/app-demo/#/artifacts")
  await page.getByRole("button", { name: "New artifact", exact: true }).click()
  const dialog = page.getByTestId("new-artifact")
  await dialog.getByRole("textbox", { name: /^Name/ }).fill("External artifact acceptance")
  await dialog
    .getByRole("textbox", { name: "Describe it" })
    .fill("Draw a concise payment decision diagram.")
  await dialog.getByRole("combobox", { name: "Project" }).click()
  await page.getByRole("option", { name: /^website ·/ }).click()
  await dialog.getByRole("radio", { name: "In my own agent", exact: true }).check()
  await expect(dialog.getByRole("combobox", { name: "New artifact: agent" })).toHaveCount(0)
  await dialog.getByRole("button", { name: "Create and copy" }).click()
  await expect(dialog.getByRole("button", { name: "Copied", exact: true })).toBeVisible()
  // The copied prompt shows in the shared hand-off: its box button re-copies it.
  const prompt = dialog.getByTestId("new-artifact-command")
  await expect(dialog.getByRole("button", { name: "Copy this prompt", exact: true })).toBeVisible()
  await expect(prompt).toContainText("Draw a concise payment decision diagram.")
  await expect(prompt).toContainText("External artifact acceptance")
  await expect(prompt).toContainText(
    ".qualitylayer/artifacts/external-artifact-acceptance/index.html",
  )
  await expect(dialog.getByRole("textbox", { name: /^Name/ })).toBeDisabled()
  await dialog.getByRole("button", { name: "Copied", exact: true }).click()
  await expect(dialog.getByRole("button", { name: "Copied", exact: true })).toBeVisible()
  await expect(dialog.getByRole("alert")).toHaveCount(0)
  // The shared hand-off's Copy button announces "Copied" in a status of its own; the dialog's hint is the other.
  await expect(dialog.getByRole("status").filter({ hasText: "same artifact" })).toHaveCount(1)
  await expect(page).toHaveURL(/#\/artifacts$/)
  await geometry(page)
  await accessible(page)
  await page.screenshot({ path: info.outputPath("new-artifact-external.png") })
  await dialog.getByRole("button", { name: "Done", exact: true }).click()
  await page
    .getByRole("searchbox", { name: "Find an artifact" })
    .fill("External artifact acceptance")
  await expect(page.locator(".lib-title", { hasText: "External artifact acceptance" })).toHaveCount(
    1,
  )
})
