import { chromium as playwright } from "@playwright/test"

type Launch = typeof playwright.launch

/** Now and then a browser is killed while it starts. That says nothing about the App, so it starts once more. */
const launch: Launch = (options) =>
  playwright.launch(options).catch((cause: unknown) => {
    if (!/signal=SIGKILL/.test(String(cause))) throw cause
    return playwright.launch(options)
  })

/** Playwright's `chromium` for the browser tests, whose `launch` survives a browser killed at its start. */
export const chromium = { launch }
