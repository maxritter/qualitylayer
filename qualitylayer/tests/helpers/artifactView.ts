// The artifact bar's view controls, driven the way a person does: zoom and theme always stand in the bar,
// the phone's width is in its ⋯ menu.

import type { Page } from "@playwright/test"
import { webExpect as expect } from "./webExpect.ts"

/** The artifact's ⋯ menu; inside a task the menu holds the task's items too. */
export const artifactTools = (page: Page) =>
  page.locator('[data-testid="artifact-actions"], [data-testid="task-more"]')

const themeTool = (page: Page) => page.getByTestId("artifact-theme")

export async function chooseTheme(page: Page, theme: "Light" | "Dark"): Promise<void> {
  const now = `${theme} page.`
  if ((await themeTool(page).getAttribute("aria-label"))?.startsWith(now)) return
  await themeTool(page).click()
  await expect(themeTool(page)).toHaveAttribute("aria-label", new RegExp(`^${theme} page`))
}

export async function chooseDevice(page: Page, device: "Desktop" | "Phone"): Promise<void> {
  await artifactTools(page).click()
  await page.getByRole("menuitem", { name: `Show it at ${device.toLowerCase()} width` }).click()
  await expect(page.getByRole("menu")).toBeHidden()
}

/** One zoom step in. */
export const zoomIn = (page: Page): Promise<void> =>
  page.getByRole("button", { name: "Zoom in", exact: true }).click()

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
  if (!(await field.isVisible())) await tell.click()
  await expect(field).toBeVisible()
}

/** The variations beside the page: the bar's switch once there is one, "Try a variation" before that. */
export async function showVariations(page: Page): Promise<void> {
  const shown = page.getByRole("radio", { name: /^Variations/ })
  await expect(artifactTools(page)).toBeVisible()
  await expect(page.getByTestId("artifact-zoom").or(shown).first()).toBeVisible()
  if (await shown.isVisible()) return shown.click()
  await artifactTools(page).click()
  await page.getByRole("menuitem", { name: "Try a variation" }).or(shown).first().click()
}
