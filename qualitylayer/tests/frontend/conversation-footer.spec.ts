import type { Page } from "@playwright/test"
import { accessible, expect, test } from "./fixtures.ts"

const demo = (agent: string) =>
  `/app-demo/?moment=now&run=plan-ready&native-agent=${agent}#/task/demo`

/** The Agent sidebar at a chosen width. */
async function sidebarAt(page: Page, width: number) {
  const handle = page.getByRole("separator", { name: "Resize sidebar width", exact: true })
  await handle.focus()
  for (let step = 0; step < 60; step++) {
    const now = Number(await handle.getAttribute("aria-valuenow"))
    if (now === width) return
    await page.keyboard.press(now < width ? "ArrowLeft" : "ArrowRight")
  }
  expect(Number(await handle.getAttribute("aria-valuenow")), "the sidebar reached its width").toBe(
    width,
  )
}

const width = 1024
const height = 720

test("Antigravity applies effort and model changes from the session sheet", async ({
  page,
}, info) => {
  await page.setViewportSize({ width, height })
  await page.goto(demo("antigravity").replace("#/", "&session-settings=ready#/"))
  const footer = page.locator(".cv-session-meta")
  const effort = footer.getByRole("button", { name: /^Effort .* change$/ })
  await expect(effort).toHaveAccessibleName("Effort High · change")
  await sidebarAt(page, 520)
  await effort.click()
  const sheet = page.getByRole("dialog", { name: "Session settings", exact: true })
  const group = sheet.getByRole("radiogroup", { name: "Session effort" })
  const high = group.getByRole("radio", { name: "High", exact: true })
  const medium = group.getByRole("radio", { name: "Medium", exact: true })
  const neon = sheet.getByRole("radio", { name: "Gemini 4 Neon", exact: true })
  await expect(sheet.locator('[data-settings-section="effort"]')).toBeFocused()
  await expect(neon).toHaveAttribute("aria-checked", "true")
  await expect(high).toHaveAttribute("aria-checked", "true")
  await high.focus()
  await page.keyboard.press("ArrowLeft")
  await expect(medium).toHaveAttribute("aria-checked", "true")
  await expect(neon).toHaveAttribute("aria-checked", "true")
  await sheet.getByRole("button", { name: "Apply changes", exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(effort).toHaveAccessibleName("Effort Medium · change")
  const model = footer.getByRole("button", { name: /^Model .* change$/ })
  await expect(model).toHaveAccessibleName("Model Gemini 4 Neon · change")
  await effort.click()
  await expect(medium).toHaveAttribute("aria-checked", "true")
  await expect(neon).toHaveAttribute("aria-checked", "true")
  await page.keyboard.press("Escape")
  await expect(effort).toBeFocused()

  await model.click()
  await expect(sheet.locator('[data-settings-section="model"]')).toBeFocused()
  const extraHigh = group.getByRole("radio", { name: "Extra high", exact: true })
  await extraHigh.click()
  await expect(extraHigh).toHaveAttribute("aria-checked", "true")
  await page.screenshot({
    path: info.outputPath(`antigravity-session-${width}.png`),
    animations: "disabled",
  })
  await sheet.getByRole("radio", { name: "Gemini 4 Carbon", exact: true }).click()
  await expect(high).toHaveAttribute("aria-checked", "true")
  await expect(extraHigh).toHaveCount(0)
  await sheet.getByRole("radio", { name: "Orchestrator (Neon)", exact: true }).click()
  await expect(group).toHaveCount(0)
  await sheet.getByRole("button", { name: "Apply changes", exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(effort).toHaveCount(0)
  await expect(model).toHaveAccessibleName("Model Orchestrator (Neon) · change")
})

test("the sheet opens above the row with Apply in view, and Escape returns to the chip", async ({
  page,
}, info) => {
  await page.setViewportSize({ width, height })
  await page.goto(demo("claude-code"))
  await expect(page.getByRole("log", { name: "Claude Code conversation" })).toBeVisible()
  await sidebarAt(page, 520)
  const chip = page.getByRole("button", { name: /^Permissions .* change$/ })
  await chip.click()
  const sheet = page.getByRole("dialog", { name: "Session settings", exact: true })
  await expect(sheet).toBeVisible()
  await expect(sheet.getByRole("radiogroup", { name: "Session model" })).toBeVisible()
  await expect(sheet.getByRole("radiogroup", { name: "Session permissions" })).toBeVisible()
  await expect(sheet.getByRole("button", { name: "Apply changes" })).toBeInViewport()
  const box = await sheet.boundingBox()
  const bar = await page.locator(".cv-session-meta").boundingBox()
  expect(box && bar && box.y + box.height).toBeLessThanOrEqual((bar?.y ?? 0) + 1)
  expect(box?.y).toBeGreaterThanOrEqual(0)
  // Bypass asks first.
  await sheet.getByRole("radio", { name: /Bypass/ }).click()
  await expect(sheet.getByText("QualityLayer’s Plan and final approvals still apply")).toBeVisible()
  await accessible(page)
  await page.screenshot({ path: info.outputPath(`sheet-${width}.png`), animations: "disabled" })
  await sheet.getByRole("button", { name: "Cancel" }).click()
  await page.keyboard.press("Escape")
  await expect(sheet).toHaveCount(0)
  await expect(chip).toBeFocused()
})
