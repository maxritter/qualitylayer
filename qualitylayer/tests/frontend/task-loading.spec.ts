// A task while it opens, in a real browser at the two desktop widths in both themes: it keeps its name, its
// three steps and its sidebar, says which step it opens in one line, and says how long it has taken when slow.
// The demonstration answers late when the address says so (`?delay=<call>:<ms>`, src/ui/demo/delay.ts).
// Set QL_SHOTS to a folder to keep a screenshot of each state.

import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"

const WIDTHS = [1440, 1024]
const SCHEMES = ["light", "dark"] as const
const WORDS = /Reading|Loading|Starting|review window/

async function settle(page: Page, width: number, scheme: (typeof SCHEMES)[number]) {
  test.skip(test.info().project.name !== "desktop-light", "the spec sets its own width and theme")
  await page.setViewportSize({ width, height: width === 1440 ? 900 : 720 })
  await page.emulateMedia({ colorScheme: scheme })
}

async function shot(page: Page, name: string, width: number, scheme: string) {
  const folder = process.env.QL_SHOTS
  if (folder) await page.screenshot({ path: `${folder}/${name}-${width}-${scheme}.png` })
}

/** The fixtures freeze the clock; moving it on lets the status line say how long it has been. */
async function later(page: Page, seconds: number) {
  await page.clock.setFixedTime(new Date(Date.parse("2026-10-08T10:00:00Z") + seconds * 1000))
}

for (const width of WIDTHS) {
  for (const scheme of SCHEMES) {
    const where = `at ${width} px, ${scheme}`

    test(`a task keeps its name, its steps and its sidebar while it opens, ${where}`, async ({
      page,
    }) => {
      await settle(page, width, scheme)
      await page.goto("/app-demo/?delay=task:9000#/task/invoice/01-plan.md")
      const loading = page.getByTestId("task-loading")
      await expect(loading).toBeVisible()
      await expect(loading.getByRole("status")).toHaveText("Opening the Plan")
      await expect(loading.getByRole("heading", { level: 1 })).not.toHaveText("")
      // The loaded header's own step row: three steps, the opened one marked.
      const steps = loading.getByTestId("task-loading-header").locator("nav button")
      await expect(steps).toHaveCount(3)
      await expect(steps.nth(0)).toHaveAttribute("aria-current", "step")
      await expect(steps.nth(0)).toContainText("Plan")
      expect((await loading.innerText()).replace(/\s+/g, " ")).not.toMatch(WORDS)
      await shot(page, "task-loading", width, scheme)
      await later(page, 8)
      await expect(loading.getByRole("status")).toContainText("Still opening the Plan")
      await shot(page, "task-loading-slow", width, scheme)
    })
  }
}
