import { accessible, expect, geometry, test } from "./fixtures.ts"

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
