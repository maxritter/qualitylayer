import { accessible, expect, geometry, test } from "./fixtures.ts"

test("terminal appearance controls keep the session mounted and restore keyboard focus", async ({
  page,
}) => {
  await page.goto("/app-demo/?moment=now&run=running#/task/demo")
  const dock = page.getByTestId("agent-window")
  const button = page.getByRole("button", { name: "Agent controls", exact: true })
  await button.click()
  await page.getByRole("menuitem", { name: "Appearance…", exact: true }).click()
  await expect(page.getByRole("menu")).toHaveCount(0)
  const panel = dock.getByRole("region", { name: "Appearance", exact: true })
  await panel.getByRole("button", { name: "Increase font size" }).click()
  await expect(panel.getByText("14 px")).toBeVisible()
  const font = panel.getByRole("textbox", { name: "Font", exact: true })
  await font.fill("Menlo")
  await font.press("Enter")
  await panel.getByRole("combobox", { name: "Line spacing" }).click()
  await page.getByRole("option", { name: "Relaxed", exact: true }).click()
  await panel.getByRole("combobox", { name: "Colours" }).click()
  await page.getByRole("option", { name: "Dark", exact: true }).click()
  await geometry(page)
  await accessible(page)
  await panel.getByRole("combobox", { name: "Colours" }).press("Escape")
  await expect(panel).toHaveCount(0)
  await expect(button).toBeFocused()
  await button.click()
  await page.getByRole("menuitem", { name: "Appearance…", exact: true }).click()
  await expect(page.getByRole("menu")).toHaveCount(0)
  await expect(panel.getByText("14 px")).toBeVisible()
  await expect(font).toHaveValue("Menlo")
  await panel.getByRole("button", { name: "Reset appearance" }).click()
  await expect(panel.getByText("13 px")).toBeVisible()
  await expect(font).toHaveValue("")
  await expect(panel.getByRole("combobox", { name: "Colours" })).toHaveText("Follow the App")
  await page.screenshot({ path: test.info().outputPath("terminal-appearance.png"), fullPage: true })
})

test("a stopped session says what is kept and how to go on", async ({ page }) => {
  await page.goto("/app-demo/?moment=now&run=stopped#/task/demo")
  await expect(page.getByTestId("agent-window")).toBeHidden()
  const recovery = page.locator(".q-task-agent-empty")
  await expect(recovery).toContainText("Codex stopped")
  await expect(recovery).toContainText("Your task, draft and current work are kept.")
  for (const name of [
    "Continue previous session",
    "Continue in another agent…",
    "Read previous conversation",
  ])
    await expect(recovery.getByRole("button", { name, exact: true })).toBeVisible()
  await expect(page.locator("[data-terminal-surface]").filter({ visible: true })).toHaveCount(0)
  await geometry(page)
  await accessible(page)
})
