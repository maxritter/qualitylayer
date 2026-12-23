// The task after the approval, and the places that say what the pull request holds (App Model: pr-open,
// pr-threads, pr-merged), in the browser on the demo adapter: the header's one line with Open on GitHub,
// the list of its checks and comments with the ones held from someone who cannot write to the
// repository, the Your turn card with the failing check, the command and Leave them for now, the track's
// Verify label, and Home's and the sidebar's rows for it. An approved task nobody has to act on is filed
// with the shipped ones, its pull request open or not (Max, 10 November 2026).

import type { Page } from "@playwright/test"
import { accessible, expect, geometry, openNavigation, test } from "./fixtures.ts"
import {
  accessibleWithin,
  animationsSettled,
  goToStep,
  openFiles,
  openMoment,
  openTaskAction,
  tooltipsSettled,
} from "./task-helpers.ts"

const SLUG = "usage-based-billing"
const LIST = "[data-testid=pull-request-top] [data-testid=stage-list]"
const TURN = "[data-testid=pull-request-turn]"

async function showCost(page: Page) {
  const opener = await openTaskAction(page, "Cost", "What it cost")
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

  test("the track says Verify is approved with its pull request open, not running", async ({
    page,
  }) => {
    await openReview(page, "pr-open")
    const tab = page
      .getByRole("navigation", { name: /task.s steps/i })
      .getByRole("button", { name: /^Verify/ })
    await expect(tab).toContainText("pull request open")
    await expect(tab).toHaveAttribute("title", "Approved · pull request #412 open")
    await expect(tab.locator("[data-who]")).toHaveAttribute("data-who", "done")
    await geometry(page)
  })

  test("the sidebar files the task with the shipped ones, with the pull request's words", async ({
    page,
  }) => {
    await openReview(page, "pr-open")
    const row = await sidebarRow(page)
    await expect(row).toHaveAttribute("data-group", "shipped")
    await expect(row.getByTestId("task-item-sub")).toContainText(
      "Pull request · open · checks running",
    )
  })

  test("accessible, light and dark", async ({ page }) => {
    await openReview(page, "pr-open")
    await animationsSettled(page)
    await tooltipsSettled(page)
    await accessible(page)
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

  test("the list puts the failed check first and holds what an outsider wrote", async ({
    page,
  }) => {
    await openReview(page, "pr-threads")
    const rows = page.locator(LIST).getByTestId("stage-item")
    await expect(rows.first()).toContainText("CI · macOS shard 2")
    await expect(rows.first()).toContainText("Failed")
    // A thread from someone who cannot write to the repository is held from the agent, until the
    // person hands it over.
    const held = rows.filter({ hasText: /dedupe\.ts:12/ })
    await expect(held).toContainText("held for you")
    await held.getByRole("button").first().click()
    await expect(held).toContainText("0xmallory cannot write to this repository")
    await expect(held.getByRole("link", { name: "Open the line" })).toHaveAttribute(
      "href",
      "https://github.com/acme/platform/pull/412#discussion_r12",
    )
    await expect(held.getByRole("button", { name: "Hand to agent" })).toBeVisible()
    // A comment outside the threads is held the same way; handed over, it leaves the list.
    const remark = rows.filter({ hasText: "kit-lowe commented" })
    await remark.getByRole("button").first().click()
    await expect(remark.getByRole("link", { name: "Open the comment" })).toBeVisible()
    await remark.getByRole("button", { name: "Hand to agent" }).click()
    await expect(remark).toHaveCount(0)
    await expect(held).toHaveCount(1)
    await geometry(page)
    await contained(page, LIST)
  })

  test("the cards' links are reached with Tab, in the order they read, and each says where it goes", async ({
    page,
  }) => {
    await openReview(page, "pr-threads")
    const turn = page.locator(TURN)
    const log = turn.getByRole("link", { name: "Read the log" })
    await expect(log).toHaveAttribute("href", "https://github.com/acme/platform/pull/412/checks")
    await log.focus()
    await expect(log).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(turn.getByRole("button", { name: "Copy" })).toBeFocused()
    await log.focus()
    // Number keys pick nothing here: the card makes no choice a key could pick.
    await page.keyboard.press("1")
    await expect(log).toBeFocused()
    await expect(page.locator(TURN)).toBeVisible()
    await geometry(page)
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

  test("the sidebar, Home's Needs attention and the bell all say it, and count it once", async ({
    page,
  }) => {
    await openReview(page, "pr-threads")
    const words = "Pull request · 1 check failing"
    const row = await sidebarRow(page)
    await expect(row).toHaveAttribute("data-group", "you")
    await expect(row.getByTestId("task-item-sub")).toHaveText(words)

    await page.goto("/app-demo/?moment=pr-threads#/")
    // On a phone Home opens under the task list; the list closes with Escape.
    if (await page.getByRole("button", { name: "Settings", exact: true }).isVisible())
      await page.keyboard.press("Escape")
    const needs = page.getByTestId("needs-you")
    await expect(needs).toContainText("Usage-based billing")
    // Home names the pull request by its number; the sidebar and the bell keep the shorter words.
    await expect(needs).toContainText(words.replace("Pull request", "Pull request #412"))
    // The row opens the task at its Verify page, where the Your turn card waits.
    await needs.getByRole("button", { name: /Usage-based billing/ }).click()
    await expect(page.locator(TURN)).toBeVisible()
    await geometry(page)
  })

  test("the track turns amber: Verify waits on you, with its pull request open", async ({
    page,
  }) => {
    await openReview(page, "pr-threads")
    const tab = page
      .getByRole("navigation", { name: /task.s steps/i })
      .getByRole("button", { name: /^Verify/ })
    await expect(tab).toContainText("pull request open")
    await expect(tab.locator("[data-who]")).toHaveAttribute("data-who", "you")
  })

  test("accessible, light and dark", async ({ page }) => {
    await openReview(page, "pr-threads")
    await animationsSettled(page)
    await tooltipsSettled(page)
    await accessible(page)
    await accessibleWithin(page, TURN)
    await accessibleWithin(page, LIST)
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
    const code = page.getByRole("dialog", { name: "Review the code", exact: true })
    await expect(code).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(code).toBeHidden()
    await geometry(page)
    await showCost(page)
  })

  test("the sidebar files it as shipped under its project and says merged; the track says merged", async ({
    page,
  }) => {
    await openReview(page, "pr-merged")
    const tab = page
      .getByRole("navigation", { name: /task.s steps/i })
      .getByRole("button", { name: /^Verify/ })
    await expect(tab).toContainText("merged")
    await openNavigation(page)
    // The open task stays listed under its project, filed as shipped, while the project's fold is closed.
    const row = page
      .getByTestId("project-group")
      .getByTestId("task-item")
      .filter({ hasText: "Usage-based billing" })
    await expect(row).toHaveAttribute("data-group", "shipped")
    await expect(row.getByTestId("task-item-sub")).toHaveText("Shipped · merged")
  })

  test("accessible, light and dark", async ({ page }) => {
    await openReview(page, "pr-merged")
    await animationsSettled(page)
    await tooltipsSettled(page)
    await accessible(page)
  })
})
