import { expect, test } from "bun:test"
import { join } from "node:path"
import { findChrome, launchChrome } from "../helpers/chrome.ts"

const reference = process.env.QUALITYLAYER_REFERENCE_DIR
test.skipIf(!reference)("inspect the frozen docs frames locally in a real browser", async () => {
  const directory = reference as string
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      const path =
        decodeURIComponent(new URL(request.url).pathname).replace(/^\//, "") ||
        "Interaction Rethink.dc.html"
      if (path.includes("..")) return new Response("Missing", { status: 404 })
      if (!(await Bun.file(join(directory, path)).exists()))
        return new Response("Missing", { status: 404 })
      const file = Bun.file(join(directory, path))
      // The Claude Design runtime hides x-dc until its hosted React renderer starts.
      // This frozen comparison is static HTML; render its markup without that runtime.
      const body = path.endsWith(".html")
        ? (await file.text()).replace('<script src="./support.js"></script>', "")
        : file
      return new Response(body, {
        headers: {
          "content-type": file.type,
          "content-security-policy":
            "default-src 'self' data:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self' data:",
        },
      })
    },
  })
  const browser = await launchChrome(findChrome() as string, {
    window: { width: 1440, height: 1100 },
  })
  try {
    const page = await browser.open(`http://127.0.0.1:${server.port}/`)
    await page.waitFor("document.getElementById('11a')")
    await page.waitFor("document.getElementById('11a').getBoundingClientRect().height > 100")
    for (const frame of ["0a", "3a", "3b", "11a", "11b", "11c", "11d", "12a", "12b"]) {
      const text = await page.evaluate<string>(`document.getElementById('${frame}').textContent`)
      expect(text.length).toBeGreaterThan(100)
      await page.evaluate(`document.getElementById('${frame}').scrollIntoView({block:'start'})`)
      await Bun.sleep(80)
      if (process.env.QUALITYLAYER_DOCS_SHOTS)
        await Bun.write(
          `${process.env.QUALITYLAYER_DOCS_SHOTS}/reference-${frame}.png`,
          await page.screenshot(),
        )
    }
  } finally {
    await browser.close()
    server.stop(true)
  }
})
