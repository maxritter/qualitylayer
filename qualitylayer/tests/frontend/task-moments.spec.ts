// Every moment of the App Model's section 7.2 in the browser, on the demo adapter, at desktop and
// phone width in light and dark (the config's four projects): its core content, no sideways scroll,
// axe clean, and its main control reached. Other specs already cover these moments:
//
//   task-batch       plan-q, plan-choices (the batch)
//   task-plan        plan-work, plan-findings, plan-decide, plan-approve
//   task-verify-page verify-checking, verify-red, verify, the Records row
//   task-shell       the step track at every stage, Files Documents, the Reader, Cost
//
// This one adds the Implement moments (now, impl-stopped, impl-need, impl-quiet), the
// status chip's panel at the moments that give it rows (plan-q, plan-work, plan-approve,
// impl-start), Home's lines, Files' Reviews, the "More in this document" strip, Settings and the
// first-run page with its three steps.

import type { Locator, Page } from "@playwright/test"
import { accessible, expect, geometry, test } from "./fixtures.ts"
import {
  animationsSettled,
  openFiles,
  openMoment,
  openStartChoice,
  tooltipsSettled,
} from "./task-helpers.ts"

/**
 * The status panel: the agent's chip opens it beside the page; where the header folds the chip away
 * (a phone) the task menu's "Agent status" opens the same panel in a dialog.
 */
async function openStatus(page: Page) {
  const chip = page.getByTestId("status-pill")
  if (await chip.isVisible()) await chip.click()
  else {
    await page.getByRole("button", { name: "More", exact: true }).click()
    await page.getByRole("menuitem", { name: "Agent status" }).click()
    // The menu that was clicked fades out for a moment; axe reads its colours mid-fade.
    await page.waitForFunction(() => document.querySelector('[role="menu"]') === null)
  }
  const panel = page.getByTestId("status-panel-body")
  await expect(panel).toBeVisible()
  // The panel's own opening fade ends before the page is judged.
  await animationsSettled(page)
  return panel
}

async function openStatusDetails(panel: Locator) {
  const details = panel.getByTestId("agent-details")
  await expect(details).not.toHaveAttribute("open", "")
  await details.locator(":scope > summary").press("Enter")
  await expect(details).toHaveAttribute("open", "")
  return details
}

/** The chip's state where the header shows it. */
async function chipState(page: Page, state: string) {
  const chip = page.getByTestId("status-pill")
  if (await chip.isVisible()) await expect(chip).toHaveAttribute("data-state", state)
}

test.describe("Implement", () => {
  test("now: the build as it runs, with the agent's chip within reach", async ({ page }) => {
    await openMoment(page, "now")
    const doc = page.getByTestId("step-page")
    // The title names the step; the agent's own state stays in the header chip.
    await expect(
      doc.getByRole("heading", { name: "Implement", level: 1, exact: true }),
    ).toBeVisible()
    await expect(doc.getByTestId("stage-list")).toBeVisible()
    await chipState(page, "working")
    const panel = await openStatus(page)
    await expect(panel.locator(".sc-role")).toHaveText("Lead · Implement")
    // The helper the lead started is at work, so the panel says that first; the build's place follows.
    await expect(panel.getByTestId("agent-now")).toContainText("1 helper working")
    await expect(panel.getByTestId("agent-now")).toContainText("Step 3 of 4")
    await expect(panel.getByTestId("agent-details")).not.toHaveAttribute("open", "")
    await geometry(page)
    await tooltipsSettled(page)
    await accessible(page)
  })

  test("impl-stopped: the agent stopped, its work is kept, and one request continues it", async ({
    page,
  }) => {
    await openMoment(page, "impl-stopped")
    await chipState(page, "stopped")
    // The banner says it once and continues it; the page under it does not repeat it.
    const banner = page.getByTestId("attention-banner")
    await expect(banner).toContainText("Claude Code stopped")
    await expect(banner.getByRole("button", { name: "Resume" })).toBeVisible()
    await expect(page.getByTestId("interaction-agent-turn")).toHaveCount(0)
    const panel = await openStatus(page)
    const details = await openStatusDetails(panel)
    await expect(
      details.getByText("Stopped · your answers are kept", { exact: true }),
    ).toBeVisible()
    await geometry(page)
    await tooltipsSettled(page)
    await accessible(page)
  })

  test("impl-need: the external need stays unverified while the full build remains visible", async ({
    page,
  }) => {
    await openMoment(page, "impl-need")
    // The external need stands on the slice that owns it; the page has no Look here band.
    await expect(page.getByTestId("look-here")).toHaveCount(0)
    await expect(page.getByTestId("stage-list")).toBeVisible()
    await expect(page.getByTestId("need-note")).toHaveCount(0)
    await expect(page.getByRole("button", { name: /^It's set/ })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Later", exact: true })).toHaveCount(0)
    await geometry(page)
    await page.reload()
    await expect(page.getByTestId("stage-list")).toBeVisible()
    await expect(page.getByTestId("need-note")).toHaveCount(0)
    await tooltipsSettled(page)
    await accessible(page)
  })

  test("impl-quiet: quiet for seven minutes, said by the chip and its panel", async ({ page }) => {
    await openMoment(page, "impl-quiet")
    await chipState(page, "quiet")
    const panel = await openStatus(page)
    await expect(panel.getByTestId("agent-now")).toContainText("Quiet for 7 min")
    await expect(panel.getByTestId("agent-now")).toContainText(
      "Last: Save a limit on the Plan and limits page",
    )
    await geometry(page)
    await tooltipsSettled(page)
    await accessible(page)
  })
})

test.describe("the status chip's panel", () => {
  test("plan-q: the current ask stays visible and the research helpers open in session details", async ({
    page,
  }) => {
    await openMoment(page, "plan-q")
    const panel = await openStatus(page)
    await expect(panel.getByTestId("agent-now")).toContainText("open for you")
    const details = await openStatusDetails(panel)
    const history = details.getByTestId("helper-history")
    await expect(history).toBeVisible()
    await expect(
      history.locator(".ir-agent-row > b").filter({ hasText: /^Research ·/ }),
    ).toHaveCount(3)
    await expect(history.getByText("allocated", { exact: true })).toBeVisible()
    await geometry(page)
    await tooltipsSettled(page)
    await accessible(page)
  })

  test("plan-work: what the agent does now leads the panel", async ({ page }) => {
    await openMoment(page, "plan-work")
    const panel = await openStatus(page)
    await expect(panel.getByTestId("agent-now")).toContainText("Draw the page")
    await geometry(page)
    await tooltipsSettled(page)
    await accessible(page)
  })

  test("plan-approve: the human decision stays visible and completed Plan findings open in session details", async ({
    page,
  }) => {
    await openMoment(page, "plan-approve")
    const panel = await openStatus(page)
    await expect(panel.getByTestId("agent-now")).toContainText("Waits for you")
    await expect(panel.getByTestId("agent-now")).toContainText("1 open for you")
    const details = await openStatusDetails(panel)
    const review = details
      .locator(".ir-agent-row")
      .filter({ hasText: "Plan · reviewed by a second reader" })
    await expect(review).toBeVisible()
    await expect(review.locator("small")).toContainText("done")
    await expect(review).toContainText("18 findings, all taken")
    await tooltipsSettled(page)
    await accessible(page)
  })

  test("impl-start: implementation waits for the person's start while only Plan and Verify carry approvals", async ({
    page,
  }) => {
    await openStartChoice(page, "impl-start")
    const start = page.getByTestId("implement-start")
    await expect(start).toBeVisible()
    await expect(start.getByRole("combobox", { name: "Build: agent", exact: true })).toBeVisible()
    await expect(start.getByRole("radio", { name: "In the App", exact: true })).toBeChecked()
    await expect(
      start.getByRole("radio", { name: "In my own agent", exact: true }),
    ).not.toBeChecked()
    await expect(start.getByRole("button", { name: "Start the build", exact: true })).toBeEnabled()
    // The choice opens in the Start the build dialog (calm-working-states-contract.md); it starts
    // nothing until confirmed, so closing it leaves the build waiting.
    const dialog = page.getByRole("dialog", { name: "Start the build" })
    await expect(dialog.getByTestId("implement-start")).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(dialog).toHaveCount(0)
    const panel = await openStatus(page)
    await expect(panel.locator(".sc-role")).toHaveText("Lead · Implement")
    await expect(panel.getByTestId("agent-now")).toContainText(
      "Plan approved · choose how to implement",
    )
    const track = page.getByRole("navigation", { name: /task.s steps/i })
    for (const name of ["Plan", "Verify"])
      await expect(track.getByRole("button", { name, exact: true })).toHaveAccessibleDescription(
        /You approve here/,
      )
    await expect(
      track.getByRole("button", { name: "Implement, start the build", exact: true }),
    ).not.toHaveAccessibleDescription(/You approve here/)
    await expect(panel.getByTestId("helper-history")).toHaveCount(0)
    await expect(panel.getByText("checked by a fresh reader")).toHaveCount(0)
    await expect(panel.getByText("Research ·")).toHaveCount(0)
    await tooltipsSettled(page)
    await accessible(page)
  })
})

test.describe("Home", () => {
  for (const [moment, line] of [
    ["plan-choices", /Plan.*asks you in the chat/s],
    ["impl-start", /Plan approved · nothing builds until you start it.*Start the build/s],
  ] as const) {
    test(`${moment}: Home says what is asked of you, in the step's words`, async ({ page }) => {
      await page.goto(`/app-demo/?moment=${moment}#/`)
      const row = page.getByTestId("home-task").filter({ hasText: "Usage-based billing" })
      await expect(row).toBeVisible()
      await expect(row).toContainText(line)
      await row.click()
      await expect(page.getByTestId("task-view")).toBeVisible()
      await page.goto(`/app-demo/?moment=${moment}#/`)
      await geometry(page)
      await accessible(page)
    })
  }
  test("impl-need: an external need does not become a mid-build human request on Home", async ({
    page,
  }) => {
    await page.goto("/app-demo/?moment=impl-need#/")
    const row = page
      .getByRole("region", { name: "Running", exact: true })
      .getByRole("button", { name: /^Usage-based billing / })
    await expect(row).toBeVisible()
    await expect(row).toHaveCount(1)
    await expect(
      page.getByRole("region", { name: "Needs you", exact: true }).getByText("Usage-based billing"),
    ).toHaveCount(0)
    await expect(row).not.toContainText("only you can set")
    await expect(row).not.toContainText("Your turn")
    await row.click()
    await expect(page.getByTestId("stage-list")).toBeVisible()
    await geometry(page)
    // The board's content fades in; axe reads its colours mid-fade.
    await animationsSettled(page)
    await accessible(page)
  })
})

test.describe("Files", () => {
  test("verify: Reviews lists the two that ran, each opens in the Reader and shows its file", async ({
    page,
  }) => {
    await openMoment(page, "verify")
    const files = await openFiles(page)
    const group = files.getByTestId("files-reviews")
    await expect(group).toBeVisible()
    await expect(group.getByRole("heading")).toContainText("Reviews")
    const rows = group.getByTestId("review-row")
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0)).toContainText("Second opinion on the Plan")
    await expect(rows.nth(1)).toContainText("Second opinion on the change")
    await expect(group.getByRole("button", { name: "Reveal reviews/verify.md" })).toBeEnabled()
    await rows.nth(1).click()
    await expect(
      page.getByRole("heading", { name: "Second opinion on the change", level: 1 }),
    ).toBeVisible()
    await geometry(page)
    await tooltipsSettled(page)
    await accessible(page)
  })

  test("plan-approve: no review of the change has run, so Reviews lists only the Plan's", async ({
    page,
  }) => {
    await openMoment(page, "plan-approve")
    const files = await openFiles(page)
    await expect(files.getByTestId("review-row")).toHaveCount(1)
    await expect(files.getByTestId("review-row")).toContainText("Second opinion on the Plan")
  })

  test("verify: the Records row reveals records/, evidence/ and agents/ with one control each", async ({
    page,
  }) => {
    await openMoment(page, "verify")
    const files = await openFiles(page)
    const row = files.getByTestId("records-row")
    await expect(row.getByRole("button", { name: "Reveal records/" })).toBeEnabled()
    await expect(row.getByRole("button", { name: "Reveal evidence/" })).toBeEnabled()
    await expect(row.getByRole("button", { name: "Reveal agents/" })).toBeEnabled()
    await geometry(page)
  })
})

test.describe("Settings", () => {
  test("Workflow keeps global agent preferences and leaves the reviews to the factory", async ({
    page,
  }) => {
    await page.goto("/app-demo/#/settings/workflow")
    await expect(page.getByTestId("planning-defaults")).toHaveCount(0)
    await expect(page.getByTestId("build-defaults")).toHaveCount(0)
    // Where an agent runs is chosen at each launch and remembered from the last one, not set here.
    await expect(page.getByRole("radiogroup", { name: "Where agents run by default" })).toHaveCount(
      0,
    )
    await expect(page.getByText("Other coding agents", { exact: true })).toHaveCount(0)
    await expect(page.getByTestId("in-your-agent")).toBeVisible()
    // How a task is reviewed belongs to its factory; Workflow links to the Standard one.
    await expect(page.getByTestId("second-opinion")).toHaveCount(0)
    await expect(page.getByTestId("reviews")).toHaveCount(0)
    await expect(page.getByRole("link", { name: "Customize Standard defaults" })).toBeVisible()
    await geometry(page)
    await accessible(page)
  })
})

test.describe("onboarding", () => {
  test("first run: a welcome, one action, and the three steps of a task with the person's two approvals in amber", async ({
    page,
  }) => {
    await page.goto("/app-demo/?screen=first-run")
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Welcome")
    const strip = page.getByTestId("flow-strip")
    await expect(strip).toBeVisible()
    const parts = strip.locator("> li")
    await expect(parts).toHaveCount(3)
    expect(
      await parts.evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-part"))),
    ).toEqual(["plan", "implement", "verify"])
    expect(
      await parts.evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-who"))),
    ).toEqual(["you", "agent", "you"])
    await expect(strip).toContainText("You answer and approve")
    await expect(strip).toContainText("you approve")
    await expect(
      page.getByRole("button", { name: "Start your first task", exact: true }),
    ).toBeVisible()
    await expect(
      page.getByRole("button", { name: "Use my terminal instead", exact: true }),
    ).toHaveCount(0)
    await expect(page.getByTestId("first-command")).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Show me around" })).toBeVisible()
    // The entrance plays once (about two seconds); contrast and geometry are read after it.
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
    await geometry(page)
    await accessible(page)
  })
})
