// Choosing places while a Library artifact is edited in the source demo (App Model artifact-feedback,
// "Select precisely"), at 1440 px: a click on a part that is not text chooses it and opens the comment
// field there with the part's path; a part of the path widens the place; Shift-click adds a numbered
// place; the comment stays on the page until Done, which sends it, and the place stays as a pin.

import { actualSize, commentHere, startEdit } from "../helpers/artifactView.ts"
import { pickPage } from "../helpers/pagePicker.ts"
import { accessible, expect, test } from "./fixtures.ts"

test("choose an element, widen it, add a place, keep the comment and send it with Done", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/app-demo/#/artifacts")
  await page.locator('.lib-title[data-lib="web:app-model"]').click()
  await expect(page.getByTestId("artifact-header")).toBeVisible()
  await actualSize(page)
  const frame = page.frameLocator("iframe.dg-frame")
  const plus = frame.locator("#plus")
  await expect(plus).toBeVisible()

  await page.getByTestId("artifact-edit").click()
  const done = page.getByTestId("edit-done")
  await expect(done).toHaveText("Done")

  // A click chooses the element; the page's own button does not count while the page is edited.
  const count = await frame.locator("#n").textContent()
  await plus.click()
  await expect(frame.locator("#n")).toHaveText(count as string)
  const field = page.getByTestId("quick-ask")
  await commentHere(page)
  const words = field.getByRole("textbox")
  await expect(words).toBeFocused()
  const path = field.getByRole("navigation", { name: "Path of the selected place" })
  await expect(path.locator("[aria-current=true]")).toBeVisible()
  await accessible(page)
  // The field never covers the place it is about.
  const overlaps = async () => {
    // Boxes of parts inside the frame come in the page's own coordinates.
    const [bar, chosen] = await Promise.all([field.boundingBox(), plus.boundingBox()])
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
  await words.fill("Make this calmer")
  const crumbs = path.getByRole("button")
  if ((await crumbs.count()) > 0) {
    const before = await path.locator("[aria-current=true]").textContent()
    await crumbs.last().click()
    await expect(path.locator("[aria-current=true]")).not.toHaveText(before as string)
  }
  await expect(words).toHaveValue("Make this calmer")

  // Shift-click adds a second, numbered place.
  await frame.locator("h1").click({ modifiers: ["Shift"] })
  await expect(field.locator(".qa-place-other")).toHaveCount(1)
  await expect(words).toHaveValue("Make this calmer")

  // The open words count already; saved, the comment waits on the page.
  await field.getByRole("button", { name: "Comment", exact: true }).click()
  await expect(field).toBeHidden()
  await expect(page.getByTestId("edit-count")).toHaveText("1 comment")
  await expect(done).toHaveText("Done and send")
  await done.click()
  await expect(done).toBeHidden()
  await plus.click()
  await expect(frame.locator("#n")).not.toHaveText(count as string)
})

test("Cancel asks before it drops a comment, and leaves the page as it was", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/app-demo/#/artifacts")
  await page.locator('.lib-title[data-lib="web:app-model"]').click()
  await actualSize(page)
  const frame = page.frameLocator("iframe.dg-frame")
  await startEdit(page)
  await frame.locator("#mode").click()
  await commentHere(page)
  await page.getByTestId("quick-ask").getByRole("textbox").fill("Say what the switch turns on")
  await page.getByRole("button", { name: "Cancel", exact: true }).click()
  await page.getByRole("button", { name: "Keep editing" }).click()
  await expect(page.getByTestId("edit-count")).toHaveText("1 comment")
  await page.getByRole("button", { name: "Cancel", exact: true }).click()
  await page.getByRole("button", { name: "Discard", exact: true }).click()
  await expect(page.getByTestId("edit-done")).toBeHidden()
  await expect(page.getByTestId("quick-ask")).toBeHidden()
})

test("another page opened while editing keeps the comment on its page, not sent", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/app-demo/#/artifacts")
  await page.locator('.lib-title[data-lib="web:app-model"]').click()
  await actualSize(page)
  await startEdit(page)
  await page.frameLocator("iframe.dg-frame").locator("#mode").click()
  await commentHere(page)
  await page.getByTestId("quick-ask").getByRole("textbox").fill("Say what the switch turns on")
  await pickPage(page, "Settings")
  await expect(page.getByTestId("edit-done")).toBeHidden()
  const bar = page.getByTestId("artifact-header")
  await expect(bar).not.toContainText("comment")
  await pickPage(page, "Home")
  await expect(bar).toContainText("1 comment")
  await expect(bar).toContainText("not sent")
})
