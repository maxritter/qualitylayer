// The artifact bar's view controls, driven the way a person does. Zoom, theme and device sit in the bar
// while the names fit, and fold into "More view options" (device first, then theme, then zoom) when they do
// not, so a check must work in either place.

import type { Locator, Page } from "@playwright/test"
import { webExpect as expect } from "./webExpect.ts"

const viewOptions = (page: Page): Locator => page.getByRole("button", { name: "More view options" })

/** Picks a radio item of the folded menu. */
async function inMenu(page: Page, name: string): Promise<void> {
  await viewOptions(page).click()
  await page.getByRole("menuitemradio", { name, exact: true }).click()
}

export async function chooseTheme(page: Page, theme: "Light" | "Dark"): Promise<void> {
  const direct = page.getByRole("group", { name: "Theme", exact: true }).getByRole("button", {
    name: theme,
    exact: true,
  })
  if ((await direct.count()) > 0) await direct.click()
  else await inMenu(page, theme)
}

export async function chooseDevice(page: Page, device: "Desktop" | "Phone"): Promise<void> {
  const direct = page.getByRole("group", { name: "Device", exact: true }).getByRole("button", {
    name: device,
    exact: true,
  })
  if ((await direct.count()) > 0) await direct.click()
  else await inMenu(page, device)
}

/** One zoom step in. */
export async function zoomIn(page: Page): Promise<void> {
  const direct = page.getByRole("button", { name: "Zoom in", exact: true })
  if ((await direct.count()) > 0) {
    await direct.click()
    return
  }
  await viewOptions(page).click()
  await page.getByRole("menuitem", { name: /^Zoom in/ }).click()
}

/** Fit the width; true when it went through the folded menu, which then gets the focus back. */
export async function fitWidth(page: Page): Promise<boolean> {
  const direct = page.getByTestId("artifact-zoom")
  if ((await direct.count()) > 0) {
    await direct.click()
    return false
  }
  await viewOptions(page).click()
  await page.getByRole("menuitemradio", { name: /^Fit the width/ }).click()
  await expect(page.getByRole("menu")).toBeHidden()
  return true
}
