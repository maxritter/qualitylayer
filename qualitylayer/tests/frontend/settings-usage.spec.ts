// Settings › Usage and Sessions in the real App on the demo:
// each page shows its blocks with believable content, nothing is clipped or overflowing, every
// select opens inside the window with its labels whole, and axe finds no violation.

import type { Locator, Page } from "@playwright/test"
import { accessible, expect, geometry, test } from "./fixtures.ts"

/** The text under `scope` that a fixed width or an ellipsis cuts off. */
async function cutOff(scope: Locator): Promise<string[]> {
  return scope.evaluate((root) =>
    [root, ...root.querySelectorAll<HTMLElement>("*")]
      .filter(
        (node): node is HTMLElement =>
          node instanceof HTMLElement &&
          node.getAttribute("aria-hidden") !== "true" &&
          // Visually hidden text (a fieldset's legend for screen readers) is clipped by design, not cut off.
          !node.matches(".sr-only") &&
          getComputedStyle(node).overflowX !== "visible" &&
          node.scrollWidth > node.clientWidth + 1,
      )
      .map((node) => (node.textContent ?? "").trim().slice(0, 50)),
  )
}

async function open(page: Page, section: "usage" | "sessions") {
  await page.goto(`/app-demo/#/settings/${section}`)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    section === "usage" ? "Usage" : "Sessions",
  )
}

test("Usage: limits, totals and tables fit, with no violation", async ({ page }, info) => {
  await page.setViewportSize({ width: 1024, height: 720 })
  await open(page, "usage")
  const body = page.locator(".q-sbody")

  const limits = page.getByTestId("plan-limits")
  await expect(limits.getByRole("heading", { name: "Plan limits" })).toBeVisible()
  await expect(limits).toContainText("checked 1 min ago")
  await expect(limits.getByTestId("agent-limits")).toHaveCount(4)
  await expect(limits.getByTestId("limit-window")).toHaveCount(7)
  // The silent agents are their marks and "report no limits"; each mark names its own agent.
  await expect(limits.getByTestId("limits-unreported")).toContainText("report no limits")
  await expect(limits.getByTestId("limits-unreported").getByRole("img")).toHaveCount(5)
  await expect(
    limits
      .getByTestId("limits-unreported")
      .getByRole("img", { name: "Pi reports no plan limits", exact: true }),
  ).toBeVisible()
  await expect(limits.locator(".q-lim-track b").first()).toBeVisible()
  await expect(limits.locator(".q-lim-w.low")).toHaveCount(1)
  // Resume when a limit resets is the one setting of its own group, not a row of the status card.
  await expect(limits.getByRole("switch")).toHaveCount(0)
  await expect(
    page.getByTestId("limit-used-up").getByRole("switch", { name: "Resume when a limit resets" }),
  ).toBeVisible()

  // The demo's agents are on plans: tokens and sessions, and no dollar amount anywhere.
  const history = page.getByTestId("usage-history")
  await expect(page.getByTestId("usage-total")).toContainText("tokens")
  await expect(page.getByTestId("usage-total")).toContainText("within your plans")
  await expect(history).not.toContainText("$")
  await expect(history.getByRole("table", { name: "By agent" })).toBeVisible()
  await expect(history.locator(".q-ug-ch-plot")).toBeVisible()
  await expect(page.getByTestId("usage-kinds")).toContainText("read from the cache")
  const byModel = page.getByTestId("usage-breakdown").getByRole("table", { name: "By model" })
  await expect(byModel).toBeVisible()
  await expect(byModel.getByRole("columnheader", { name: "Share" })).toBeVisible()
  await expect(page.getByTestId("usage-uncounted")).toBeVisible()

  expect(await cutOff(body), "nothing on the page is cut off").toEqual([])
  await geometry(page)
  await accessible(page)
  await page.screenshot({
    path: info.outputPath(`usage.png`),
    fullPage: true,
  })
})

test("Stop idle stops the idle agent, keeps it in the list as stopped, and is off afterwards", async ({
  page,
}) => {
  await open(page, "sessions")
  const running = page.getByTestId("running-now")
  // The counted button: "Stop 1 idle" until it is pressed, "Stop idle" (off) afterwards.
  const stop = running.locator(".q-se-stop button")
  await expect(stop).toHaveText("Stop 1 idle")
  await expect(running.getByTestId("session-row").filter({ hasText: "5 h ago" })).toHaveCount(1)
  await stop.click()
  await expect(page.getByTestId("stop-result")).toHaveText(
    "Stopped 1 idle agent. Its conversation is kept.",
  )
  await expect(running.getByTestId("session-row")).toHaveCount(4)
  const gone = running.locator('[data-testid="session-row"][data-state="stopped"]')
  await expect(gone).toHaveCount(1)
  await expect(gone).toContainText("Rotate API keys without downtime")
  await expect(gone).toContainText("Stopped")
  await expect(gone.getByRole("button", { name: "Open" })).toBeVisible()
  await expect(running.getByTestId("sessions-summary")).toHaveText("3 running · 986 MB")
  await expect(stop).toBeDisabled()
  await expect(stop).toHaveAttribute("title", "No idle agent can be stopped now")
})
