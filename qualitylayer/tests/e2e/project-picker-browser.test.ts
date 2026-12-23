import { expect, test } from "bun:test"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { builtUiAssetPath } from "../helpers/built-assets.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"

test("project folder menu bounds long paths and supports search, keyboard selection and stale-folder removal", async () => {
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome is required")
  const dir = await mkdtemp(join(tmpdir(), "ql-project-picker-"))
  const built = await Bun.build({
    entrypoints: [resolve(import.meta.dir, "../fixtures/browser/project-picker.tsx")],
    outdir: dir,
    target: "browser",
  })
  if (!built.success) throw new AggregateError(built.logs, "Picker fixture failed")
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname
      if (path === "/fixture.js") return new Response(Bun.file(join(dir, "project-picker.js")))
      if (path === "/fixture.css")
        return new Response(Bun.file(join(dir, "project-picker.css")), {
          headers: { "content-type": "text/css" },
        })
      if (path === "/app.css")
        return new Response(Bun.file(builtUiAssetPath("app.css.bundle")), {
          headers: { "content-type": "text/css" },
        })
      return new Response(
        '<!doctype html><html><head><title>Project picker acceptance</title><link rel="stylesheet" href="/app.css"><link rel="stylesheet" href="/fixture.css"></head><body style="margin:0"><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
        { headers: { "content-type": "text/html" } },
      )
    },
  })
  const browser = await launchChrome(chrome, { window: { width: 1024, height: 720 } })
  try {
    const evidence = process.env.QUALITYLAYER_PICKER_EVIDENCE
    if (evidence) await mkdir(evidence, { recursive: true })
    for (const width of [320, 560])
      for (const theme of ["light", "dark"]) {
        const page = await browser.open(`${server.url.origin}/?width=${width}`)
        await page.waitFor("!!document.querySelector('.q-project-trigger')")
        expect(
          await page.evaluate<number>(
            "document.querySelector('#picker-fixture').getBoundingClientRect().width",
          ),
        ).toBe(width)
        await page.evaluate(`document.documentElement.dataset.theme='${theme}';true`)
        await page.click(".q-project-trigger")
        await page.waitFor("!!document.querySelector('.q-project-options')")
        expect(
          await page.evaluate<boolean>(
            "(() =>{const m=document.querySelector('.q-project-menu'),o=document.querySelector('.q-project-options'),r=m.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&m.scrollWidth<=m.clientWidth+1&&o.clientHeight<=281&&o.scrollHeight>o.clientHeight&&[...o.querySelectorAll('small')].every(n=>n.getBoundingClientRect().height<20)&&!o.textContent.includes('checkout-29')})()",
          ),
        ).toBe(true)
        expect(
          await page.evaluate<boolean>(
            "[...document.querySelectorAll('.q-project-group')].every(heading=>heading.title===heading.textContent&&heading.closest('fieldset').getAttribute('aria-label')===heading.textContent)",
          ),
        ).toBe(true)
        if (evidence)
          await Bun.write(
            join(evidence, `project-picker-${theme}-${width}.png`),
            await page.screenshot(),
          )
        await page.type(
          "input[aria-label='Search projects or folders']",
          "customer-billing-platform-and-subscription-services/checkout-18",
        )
        await page.waitFor(
          "document.querySelectorAll('.q-project-options [role=option]').length===1",
        )
        await page.press("Enter")
        await page.waitFor("!document.querySelector('.q-project-menu')")
        expect(
          await page.evaluate<string>(
            "document.querySelector('.q-project-trigger small').textContent",
          ),
        ).toContain("checkout-18")
        await page.click(".q-project-trigger")
        await page.waitFor("!!document.querySelector('.q-project-menu')")
        // The menu moves focus to its search field as it opens; keys go there once it has.
        await page.waitFor(
          "document.activeElement === document.querySelector('input[aria-label=\"Search projects or folders\"]')",
        )
        await page.press("ArrowDown")
        await page.press("Enter")
        await page.waitFor("!document.querySelector('.q-project-menu')")
        expect(
          await page.evaluate<string>(
            "document.querySelector('.q-project-trigger small').textContent",
          ),
        ).toContain("checkout-19")
      }
  } finally {
    await browser.close()
    await server.stop(true)
    await rm(dir, { recursive: true, force: true })
  }
})
