import AxeBuilder from "@axe-core/playwright"
import { test as base, expect, type Page } from "@playwright/test"
import { TOUR_CONTENT_REVISION } from "../../src/ui/tour/session.ts"
/**
 * A fresh browser profile has not seen the tour, so the real App opens it by itself on the first visit to
 * Home (the first-run onboarding). A check that drives the real App on Home is about something else: it
 * records the tour as seen before the page loads, so no overlay (and no reload to `?tour=`) lands in it.
 */
export async function skipTour(page: Page): Promise<void> {
  await page.addInitScript((revision) => {
    if (window !== window.top) return
    try {
      localStorage.setItem("ql-tour-content-revision-v1", revision)
    } catch {
      // A blocked store keeps the tour from opening on its own, too.
    }
  }, TOUR_CONTENT_REVISION)
}

export const test = base.extend<{ guardDemo: undefined }>({
  guardDemo: [
    async ({ page }, use) => {
      const errors: string[] = [],
        apiCalls: string[] = []
      page.on("pageerror", (error) => errors.push(error.message))
      page.on("request", (request) => {
        if (new URL(request.url()).pathname.startsWith("/api/")) apiCalls.push(request.url())
      })
      await page.route("**/*", (route) =>
        new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort(),
      )
      await page.clock.setFixedTime(new Date("2026-10-08T10:00:00Z"))
      await page.addInitScript(() => {
        if (window !== window.top) return
        if (!localStorage.getItem("qualitylayer-demo-settings"))
          localStorage.setItem("qualitylayer-demo-settings", JSON.stringify({ theme: "system" }))
      })
      await use(undefined)
      expect(apiCalls, "This lane must use the in-browser demo adapter").toEqual([])
      expect(errors, "The source UI must not throw page errors").toEqual([])
    },
    { auto: true },
  ],
})
export { expect }

export async function openNavigation(page: Page): Promise<void> {
  const settings = page.getByRole("button", { name: "Settings", exact: true })
  // The name ends with ", N need you" while something waits on the person.
  const opener = page
    .getByRole("button", { name: /^(Menu|Show the task list|Expand the task list)(\b|,| ·)/ })
    .first()
  // The folded task rail shows Settings too, so the list is open only once no opener is left.
  const open = async () => (await settings.isVisible()) && !(await opener.isVisible())
  // Below 1100 px the task list and the right sidebar share one slot: a page that opens its sidebar a moment
  // after the click (an artifact opening its Files) steps the list aside again, so a click that did not
  // leave the list open is made once more.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (await open()) return
    await opener.click()
    try {
      await expect(settings).toBeVisible({ timeout: 1500 })
      await expect(opener).toBeHidden({ timeout: 1500 })
      return
    } catch {
      // closed again; look and click again
    }
  }
}

export async function geometry(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const escaped = await page.locator("[data-testid=home] .hf-task").evaluateAll((rows) =>
    rows.flatMap((row) => {
      const box = row.getBoundingClientRect()
      return [...row.children]
        .filter((child) => {
          const rect = child.getBoundingClientRect()
          return rect.width > 0 && (rect.left < box.left - 1 || rect.right > box.right + 1)
        })
        .map(() => row.textContent)
    }),
  )
  expect(escaped, "Home row content must stay inside its click target").toEqual([])
}

/**
 * Axe with the rules every check asks for. In WebKit, Base UI gives the two invisible stops around an open
 * dialog or menu the role of a button on purpose, so VoiceOver stays inside; axe asks such a button for a
 * name. They are the library's, so they are left out there.
 */
export function axe(page: Page): AxeBuilder {
  const builder = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
  return page.context().browser()?.browserType().name() === "webkit"
    ? builder.exclude("[data-base-ui-focus-guard]")
    : builder
}

export async function accessible(page: Page): Promise<void> {
  const results = await axe(page).analyze()
  await test.info().attach("axe-results", {
    body: JSON.stringify(results, null, 2),
    contentType: "application/json",
  })
  expect(results.violations).toEqual([])
}

// ---- The built server, for the specs that measure it -------------------------------------------

/** Setup's main action: "Open QualityLayer", or "Open with N projects" once projects are chosen. */
export const OPEN_SETUP = /^Open (QualityLayer|with \d+ projects?)$/

/**
 * Leads every `bun -e` server fixture a browser check starts. The fixture ends with the Playwright
 * worker that started it, even when that worker is killed before its `finally` runs, and a teardown
 * that hangs gives up after ten seconds: an orphaned fixture once spun at a full core for hours.
 */
export const FIXTURE_LIFETIME = `
  const __parent = process.ppid;
  setInterval(() => { if (process.ppid !== __parent) process.kill(process.pid, "SIGTERM") }, 1000).unref();
  process.on("SIGTERM", () => setTimeout(() => process.exit(1), 10000).unref());
`
