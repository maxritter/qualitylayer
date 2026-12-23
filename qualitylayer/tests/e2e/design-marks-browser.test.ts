import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { inlineCssText } from "../../scripts/ui-plugins.ts"
import { builtUiAssetPath } from "../helpers/built-assets.ts"
import { findChrome, launchChrome, type Page } from "../helpers/chrome.ts"

// A design artifact's screen draws an HTML artifact page's marks (a tag naming the part under the
// pointer, corner brackets on each chosen part, numbered pins once the words leave), and its header
// stays one row beside an open sidebar, at desktop widths in both themes.
let dir = ""
let server: ReturnType<typeof Bun.serve> | undefined

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "ql-design-marks-"))
  const built = await Bun.build({
    entrypoints: [resolve(import.meta.dir, "../fixtures/browser/design-marks.tsx")],
    outdir: dir,
    target: "browser",
    plugins: [inlineCssText],
  })
  if (!built.success) throw new AggregateError(built.logs, "Design fixture failed")
  // The fixture's own bundle carries the design viewer's styles as they are in this checkout; the
  // App's stylesheet gives the tokens and controls around them.
  const app = (await readFile(builtUiAssetPath("app.css.bundle"), "utf8")).replace(
    /[^{}]*\.ql-(?:des-|flow|check)[^{}]*\{[^{}]*\}/g,
    "",
  )
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname
      if (path === "/fixture.js") return new Response(Bun.file(join(dir, "design-marks.js")))
      if (path === "/fixture.css")
        return new Response(Bun.file(join(dir, "design-marks.css")), {
          headers: { "content-type": "text/css" },
        })
      if (path === "/app.css") return new Response(app, { headers: { "content-type": "text/css" } })
      return new Response(
        '<!doctype html><html><head><link rel="stylesheet" href="/app.css"><link rel="stylesheet" href="/fixture.css"></head><body style="margin:0"><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
        { headers: { "content-type": "text/html" } },
      )
    },
  })
})

afterAll(async () => {
  await server?.stop(true)
  if (dir) await rm(dir, { recursive: true, force: true })
})

const evidence = process.env.QL_EVIDENCE_DIR
const shot = async (page: Page, name: string) => {
  if (evidence) await writeFile(join(evidence, `design-marks-${name}.png`), await page.screenshot())
}

/** Every part of the header, and of the bar under it, shares its first row and stays inside it. */
const headRows = `(() => {
  const loose = (bar) => {
    const box = bar.getBoundingClientRect();
    const shown = [...bar.children].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
    const middle = box.top + box.height / 2;
    return shown.filter((r) => Math.abs(r.top + r.height / 2 - middle) > 4 || r.right > box.right + 1).length;
  };
  return [".dg-bar", ".av-chrome.av-tools, .av-chrome .av-tools"].map((bar) => loose(document.querySelector(bar)));
})()`

test("marks and a one-row header at 1024 and 1440 wide, light and dark", async () => {
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome required")
  const browser = await launchChrome(chrome, { window: { width: 1440, height: 760 } })
  try {
    const page = await browser.open(`${(server as ReturnType<typeof Bun.serve>).url.origin}/`)
    for (const width of [1024, 1440])
      for (const theme of ["light", "dark"] as const) {
        await page.viewport(width, 760)
        await page.reload()
        await page.waitFor("document.querySelector('[data-node-id=\"r_card_1\"]') !== null", 10_000)
        await page.evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`)

        // Beside the open sidebar the header keeps one row; its words fold to icons when tight.
        expect(await page.evaluate<number[]>(headRows)).toEqual([0, 0])

        // The part under the pointer: a dashed outline and a tag with its name and size.
        await page.hover('[data-node-id="r_card_2"]')
        await page.waitFor("document.querySelector('.ql-des-hover-tag') !== null", 5000)
        const tag = await page.evaluate<{ text: string; inside: boolean }>(`(() => {
          const tag = document.querySelector(".ql-des-hover-tag");
          const screen = document.querySelector(".ql-des-screen").getBoundingClientRect();
          const r = tag.getBoundingClientRect();
          return { text: tag.textContent, inside: r.left >= screen.left - 1 && r.right <= screen.right + 1 };
        })()`)
        expect(tag.text).toMatch(/^Card · Porto · Ribeira flat · \d+×\d+$/)
        expect(tag.inside).toBe(true)
        await shot(page, `${width}-${theme}-hover`)

        // A click chooses it: corner brackets, and the quick field opens under it.
        await page.click('[data-node-id="r_card_1"]')
        await page.evaluate(
          `document.querySelector('[data-node-id="r_card_3"]').dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey: true }))`,
        )
        await page.waitFor("document.querySelectorAll('.ql-des-num').length === 2", 5000)
        expect(
          await page.evaluate<number[]>(
            `[...document.querySelectorAll(".ql-des-sel")].map((sel) => sel.querySelectorAll(".ql-des-tick").length)`,
          ),
        ).toEqual([4, 4])
        await page.hover('[data-node-id="r_search"]')
        await page.waitFor("document.querySelector('.ql-des-hover-tag') !== null", 5000)
        await shot(page, `${width}-${theme}-chosen`)

        // Sent: each place keeps a numbered pin; the agent's revision turns them into checks.
        await page.type(".qa-text", "Show the nightly price under the total")
        await page.press("Enter")
        await page.waitFor("document.querySelectorAll('.ql-des-pin').length === 2", 5000)
        expect(
          await page.evaluate<string[]>(
            `[...document.querySelectorAll(".ql-des-pin")].map((pin) => pin.textContent)`,
          ),
        ).toEqual(["1", "2"])
        expect(await page.evaluate<number>("document.querySelectorAll('.ql-des-sel').length")).toBe(
          0,
        )
        await shot(page, `${width}-${theme}-pins`)
        await page.evaluate("window.designFixture.revise()")
        await page.waitFor(
          "[...document.querySelectorAll('.ql-des-pin')].every((pin) => pin.textContent === '✓')",
          5000,
        )

        // The sidebar closed: the words come back beside the icons, still one row.
        await page.click('[data-testid="artifact-rail-close"]')
        expect(await page.evaluate<number[]>(headRows)).toEqual([0, 0])
        await shot(page, `${width}-${theme}-closed`)
      }
  } finally {
    await browser.close()
  }
})
