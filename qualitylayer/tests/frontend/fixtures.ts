import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { createServer } from "node:net"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import AxeBuilder from "@axe-core/playwright"
import { test as base, expect, type Page } from "@playwright/test"
import { TOUR_CONTENT_REVISION } from "../../src/ui/tour/session.ts"
import { builtAppBinary, withBuiltAppProcess } from "../helpers/built-app-process.ts"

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

export type BuiltApp = {
  /** The server's address; the page opens through `pair`. */
  base: string
  /** A one-time link that sets the session cookie and lands on Home. */
  pair: string
  /** The titles of the fleet's tasks by step, and of the one task carried to Review. */
  titles: Record<string, string>
  reviewTitle: string
  stop(): Promise<void>
}

/** Setup's main action: "Open QualityLayer", or "Open with N projects" once projects are chosen. */
export const OPEN_SETUP = /^Open (QualityLayer|with \d+ projects?)$/

export async function openBuiltApp(page: Page, app: BuiltApp): Promise<void> {
  await page.addInitScript(() => sessionStorage.setItem("ql-stay-in-browser", "1"))
  await skipTour(page)
  await page.goto(app.pair)
  const home = page.getByTestId("home")
  const open = page.getByRole("button", { name: OPEN_SETUP })
  await expect(home.or(open).first()).toBeVisible()
  if (await open.isVisible()) await open.click()
  await expect(home).toBeVisible()
}

type BuiltAppServer = Omit<BuiltApp, "pair"> & { pair(): Promise<string> }

const APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..")

/** A free port on the loopback address: bound for a moment, then let go. */
async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once("error", reject)
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number }
      probe.close(() => resolve(port))
    })
  })
}

/**
 * The built binary serving a temp home of 50 tasks across the seven steps (`tests/helpers/fleet.ts`,
 * which runs under Bun), with a `gh` that takes 2 s first on PATH and a temp HOME. The binary is
 * the leased QUALITYLAYER_TEST_BINARY when supplied, otherwise `dist/qualitylayer`.
 * Nothing here reaches the real home or the network.
 */
async function startBuiltApp(): Promise<BuiltAppServer> {
  const binary = builtAppBinary(APP_ROOT)
  const port = await freePort()
  const made = spawnSync("bun", [join(APP_ROOT, "tests", "helpers", "fleet.ts"), "--tasks", "50"], {
    cwd: APP_ROOT,
    encoding: "utf8",
    timeout: 240_000,
  })
  if (made.status !== 0) throw new Error(`the fleet was not written: ${made.stderr || made.stdout}`)
  const fleet = JSON.parse(made.stdout.trim().split("\n").at(-1) as string) as {
    root: string
    repo: string
    home: string
    env: Record<string, string>
    reviewTitle: string
    titles: Record<string, string>
  }
  return withBuiltAppProcess(
    binary,
    ["serve", "--port", String(port)],
    fleet,
    async (server, stop) => {
      let stderr = ""
      server.stderr?.on("data", (chunk) => {
        stderr = (stderr + String(chunk)).slice(-4096)
      })
      let lock: { pid: number; port: number; token: string } | null = null
      for (let n = 0; n < 200 && lock === null; n++) {
        await new Promise((resolve) => setTimeout(resolve, 50))
        if (server.exitCode !== null || server.signalCode !== null)
          throw new Error(`the server exited: ${stderr}`)
        try {
          const found = JSON.parse(
            readFileSync(join(fleet.home, ".qualitylayer", "cockpit.lock"), "utf8"),
          )
          if (found.pid === server.pid) lock = found
        } catch {}
      }
      if (lock === null) throw new Error(`the server wrote no lock: ${stderr}`)
      const base = `http://127.0.0.1:${lock.port}`
      const token = lock.token
      return {
        base,
        pair: async () => {
          const paired = await fetch(`${base}/api/pair`, {
            method: "POST",
            headers: {
              "x-qualitylayer-token": token,
              origin: base,
              "content-type": "application/json",
            },
            body: "{}",
            signal: AbortSignal.timeout(10_000),
          })
          if (!paired.ok) throw new Error(`the server refused pairing: HTTP ${paired.status}`)
          const code = ((await paired.json()) as { code?: string }).code
          if (typeof code !== "string" || code.length === 0)
            throw new Error("the server gave no pairing code")
          return `${base}/pair/${code}`
        },
        titles: fleet.titles,
        reviewTitle: fleet.reviewTitle,
        stop,
      }
    },
  )
}

/** A worker shares its server; each isolated browser gets its own one-time pairing link. */
export const builtTest = base.extend<{ app: BuiltApp }, { appServer: BuiltAppServer }>({
  app: async ({ appServer }, use) => {
    await use({ ...appServer, pair: await appServer.pair() })
  },
  appServer: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the fixtures a function needs from its first parameter
    async ({}, use) => {
      const app = await startBuiltApp()
      try {
        await use(app)
      } finally {
        await app.stop()
      }
    },
    { scope: "worker", timeout: 300_000 },
  ],
})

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

/** Picks one choice of the Artifacts list's View menu: a sorting, a layout or a place. */
export async function pickLibraryView(page: Page, name: string | RegExp) {
  await page.locator(".lib-view").click()
  const menu = page.getByTestId("library-view-menu")
  const choice = typeof name === "string" ? new RegExp(`^${name}\\s*\\d*$`) : name
  await menu
    .locator('[role="menuitemradio"], [role="menuitem"]')
    .filter({ hasText: choice })
    .click()
  await expect(menu).toHaveCount(0)
}

/** Leaves the archive by its mark in the header. */
export async function leaveArchive(page: Page) {
  await page.getByRole("button", { name: "Archived, back to the active ones" }).click()
}
