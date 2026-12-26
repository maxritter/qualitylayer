// Annotate's select mode on a Library artifact in the source demo (App Model artifact-feedback,
// "Select precisely" and "Ask at the place"), at 1440 px: Feedback on, a click chooses the element and
// opens the quick field under it with the element's path; a part of the path widens the place;
// Shift-click adds a numbered place; Escape clears the places, a second Escape leaves Feedback; the
// words sent with no agent running wait in the agent's panel, and the place stays as a pin.

import type { Page } from "@playwright/test"
import { accessible, expect, test } from "./fixtures.ts"

/** Playwright's hit test does not follow a scaled frame: the artifact is looked at at 100 %. */
async function actualSize(page: Page) {
  const canvas = page.getByTestId("artifact-canvas")
  await canvas.focus()
  await expect
    .poll(
      async () => {
        const scale = await canvas.getAttribute("data-scale")
        if (scale !== "1") await page.keyboard.press(Number(scale) > 1 ? "-" : "+")
        return scale
      },
      { timeout: 15_000, intervals: [100, 150, 250] },
    )
    .toBe("1")
}

test("select an element, widen it, add a place, clear and leave, then send", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/app-demo/#/artifacts")
  await page.locator('.lib-title[data-lib="web:app-model"]').click()
  await expect(page.getByTestId("artifact-header")).toBeVisible()
  await actualSize(page)
  const frame = page.frameLocator("iframe.dg-frame")
  await expect(frame.locator("#plus")).toBeVisible()

  const feedback = page.getByTestId("artifact-feedback")
  await feedback.click()
  await expect(feedback).toHaveAttribute("aria-pressed", "true")
  await expect(page.getByTestId("artifact-feedback-hint")).toContainText(
    "Click an element or drag an area",
  )

  // A click chooses the element; the page's own button does not count while Feedback is on.
  const count = await frame.locator("#n").textContent()
  await frame.locator("#plus").click()
  await expect(frame.locator("#n")).toHaveText(count as string)
  const field = page.getByTestId("quick-ask")
  await expect(field).toBeVisible()
  const path = field.getByRole("navigation", { name: "Path of the selected place" })
  await expect(path.locator("[aria-current=true]")).toBeVisible()
  await expect(field.getByRole("textbox")).toBeFocused()
  await expect(page.getByTestId("artifact-feedback-hint")).toContainText("Shift-click adds a place")
  await accessible(page)
  // The field never covers the place it is about.
  const overlaps = async () => {
    // Boxes of parts inside the frame come in the page's own coordinates.
    const [bar, chosen] = await Promise.all([
      field.boundingBox(),
      frame.locator("#plus").boundingBox(),
    ])
    if (!bar || !chosen) return true
    return !(
      bar.x + bar.width <= chosen.x ||
      chosen.x + chosen.width <= bar.x ||
      bar.y + bar.height <= chosen.y ||
      chosen.y + chosen.height <= bar.y
    )
  }
  expect(await overlaps()).toBe(false)

  // A part of the path widens the place to it; the words typed so far stay.
  await field.getByRole("textbox").fill("Make this calmer")
  const crumbs = path.getByRole("button")
  if ((await crumbs.count()) > 0) {
    const before = await path.locator("[aria-current=true]").textContent()
    await crumbs.last().click()
    await expect(path.locator("[aria-current=true]")).not.toHaveText(before as string)
  }
  await expect(field.getByRole("textbox")).toHaveValue("Make this calmer")

  // Shift-click adds a second, numbered place.
  await frame.locator("h1").click({ modifiers: ["Shift"] })
  await expect(field.locator(".qa-place-other")).toHaveCount(1)
  await expect(page.getByTestId("artifact-feedback-hint")).toContainText("2 places")
  await expect(field.getByRole("textbox")).toHaveValue("Make this calmer")

  // Escape clears the places and closes the field; Feedback stays on. A second Escape leaves it.
  await page.keyboard.press("Escape")
  await expect(field).toBeHidden()
  await expect(feedback).toHaveAttribute("aria-pressed", "true")
  await expect(page.getByTestId("artifact-feedback-hint")).toContainText(
    "Click an element or drag an area",
  )
  await page.keyboard.press("Escape")
  await expect(feedback).toHaveAttribute("aria-pressed", "false")
  await frame.locator("#plus").click()
  await expect(frame.locator("#n")).not.toHaveText(count as string)

  // The words closed with Escape come back with the next mark.
  await feedback.click()
  await frame.locator("#mode").click()
  await expect(field).toBeVisible()
  await expect(field.getByRole("textbox")).toHaveValue("Make this calmer")
  // Send: with no agent running, the field names the agent it starts (agent · model · effort), and
  // Send starts it with the words in one step; Feedback leaves.
  await expect(field.getByRole("button", { name: /Claude Code/ })).toBeVisible()
  await field.getByRole("textbox").fill("Say what the switch turns on")
  await page.keyboard.press("Enter")
  await expect(feedback).toHaveAttribute("aria-pressed", "false")
  await expect(page.getByTestId("quick-ask-status")).toContainText("Claude Code")
})
