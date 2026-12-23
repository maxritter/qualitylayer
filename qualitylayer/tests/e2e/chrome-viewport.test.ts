import { expect, test } from "bun:test"
import { findChrome, launchChrome } from "../helpers/chrome.ts"

const chrome = findChrome()
const skip = chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1"

for (const [name, options, width, height] of [
  ["window shorthand", { window: { width: 320, height: 640 } }, 320, 640],
  ["mobile viewport", { viewport: { width: 390, height: 844, mobile: true } }, 390, 844],
  [
    "viewport overriding window",
    { window: { width: 1280, height: 900 }, viewport: { width: 375, height: 812 } },
    375,
    812,
  ],
] as const)
  test.skipIf(skip)(`Chrome applies exact phone dimensions with ${name}`, async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () =>
        new Response(
          '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><p>Phone viewport</p>',
          { headers: { "Content-Type": "text/html" } },
        ),
    })
    const browser = await launchChrome(chrome as string, options)
    try {
      const page = await browser.open(server.url.href)
      await page.waitFor("document.body?.innerText.includes('Phone viewport')")
      const dimensions = await page.evaluate<{ width: number; height: number }>(
        "({ width: innerWidth, height: innerHeight })",
      )
      expect(dimensions).toEqual({
        width,
        height,
      })
      expect(page.errors).toEqual([])
    } finally {
      await browser.close()
      server.stop(true)
    }
  })
