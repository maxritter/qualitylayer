// The artifact bar keeps width and view settings together when the task needs the room.

import type { Page } from "@playwright/test"
import { webExpect as expect } from "./webExpect.ts"

/** The artifact's ⋯ menu; inside a task the menu holds the task's items too. */
export const artifactTools = (page: Page) =>
  page.locator('[data-testid="artifact-actions"], [data-testid="task-more"]')

/** Fit the width, whatever was chosen before. */
export async function fitWidth(page: Page): Promise<void> {
  const zoom = page.getByTestId("artifact-zoom")
  if ((await zoom.textContent()) !== "Fit") await zoom.click()
  await expect(zoom).toHaveText("Fit")
}

/**
 * Its own size, whatever was chosen before. Playwright's hit test does not follow a scaled frame, so a
 * click inside an artifact needs it at 100 %.
 */
export async function actualSize(page: Page): Promise<void> {
  await fitWidth(page)
  await page.getByTestId("artifact-zoom").click()
  await expect(page.getByTestId("artifact-canvas")).toHaveAttribute("data-scale", "1")
}

/** Opens the page for editing, or for comments alone, and waits until the page takes clicks for it. */
export async function startEdit(page: Page): Promise<void> {
  const door = page.getByTestId("artifact-edit")
  await expect(door).toBeEnabled()
  const words = (await door.textContent())?.includes("Edit") === true
  await door.click()
  await expect(page.getByTestId("edit-done")).toBeVisible()
  // The page hears it a moment later: a click before that is still the page's own.
  const frame = page.frameLocator("iframe.dg-frame")
  if (words) await expect(frame.locator("[data-ql-text]").first()).toBeAttached()
}

/**
 * The comment field for the part just clicked while editing: a text shows its tools first, with
 * "Tell the agent…" among them; any other part opens the field at once.
 */
export async function commentHere(page: Page): Promise<void> {
  const tell = page.getByRole("button", { name: /^Tell the agent/ })
  const field = page.getByTestId("quick-ask")
  await expect(tell.or(field).first()).toBeVisible()
  // The tools of the text clicked before may still stand there and go while they are clicked.
  await expect(async () => {
    if (!(await field.isVisible())) await tell.click({ timeout: 1000 })
    await expect(field).toBeVisible({ timeout: 1000 })
  }).toPass({ timeout: 30_000 })
}

/** The variations beside the page: the bar's switch once there is one, "Try a variation" before that. */
export async function showVariations(page: Page): Promise<void> {
  const shown = page.getByRole("radio", { name: /^Variations/ })
  await expect(artifactTools(page)).toBeVisible()
  await expect(page.getByTestId("artifact-zoom").or(shown).first()).toBeVisible()
  if (await shown.isVisible()) return shown.click()
  await artifactTools(page).click()
  const first = page.getByRole("menuitem", { name: "Try a variation" })
  await expect(first.or(shown).first()).toBeVisible()
  if (await first.isVisible()) return first.click()
  // The switch came while the menu opened: the menu lies over it.
  await page.keyboard.press("Escape")
  await shown.click()
}
