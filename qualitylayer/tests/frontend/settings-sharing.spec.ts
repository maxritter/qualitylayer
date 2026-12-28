// Settings › Sharing in the source demo: the key, the list with 3 and 300 links, and what a deletion
// that fails, waits or takes longer says, at every desktop width and from the keyboard.

import type { Page } from "@playwright/test"
import { accessible, expect, test } from "./fixtures.ts"

async function open(page: Page, state: string) {
  await page.goto(`/app-demo/?${state}#/settings/sharing`)
  const tab = page.getByTestId("sharing-settings")
  await expect(tab.getByTestId("ship-key")).not.toContainText("Looking")
  return tab
}

/** Nothing in the page is wider than its place. */
async function fits(page: Page) {
  const wide = await page
    .getByTestId("sharing-settings")
    .evaluate((root) =>
      [...root.querySelectorAll(".q-sg, .q-sr, .sh-tools")]
        .filter((part) => part.scrollWidth > part.clientWidth + 1)
        .map((part) => part.outerHTML.slice(0, 90)),
    )
  expect(wide).toEqual([])
}

test("without a key the links are there, and a refused key leaves the field open", async ({
  page,
}) => {
  const tab = await open(page, "sharing-says=none")
  await expect(tab.getByText("3 online")).toBeVisible()
  await accessible(page)
  await tab.getByRole("button", { name: "Enter key…" }).click()
  await expect(tab.getByLabel("ShipStatic key")).toBeFocused()
  await page.keyboard.type("not-a-key")
  await page.keyboard.press("Enter")
  await expect(tab.getByRole("alert")).toContainText("does not accept this key")
  await accessible(page)
  await tab.getByLabel("ShipStatic key").fill("ship-0123456789beef")
  await tab.getByRole("button", { name: "Save" }).click()
  await expect(tab.getByText("ShipStatic accepts it")).toBeVisible()
  await expect(tab.getByTestId("ship-key")).toContainText("beef")
})

test("300 links: found, filtered in one click, selected and deleted with what is left told", async ({
  page,
}) => {
  for (const width of [1024, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    const tab = await open(page, `width=${width}&sharing=key-300&sharing-says=some`)
    const rows = tab.getByTestId("shared-link")
    await expect(rows).toHaveCount(10)
    await fits(page)
    await accessible(page)
    await tab.getByRole("searchbox", { name: "Find a link" }).fill("passkey resellers")
    await expect(rows.first()).toContainText("Sign-in with a passkey for resellers")
    await tab.getByRole("button", { name: "Clear search" }).click()
    await tab.getByRole("button", { name: /open to anyone, no end/ }).click()
    await tab.getByRole("button", { name: "Select" }).click()
    for (const at of [0, 1, 2]) await rows.nth(at).getByRole("checkbox").click()
    await fits(page)
    await accessible(page)
    await tab.getByRole("button", { name: "Delete 3 links" }).click()
    await expect(tab.getByRole("button", { name: "Keep" })).toBeFocused()
    await tab.getByRole("button", { name: "Delete 3", exact: true }).click()
    await expect(tab.getByText("2 deleted, 1 still works.")).toBeVisible()
    await fits(page)
  }
})

test("a rate limit ends the run and says when to go on; a slow deletion stays in sight", async ({
  page,
}) => {
  const tab = await open(page, "sharing=key-300&sharing-says=busy")
  await tab.getByRole("button", { name: "Select" }).click()
  await tab.getByTestId("links-selection").getByRole("checkbox").click()
  await expect(tab.getByTestId("links-selection")).toContainText("on other pages")
  await tab.getByRole("button", { name: /^Delete \d+ links$/ }).click()
  await tab.getByRole("button", { name: /^Delete \d+$/ }).click()
  await expect(tab.getByTestId("links-selection")).toContainText("Try again in 2 minutes")
  const slow = await open(page, "sharing=key-3&sharing-says=slow")
  await slow.getByRole("button", { name: "Delete link" }).click()
  await slow.getByRole("button", { name: "Only the newest" }).click()
  await expect(slow.getByText("Deleting. It may still open for a few minutes")).toBeVisible()
  await fits(page)
})
