// New task is a dialog centred over a dimmed page, as the App Model draws it, with an icon on each
// kind of task; Setup's cards and the right sidebar's tabs carry their icons too. Each runs in
// whatever window and theme the project gives it (desktop light, desktop dark, 1024 × 720).

import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"

async function openNewTask(page: Page) {
  await page.goto("/app-demo/")
  await page.waitForSelector(
    '[data-testid="sidebar"]:visible, [data-testid="interaction-topbar"]:visible',
  )
  const button = page.getByTestId("new-task-button")
  await button.click()
  await page.getByRole("menuitem", { name: /^Task/ }).click()
  const dialog = page.getByTestId("new-task")
  await expect(dialog).toBeVisible()
  return { dialog, button }
}

test("New task keeps the focus inside, closes a menu before itself, and gives the focus back to + New", async ({
  page,
}) => {
  const { dialog, button } = await openNewTask(page)
  // The request takes the focus as it opens.
  await expect(dialog.getByTestId("new-task-field")).toBeFocused()
  const inside = () =>
    page.evaluate(
      () =>
        document.querySelector('[data-testid="new-task"]')?.contains(document.activeElement) ??
        false,
    )
  for (let step = 0; step < 40; step++) {
    await page.keyboard.press("Tab")
    expect(await inside(), `Tab ${step + 1}`).toBe(true)
  }
  for (let step = 0; step < 40; step++) {
    await page.keyboard.press("Shift+Tab")
    expect(await inside(), `Shift+Tab ${step + 1}`).toBe(true)
  }
  // Escape closes the open menu first, and the dialog on the next press.
  await dialog.getByRole("combobox", { name: "New task: agent" }).click()
  await expect(page.getByRole("listbox")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("listbox")).toBeHidden()
  await expect(dialog).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
  await expect(button).toBeFocused()
  // A press on the dimmed page closes it too.
  // The + opens a Task or Chat menu; its Task item opens the dialog.
  await button.click()
  await page.getByRole("menuitem", { name: /^Task/ }).click()
  await expect(dialog).toBeVisible()
  await page.mouse.click(4, 4)
  await expect(dialog).toBeHidden()
})
