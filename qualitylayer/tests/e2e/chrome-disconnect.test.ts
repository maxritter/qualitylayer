import { expect, test } from "bun:test"
import { findChrome, launchChrome } from "../helpers/chrome.ts"

test("Chrome disconnect rejects pending and subsequent browser requests", async () => {
  const browser = await launchChrome(findChrome() as string)
  try {
    const page = await browser.open("about:blank")
    const pending = page.evaluate("new Promise(() => {})")
    await Bun.sleep(80)
    process.kill(browser.pid, "SIGTERM")
    await expect(pending).rejects.toThrow("disconnected")
    await expect(page.evaluate("true")).rejects.toThrow("disconnected")
  } finally {
    await browser.close()
  }
})
