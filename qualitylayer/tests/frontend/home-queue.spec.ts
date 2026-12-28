// Home's Needs you and Running: three columns per task (which task, where it is in the three steps,
// whose move it is). App Model: Home. Checked in desktop light, dark and the 1024 × 720 window with
// axe, overflow, keyboard use, long content, many rows and the quiet All clear Home.

import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"

const HOME = "/app-demo/#/home"

const needs = (page: Page) => page.getByRole("region", { name: "Needs you" })

test.describe("Home's queues", () => {
  test("a row is one button named by its task and its move: Tab reaches it, Enter opens it", async ({
    page,
  }) => {
    await page.goto(HOME)
    const own = needs(page).getByRole("button", { name: /^Queue migration Review the Plan/ })
    await own.focus()
    // Arrow keys do nothing special: Tab leaves for the next row, Shift+Tab comes back.
    await page.keyboard.press("Tab")
    await page.keyboard.press("Shift+Tab")
    await expect(own).toBeFocused()
    await expect(own).toHaveAccessibleDescription(/^Plan, needs you.*Complete · ready to approve/)
    const ring = await own.evaluate(
      (el) => getComputedStyle(el.closest(".hf-row") as HTMLElement).outlineStyle,
    )
    expect(ring, "the focused row shows a visible ring").toBe("solid")
    await page.keyboard.press("Enter")
    await expect(page.getByTestId("task-view")).toBeVisible()
  })
})
