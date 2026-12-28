// The loading states in a real browser: Home's first read, the
// Artifacts list and an artifact (its own lookup, then its page). Each waits as an
// outline under one status line in the person's words, never "Reading…" or "Loading…", never an empty
// state that claims nothing is there, and an artifact opens without waiting for the overview of every project.
// The demonstration answers late when the address says so (`?delay=<call>:<ms>`, src/ui/demo/delay.ts).
// Set QL_SHOTS to a folder to keep a screenshot of each state.

import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"
import { accessibleWithin } from "./task-helpers.ts"

const ARTIFACT = "#/artifact/web/.qualitylayer%2Fartifacts%2Fapp-model%2Findex.html"
const WORDS = /Reading|Loading|Starting|review window/

async function settle(page: Page) {
  await page.setViewportSize({ width: 1024, height: 720 })
}

async function shot(page: Page, name: string) {
  const folder = process.env.QL_SHOTS
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` })
}

test("an artifact opens from its own lookup, then draws its page", async ({ page }) => {
  await settle(page)
  // The overview of every project is slow; the artifact must not wait for it.
  await page.goto(
    `/app-demo/?delay=lastingArtifact:1500,artifactsOverview:9000,artifactPage:3000${ARTIFACT}`,
  )
  const state = page.getByTestId("loading-state")
  await expect(state.getByRole("status")).toHaveText("Opening the artifact")
  await expect(page.getByRole("button", { name: "Back to Artifacts" })).toBeVisible()
  await shot(page, "artifact-opening")
  await expect(state.getByRole("status")).toContainText("Drawing", { timeout: 4000 })
  await expect(page.getByTestId("artifact-name")).toBeVisible()
  expect((await page.locator("body").innerText()).replace(/\s+/g, " ")).not.toMatch(WORDS)
  await shot(page, "artifact-drawing")
  await accessibleWithin(page, '[data-testid="loading-state"]')
  await expect(page.getByTestId("artifact-canvas").locator("iframe")).toBeVisible({
    timeout: 10_000,
  })
  await expect(page.getByTestId("loading-state")).toHaveCount(0)
})
