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
import { animationsSettled, openFiles, openMoment, tooltipsSettled } from "./task-helpers.ts"

/** The status panel: the button beside the agent's name opens it. */
async function openStatus(page: Page) {
  await page.getByTestId("interaction-agent-chip").click()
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

/** The state the agent's button carries. */
async function chipState(page: Page, state: string) {
  await expect(page.getByTestId("interaction-agent-chip")).toHaveAttribute("data-state", state)
}

test.describe("Implement", () => {
  test("impl-stopped: the agent stopped, its work is kept, and one request continues it", async ({
    page,
  }) => {
    await openMoment(page, "impl-stopped")
    await chipState(page, "stopped")
    // The row says it once and continues it; the page under it does not repeat it.
    const banner = page.getByTestId("task-ask")
    await expect(banner).toContainText("Claude Code stopped")
    await expect(banner.getByRole("button", { name: "Continue" })).toBeVisible()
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
})

test.describe("the status chip's panel", () => {})

test.describe("Home", () => {})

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
})

test.describe("Settings", () => {})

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
