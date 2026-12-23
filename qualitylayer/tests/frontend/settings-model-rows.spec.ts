// The Settings details the App Model draws and the real App now has: About's Disk use row,
// Sessions' pull-request sentence and the
// slice a working row is on, and the icon before each of those rows. In the real App on the demo, at
// 1440 and 1024 px wide, in both themes.

import type { Page } from "@playwright/test"
import { accessible, expect, geometry, test } from "./fixtures.ts"

/** No row's text or control spills out of the row, and the page does not scroll sideways. */
async function rowsFit(page: Page) {
  const spilled = await page.locator(".q-sr").evaluateAll((rows) =>
    rows.flatMap((row) => {
      const box = row.getBoundingClientRect()
      return [...row.querySelectorAll(".q-sr-n, .q-sr-d, .q-sr-c, .q-sr-c > *")]
        .filter((el) => {
          const rect = el.getBoundingClientRect()
          return rect.width > 0 && (rect.right > box.right + 1 || rect.left < box.left - 1)
        })
        .map(() => row.textContent?.slice(0, 40))
    }),
  )
  expect(spilled, "row content must stay inside its row").toEqual([])
  await geometry(page)
}

test("About lists Disk use with its icon, and Show in Finder asks the server to reveal the home", async ({
  page,
}) => {
  await page.goto("/app-demo/#/settings/about")
  const row = page.getByTestId("about-disk")
  await expect(row).toBeVisible()
  await expect(row).toContainText("412 MB in ~/.qualitylayer. Logs and run records are capped.")
  await expect(row.locator(".q-sr-i svg")).toHaveCount(1)
  for (const name of [
    "Check for updates",
    "Update channel",
    "Documentation",
    "Something wrong or a wish?",
  ]) {
    await expect(
      page.locator(".q-sr-n", { hasText: name }).first().locator(".q-sr-i svg"),
    ).toHaveCount(1)
  }
  await row.getByRole("button", { name: /^Show in/ }).click()
  await expect(row).not.toContainText("could not")
  const notes = page.getByTestId("about-new")
  await notes.scrollIntoViewIfNeeded()
  await expect(notes.getByTestId("release-notes")).toBeVisible()
  await expect(notes.getByRole("link", { name: "GitHub Releases" })).toHaveAttribute(
    "href",
    "https://github.com/maxritter/qualitylayer/releases",
  )
  await page.screenshot({ path: test.info().outputPath("about-release-notes.png") })
  await rowsFit(page)
  await accessible(page)
})

test("Sessions keeps each rule's hint to a line or two, and says which slice a working row is on", async ({
  page,
}) => {
  await page.goto("/app-demo/#/settings/sessions")
  await expect(page.getByTestId("session-rules")).toContainText(
    "A stopped agent keeps its conversation; Continue resumes it. Never while a question, approval, turn or helper is open.",
  )
  await expect(page.getByTestId("session-rules")).toContainText(
    "What happens to agents that are running.",
  )
  const states = page.getByTestId("session-row").locator(".q-se-state")
  // The step word and its place, not the sentence: "Implement 3/4".
  await expect(states).toHaveText(["Implement 3/4", "Implement 4/9", "Plan", "Verify"])
  await rowsFit(page)
  await accessible(page)
})
