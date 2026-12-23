import { expect, test } from "bun:test"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { findChrome, launchChrome } from "../helpers/chrome.ts"

test("the App embedding policy keeps offline artifact, reader and attachment views while refusing same-origin framed routes", async () => {
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome required for offline frame compatibility")
  const dir = await mkdtemp(join(tmpdir(), "ql-offline-frame-"))
  let server: ReturnType<typeof Bun.serve> | undefined
  let browser: Awaited<ReturnType<typeof launchChrome>> | undefined
  try {
    const source = await readFile(
      resolve(import.meta.dir, "../../src/server/serve-stream.ts"),
      "utf8",
    )
    const block = source.slice(
      source.indexOf("const SHELL_CSP = ["),
      source.indexOf('].join("; ")', source.indexOf("const SHELL_CSP = [")),
    )
    // The frame rule also lists the machines' loopback listeners, which this fixture does not use.
    const policy = [...block.matchAll(/["`]([^"`\n]+)["`]/g)]
      .map((match) => (match[1] ?? "").replace(" ${MACHINE_FRAME_SOURCES}", ""))
      .join("; ")
    expect(policy.split("; ").find((directive) => directive.startsWith("frame-src "))).toBe(
      "frame-src blob: data:",
    )
    const originalPolicy = policy.replace("frame-src blob: data:", "frame-src 'self' blob: data:")
    const built = await Bun.build({
      entrypoints: [resolve(import.meta.dir, "../fixtures/browser/offline-frames.tsx")],
      outdir: dir,
      target: "browser",
    })
    if (!built.success) throw new AggregateError(built.logs, "Offline fixture failed")
    const requests = new Map<string, number>()
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const url = new URL(request.url)
        if (url.pathname === "/frame-compatibility/destination") {
          const key = url.searchParams.get("case") ?? ""
          requests.set(key, (requests.get(key) ?? 0) + 1)
          return new Response("<h1>Locally served fixture document</h1>", {
            headers: { "content-type": "text/html" },
          })
        }
        if (url.pathname === "/fixture.js")
          return new Response(Bun.file(join(dir, "offline-frames.js")))
        if (url.pathname === "/fixture.css")
          return new Response(Bun.file(join(dir, "offline-frames.css")), {
            headers: { "content-type": "text/css" },
          })
        return new Response(
          '<!doctype html><html><head><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
          {
            headers: {
              "content-type": "text/html",
              "content-security-policy":
                url.searchParams.get("case") === "original" ? originalPolicy : policy,
            },
          },
        )
      },
    })
    browser = await launchChrome(chrome, { window: { width: 1024, height: 900 } })
    for (const mode of ["original", "offline"]) {
      const page = await browser.open(`${server.url.origin}/?case=${mode}`)
      await page.waitFor(
        "['local','reader','fenced','blob','data'].every(name=>window.frameReady.includes(name))",
      )
      await page.waitFor("window.copyImage?.startsWith('data:image/png')")
      expect(
        await page.evaluate<boolean>(
          "document.querySelector('iframe[title=\"Local artifact compatibility\"]').sandbox.value==='allow-scripts'",
        ),
      ).toBe(true)
      await page.click('button[aria-label="Preview offline-image.png"]')
      await page.waitFor(
        "document.querySelector('[data-testid=attachment-preview] img')?.naturalWidth===1",
      )
      await page.press("Escape")
      await page.waitFor("!document.querySelector('[data-testid=attachment-preview]')")
      await page.click('button[aria-label="Preview offline-brief.pdf"]')
      await page.waitFor(
        "document.querySelector('[data-testid=attachment-preview]')?.textContent.includes('PDF preview is unavailable')",
      )
      expect(
        await page.evaluate<boolean>(
          "document.querySelector('[data-testid=attachment-preview] a[download=\"offline-brief.pdf\"]').href.startsWith('blob:')",
        ),
      ).toBe(true)
      expect(
        await page.evaluate<number>(
          "document.querySelectorAll('[data-testid=attachment-preview] iframe').length",
        ),
      ).toBe(0)
      await page.press("Escape")
      await page.waitFor("!document.querySelector('[data-testid=attachment-preview]')")
      await page.click('iframe[title="Local navigation compatibility"]')
      if (mode === "original") {
        const deadline = Date.now() + 20_000
        while (!requests.get(mode) && Date.now() < deadline) await Bun.sleep(10)
        expect(requests.get(mode)).toBe(1)
      } else {
        await page.waitFor(
          "window.frameRefusals.some(url=>url.includes('/frame-compatibility/destination'))",
        )
        expect(requests.get(mode) ?? 0).toBe(0)
      }
    }
  } finally {
    await browser?.close()
    server?.stop(true)
    await rm(dir, { recursive: true, force: true })
  }
}, 30_000)
