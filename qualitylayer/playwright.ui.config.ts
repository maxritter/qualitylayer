import { existsSync } from "node:fs"
import { cpus } from "node:os"
import { defineConfig } from "@playwright/test"
import { macHeadlessShell } from "./scripts/chrome.ts"
import { selectUiPort } from "./scripts/ui-port.ts"

// Each run takes its own port, so two sessions' UI suites can run at once on one machine; the
// workers inherit it through the environment, so they all reach the same server.
const port = await selectUiPort()
const localChrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
const headed = process.argv.includes("--headed") || process.argv.includes("--ui")
const executablePath =
  process.env.QUALITYLAYER_UI_CHROME_PATH ??
  (process.platform === "darwin" && !process.env.CI && !headed
    ? (macHeadlessShell() ?? undefined)
    : !process.env.CI && existsSync(localChrome)
      ? localChrome
      : undefined)
// Every test opens its own isolated browser context against the one read-only dev server and the
// demo's in-browser data, so workers share nothing but that server. CI keeps one worker per job
// and splits the checks across parallel jobs with --shard (.github/workflows/qualitylayer-ui.yml);
// QUALITYLAYER_UI_WORKERS sets the number elsewhere (default: a third of the cores, at most 6).
const requestedWorkers = process.env.QUALITYLAYER_UI_WORKERS
const workers = requestedWorkers
  ? Math.max(1, Math.floor(Number(requestedWorkers)) || 1)
  : process.env.CI
    ? 1
    : Math.max(1, Math.min(6, Math.floor(cpus().length / 3)))
const asked = process.argv.flatMap((arg, at, all) =>
  arg === "--project" ? [all[at + 1]] : arg.startsWith("--project=") ? [arg.slice(10)] : [],
)
// The App's window is WebKit (WKWebView), not Chromium. The WebKit project exists only when asked
// for (`--project desktop-webkit` or QUALITYLAYER_UI_WEBKIT=1), so CI's Chromium-only runners never
// see it; locally run `bunx playwright install webkit` once.
const webkit = asked.includes("desktop-webkit") || process.env.QUALITYLAYER_UI_WEBKIT === "1"
// Workers load this config without the command line; the environment carries the choice to them.
if (webkit) process.env.QUALITYLAYER_UI_WEBKIT = "1"
export default defineConfig({
  testDir: "./tests/frontend",
  // One folder per run, named by the run's port: Playwright empties its output folder when a run
  // starts, so a shared one would lose a parallel run's traces.
  outputDir: `./dist/ui-test-results/run-${port}`,
  workers,
  fullyParallel: false,
  // One more try on CI, where a shared runner's hiccup must not block a release; the github
  // reporter marks a check that passed only on its retry as flaky.
  retries: process.env.CI ? 1 : 0,
  timeout: 30_000,
  updateSnapshots: "none",
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    locale: "en-US",
    timezoneId: "Europe/Berlin",
    serviceWorkers: "block",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    launchOptions: {
      executablePath,
      args: ["--disable-background-networking", "--disable-sync", "--use-mock-keychain", "--password-store=basic"],
    },
  },
  webServer: {
    command: `bun run dev:ui --port ${port}`,
    // The specs open every demo task; a visitor's first look is the calm Home (`?tasks=calm` here).
    env: { VITE_DEMO_TASKS: "all" },
    url: `http://127.0.0.1:${port}/app-demo/`,
    reuseExistingServer: false,
    stdout: "pipe",
    stderr: "pipe",
  },
  projects: [
    { name: "desktop-light", use: { viewport: { width: 1440, height: 1000 }, colorScheme: "light" } },
    {
      name: "desktop-dark",
      // Settings sets both widths and both color schemes in its own matrix.
      testIgnore: /settings-agents\.spec\.ts/,
      use: { viewport: { width: 1440, height: 1000 }, colorScheme: "dark" },
    },
    // Nobody runs QualityLayer on a phone (Max, 2026-10-15): the narrow case is a small desktop window.
    {
      name: "desktop-small",
      // The footer suite already tests 1440×900 and 1024×720 in both themes.
      testIgnore: [/conversation-footer\.spec\.ts/, /settings-agents\.spec\.ts/],
      use: { viewport: { width: 1024, height: 720 }, colorScheme: "light" },
    },
    ...(webkit
      ? [
          {
            name: "desktop-webkit",
            // The terminal, and the windows a page opens (the Mac App shows them in WebKit): the others drive
            // Chrome's CDP, which WebKit lacks.
            testMatch: /(?:terminal-[\w-]+|page-windows)\.spec\.ts/,
            // launchOptions replaces the Chrome executable and flags above.
            use: { browserName: "webkit" as const, viewport: { width: 1440, height: 1000 }, colorScheme: "dark" as const, launchOptions: {} },
          },
        ]
      : []),
  ],
})
