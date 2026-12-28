// The task after the approval, and the places that say what the pull request holds (App Model: pr-open,
// pr-threads, pr-merged), in the browser on the demo adapter: the header's one line with Open on GitHub,
// the list of its checks and comments with the ones held from someone who cannot write to the
// repository, the Your turn card with the failing check, the command and Leave them for now, the track's
// Verify label, and Home's and the sidebar's rows for it. An approved task nobody has to act on is filed
// with the shipped ones, its pull request open or not (Max, 10 November 2026).

import type { Page } from "@playwright/test"
import { expect, geometry, openNavigation, test } from "./fixtures.ts"
import { goToStep, openFiles, openMoment, openTaskAction } from "./task-helpers.ts"

const SLUG = "usage-based-billing"
const LIST = "[data-testid=pull-request-top] [data-testid=stage-list]"
const TURN = "[data-testid=pull-request-turn]"

async function showCost(page: Page) {
  const opener = await openTaskAction(page, /^What it cost/)
  await expect(page.getByTestId("cost-headline")).toContainText("$98.30")
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(opener).toBeFocused()
}

async function openReview(page: Page, moment: string) {
  await openMoment(page, moment)
  await goToStep(page, /^Verify/)
  await expect(page.getByTestId("landing-line")).toBeVisible()
}

/** Nothing of a card is wider than its own box. */
async function contained(page: Page, selector: string) {
  const wide = await page.locator(selector).evaluate((el) => el.scrollWidth - el.clientWidth)
  expect(wide, `${selector} must not scroll sideways`).toBeLessThanOrEqual(1)
}

/** The demo task's row in the sidebar, where the sidebar is on the page. */
async function sidebarRow(page: Page) {
  await openNavigation(page)
  return page.getByTestId("task-item").filter({ hasText: "Usage-based billing" })
}

test.describe("pr-open: approved, checks running", () => {
  test("the header says where the request stands; its checks are closed rows, running ones first", async ({
    page,
  }) => {
    await openReview(page, "pr-open")
    await expect(page.getByTestId("landing-line")).toHaveText("Pull request #412 · checks running")
    await expect(page.getByTestId("open-pull-request")).toHaveAttribute(
      "href",
      "https://github.com/acme/platform/pull/412",
    )
    await expect(page.locator(TURN)).toHaveCount(0)
    const rows = page.locator(LIST).getByTestId("stage-item")
    await expect(rows).toHaveCount(4)
    await expect(rows.nth(0)).toContainText("CI · macOS")
    await expect(rows.nth(0)).toContainText("running")
    await expect(rows.nth(2)).toContainText("CI · Linux")
    await expect(rows.nth(2)).toHaveAttribute("data-state", "done")
    await geometry(page)
    await contained(page, LIST)
    await showCost(page)
  })
})

test.describe("pr-threads: a failing check waits on you, a thread is held", () => {
  test("the Your turn card names the failing check, what the run says, and the command", async ({
    page,
  }) => {
    await openReview(page, "pr-threads")
    const turn = page.locator(TURN)
    await expect(turn).toBeVisible()
    await expect(turn.getByRole("heading", { level: 2 })).toHaveText("1 failing check waits on you")
    const said = turn.getByRole("list", { name: "What waits on you" }).getByRole("listitem")
    await expect(said).toHaveCount(1)
    await expect(said.nth(0)).toContainText("CI · macOS shard 2")
    // What the run itself says, not a general sentence.
    await expect(said.nth(0)).toContainText(
      "1 test in tests/aggregator/late-event.test.ts: a window closed at midnight UTC was written twice",
    )
    await expect(said.nth(0).getByRole("link", { name: "Read the log" })).toBeVisible()
    // The held thread is not the agent's to answer, so it does not wait here.
    await expect(turn).not.toContainText("0xmallory")
    await expect(turn.getByTestId("review-command")).toContainText(
      `Using QualityLayer, continue verification of task ${SLUG}`,
    )
    await expect(turn.getByRole("button", { name: "Copy" })).toBeVisible()
    await expect(turn.getByRole("button", { name: "Leave them for now" })).toBeVisible()
    // No fix is ready: nothing to push.
    await expect(turn.getByRole("button", { name: "Push the fix" })).toHaveCount(0)
    await geometry(page)
    await contained(page, TURN)
  })

  test("Leave them for now quiets the card from the keyboard; the list stays", async ({ page }) => {
    await openReview(page, "pr-threads")
    const leave = page.getByRole("button", { name: "Leave them for now" })
    await leave.focus()
    await expect(leave).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(page.locator(TURN)).toHaveCount(0)
    await expect(page.locator(LIST)).toBeVisible()
    // Nothing waits any more, so the task is filed with the shipped ones.
    const row = await sidebarRow(page)
    await expect(row).toHaveAttribute("data-group", "shipped")
    await geometry(page)
  })
})

test.describe("pr-merged: the task is closed", () => {
  test("the header says where it went and offers a follow-up; the list is gone", async ({
    page,
  }) => {
    await openReview(page, "pr-merged")
    await expect(page.getByTestId("landing-line")).toHaveText("Merged into main")
    await expect(page.getByRole("button", { name: "Start a follow-up" })).toBeVisible()
    await expect(page.locator(TURN)).toHaveCount(0)
    await expect(page.locator(LIST)).toHaveCount(0)
    await expect(page.getByTestId("task-branch")).toHaveCount(0)
    const files = await openFiles(page)
    await expect(files.getByTestId("card-branch")).toHaveText("feat/usage-billing")
    await files.getByTestId("changes-line").click()
    const code = page.getByTestId("review-workspace")
    await expect(code).toBeVisible()
    await goToStep(page, /^Verify/)
    await expect(code).toBeHidden()
    await geometry(page)
    await showCost(page)
  })
})
