// The loading states in a real browser at the two desktop widths in both themes: Home's first read, the
// Artifacts list and an artifact (its own lookup, then its page). Each waits as an
// outline under one status line in the person's words, never "Reading…" or "Loading…", never an empty
// state that claims nothing is there, and an artifact opens without waiting for the overview of every project.
// The demonstration answers late when the address says so (`?delay=<call>:<ms>`, src/ui/demo/delay.ts).
// Set QL_SHOTS to a folder to keep a screenshot of each state.

import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"
import { accessibleWithin } from "./task-helpers.ts"

const WIDTHS = [1440, 1024]
const SCHEMES = ["light", "dark"] as const
const ARTIFACT = "#/artifact/web/.qualitylayer%2Fartifacts%2Fapp-model%2Findex.html"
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

    test(`Home's first read waits as outlines and never says nothing is there, ${where}`, async ({
      page,
    }) => {
      await settle(page, width, scheme)
      await page.goto("/app-demo/?delay=tasks:4000,projects:4000#/")
      const loading = page.getByTestId("home-loading")
      await expect(loading).toBeVisible()
      await expect(page.getByTestId("nav-loading")).toBeVisible()
      await expect(loading.getByRole("heading", { name: "Needs you" })).toBeVisible()
      await expect(loading.getByRole("heading", { name: "Running" })).toBeVisible()
      const text = (await page.locator("body").innerText()).replace(/\s+/g, " ")
      expect(text).not.toMatch(/No projects yet|Nothing is waiting on you|No agent is working/)
      expect(text).not.toMatch(WORDS)
      await shot(page, "home-loading", width, scheme)
      await accessibleWithin(page, '[data-testid="home-loading"]')
      await expect(page.getByTestId("home")).toBeVisible({ timeout: 10_000 })
      await expect(page.getByTestId("home-loading")).toHaveCount(0)
    })

    test(`the Artifacts list opens under one status line, slow after five seconds, ${where}`, async ({
      page,
    }) => {
      await settle(page, width, scheme)
      await page.goto("/app-demo/?delay=artifactsOverview:9000#/artifacts")
      const state = page.getByTestId("loading-state")
      await expect(state).toBeVisible()
      await expect(state.getByRole("status")).toHaveText("Opening Artifacts")
      expect((await page.locator("body").innerText()).replace(/\s+/g, " ")).not.toMatch(WORDS)
      await shot(page, "artifacts-loading", width, scheme)
      await later(page, 6)
      await expect(state.getByRole("status")).toContainText("Still opening Artifacts")
      await expect(state.getByRole("status")).toContainText("s")
      await expect(state.getByRole("button", { name: "Home" })).toBeVisible()
      await shot(page, "artifacts-loading-slow", width, scheme)
      await accessibleWithin(page, '[data-testid="loading-state"]')
    })

    test(`an artifact opens from its own lookup, then draws its page, ${where}`, async ({
      page,
    }) => {
      await settle(page, width, scheme)
      // The overview of every project is slow; the artifact must not wait for it.
      await page.goto(
        `/app-demo/?delay=lastingArtifact:1500,artifactsOverview:9000,artifactPage:3000${ARTIFACT}`,
      )
      const state = page.getByTestId("loading-state")
      await expect(state.getByRole("status")).toHaveText("Opening the artifact")
      await expect(page.getByRole("button", { name: "Back to Artifacts" })).toBeVisible()
      await shot(page, "artifact-opening", width, scheme)
      await expect(state.getByRole("status")).toContainText("Drawing", { timeout: 4000 })
      await expect(page.getByTestId("artifact-name")).toBeVisible()
      expect((await page.locator("body").innerText()).replace(/\s+/g, " ")).not.toMatch(WORDS)
      await shot(page, "artifact-drawing", width, scheme)
      await accessibleWithin(page, '[data-testid="loading-state"]')
      await expect(page.getByTestId("artifact-canvas").locator("iframe")).toBeVisible({
        timeout: 10_000,
      })
      await expect(page.getByTestId("loading-state")).toHaveCount(0)
    })
  }
}
