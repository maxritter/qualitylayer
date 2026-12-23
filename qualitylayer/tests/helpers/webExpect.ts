import { expect } from "@playwright/test"

/**
 * Playwright's `expect` for the browser tests. It passes as soon as the page is right; the limit only
 * says when a page is stuck, so a crowded CI computer that takes long is no failure.
 */
export const webExpect = expect.configure({ timeout: 45_000 })
