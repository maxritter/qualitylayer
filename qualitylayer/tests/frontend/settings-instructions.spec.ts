import { accessible, expect, geometry, test } from "./fixtures.ts"

// Settings › Workflow › Your instructions: the row, and the editor sheet it opens. The four
// projects run it at desktop and phone width, light and dark.

const TEXT = [
  "## Never",
  "- never push to main <script>window.__pwn = 1</script>",
  '- <img src=x onerror="window.__pwn = 1">',
  "- [the docs](https://example.com/docs)",
].join("\n")

// The whole Workflow page outgrew 900 px with other work's sections (Agents, Notifications); this
// task's share is one row, which sits in the first window under Level.
test("at 1440 by 900 the instructions row is one row inside the first window", async ({
  page,
}, info) => {
  test.skip(!info.project.name.startsWith("desktop"), "the height budget is the desktop window's")
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/app-demo/#/settings/workflow")
  const row = page.getByTestId("instructions-row")
  await expect(row).toBeVisible()
  const box = await row.boundingBox()
  expect(box).not.toBeNull()
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(900)
  // One Settings row: the icon and name, and a hint of at most two lines (84 px).
  expect(box?.height ?? 0).toBeLessThanOrEqual(88)
  await geometry(page)
})

test("the sheet opens from the keyboard, previews sanitised text, saves and gives focus back", async ({
  page,
}) => {
  await page.goto("/app-demo/#/settings/workflow")
  const row = page.getByTestId("instructions-row")
  await expect(row.getByText("Your instructions", { exact: true })).toBeVisible()
  await expect(row.getByText(/None yet/)).toBeVisible()
  await geometry(page)
  await accessible(page)

  const edit = row.getByRole("button", { name: "Edit" })
  await expect(edit).toBeEnabled()
  await edit.focus()
  await page.keyboard.press("Enter")
  const dialog = page.getByRole("dialog", { name: "Your instructions" })
  await expect(dialog).toBeVisible()
  await dialog.getByRole("button", { name: "Start from an outline" }).click()
  const field = dialog.getByRole("textbox", { name: "Instructions" })
  await expect(field).toBeFocused()
  await expect(field).toHaveValue(/^## Coding standards\n- \n/)
  await field.fill(TEXT)
  await expect(dialog.getByTestId("instructions-count")).toContainText("of 12,000 characters")

  // The preview shows the headings and lists; nothing in the text runs, and a link goes nowhere.
  await dialog.getByRole("radio", { name: "Preview" }).click()
  const preview = dialog.getByTestId("instructions-preview")
  await expect(preview.getByRole("heading", { name: "Never" })).toBeVisible()
  await expect(preview.getByRole("listitem")).toHaveCount(3)
  await expect(preview.locator("script, img, [onerror]")).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { __pwn?: number }).__pwn)).toBeUndefined()
  const before = page.url()
  await expect(preview.locator("a[href]")).toHaveCount(0)
  await preview.getByText("the docs").click()
  expect(page.url()).toBe(before)
  await expect(dialog).toBeVisible()
  await geometry(page)
  await accessible(page)

  // Over the cap, Save is off and the count says why.
  await dialog.getByRole("radio", { name: "Write" }).click()
  await field.fill("x".repeat(12_001))
  await expect(dialog.getByTestId("instructions-count")).toContainText("shorten by 1 to save")
  await expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled()
  await field.fill(TEXT)

  // Escape with changes asks first; Keep editing returns to the text.
  await page.keyboard.press("Escape")
  await expect(dialog.getByText("Discard your changes?")).toBeVisible()
  await dialog.getByRole("button", { name: "Keep editing" }).click()
  await expect(field).toHaveValue(TEXT)

  await dialog.getByRole("button", { name: "Save" }).click()
  await expect(dialog.getByRole("status")).toHaveText("Saved")
  await expect(row.getByText(/4 lines · saved today at/)).toBeVisible()

  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
  await expect(edit).toBeFocused()
})
