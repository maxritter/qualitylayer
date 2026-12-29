// After the approval the chat stays open (App Model: review-approved, the landing states), on the demo
// adapter: the header says the change is ready for a pull request and offers one, Mark as merged
// waits in the More menu, and once it landed the header offers a follow-up. With `?landing=changes` a
// commit came after the approval: View the change and Approve change, and the row under Needs you.

import type { Page } from "@playwright/test"
import { expect, openNavigation, test } from "./fixtures.ts"
import { openMoment, tooltipsSettled } from "./task-helpers.ts"

// Set QUALITYLAYER_SHOTS to a folder to keep the states as pictures; unset, nothing is written.
const SHOTS = process.env.QUALITYLAYER_SHOTS
const WIDTH = Number(process.env.QUALITYLAYER_SHOT_WIDTH) || 0
if (WIDTH > 0) test.use({ viewport: { width: WIDTH, height: 900 } })

async function approve(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Approve result", exact: true }).click()
}

const mark = async (page: Page) => {
  await page.getByTestId("task-more").click()
  // What the menu lacks is only known once it is open, and only then does Escape close it.
  await expect(page.getByRole("menu")).toBeVisible()
  return page.getByRole("menuitem", { name: "Mark as merged" })
}

test("approve leaves the task landing; Mark as merged lands it and offers a follow-up", async ({
  page,
}) => {
  await openMoment(page, "verify")
  await approve(page)
  const line = page.getByTestId("landing-line")
  // Agents never commit: the approved files wait for the pull request's commit.
  await expect(line).toHaveText("Approved. Ready for a pull request.")
  await expect(line).toHaveAttribute("title", /commit of your own counts too/)
  await expect(page.getByTestId("right-sidebar")).toContainText("Claude Code")
  await expect(page.getByRole("button", { name: "Create pull request" })).toBeVisible()
  // The conversation is not closed by the approval.
  await expect(page.getByText("This task is closed")).toHaveCount(0)
  await tooltipsSettled(page)
  if (SHOTS)
    await page.screenshot({
      path: `${SHOTS}/landing-${page.viewportSize()?.width}.png`,
    })

  await (await mark(page)).click()
  await expect(line).toHaveText("Marked as merged")
  await expect(await mark(page)).toHaveCount(0)
  await page.keyboard.press("Escape")
  await page.getByRole("button", { name: "Start a follow-up" }).click()
  await expect(page.getByTestId("new-task")).toBeVisible()
  await expect(page.getByTestId("new-task").getByRole("textbox").first()).toHaveValue(
    /^Follow-up to .* \(platform~demo\): $/,
  )
})

test("a commit after the approval waits for Approve change under Needs you", async ({ page }) => {
  await page.goto("/app-demo/?moment=verify&landing=changes#/task/demo")
  await expect(page.getByTestId("task-view")).toBeVisible()
  await approve(page)
  const line = page.getByTestId("landing-line")
  await expect(line).toHaveText("1 change since your approval")
  await expect(page.getByRole("button", { name: "Approve change" })).toBeVisible()
  await openNavigation(page)
  const row = page.getByTestId("task-item").filter({ hasText: "Usage-based billing" })
  await expect(row).toContainText("1 change since your approval")
  await tooltipsSettled(page)

  // What Approve change approves is what View the change shows: the commits and their patch.
  await page.getByRole("button", { name: "View the change" }).click()
  const dialog = page.getByRole("dialog", { name: "Changes since your approval" })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByTestId("landing-since")).toContainText("3f2a1c0")
  await expect(dialog).toContainText("src/usage/empty-state.tsx")
  // The picture is taken once the dialog's open transition finished, never half-faded.
  await expect(dialog).toHaveCSS("opacity", "1")
  if (SHOTS)
    await page.screenshot({
      path: `${SHOTS}/diff-${page.viewportSize()?.width}.png`,
    })
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)

  await page.getByRole("button", { name: "Approve change" }).click()
  await expect(line).toHaveText("Approved. Not merged yet.")
  await expect(page.getByRole("button", { name: "Approve change" })).toHaveCount(0)

  // Create pull request: the text large, what goes out in its place on a click, and one button through.
  await page.getByTestId("open-create-pr-sheet").click()
  const sheet = page.getByTestId("create-pr-sheet")
  await expect(sheet.getByTestId("cpr-read")).toContainText("usage")
  await sheet.getByTestId("cpr-edit").click()
  await sheet.getByRole("textbox", { name: "Title" }).fill("Bill by usage")
  await sheet.getByRole("button", { name: "Done editing" }).click()
  await sheet.getByTestId("cpr-show-commits").click()
  await expect(sheet.getByRole("region", { name: "Commits" })).toBeVisible()
  await sheet.getByTestId("push-and-create-pr").click()
  await expect(page.getByText("Pull request #412 created")).toBeVisible()
  await expect(sheet).toHaveCount(0)
})
