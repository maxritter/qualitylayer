import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { webkit } from "@playwright/test"
import { builtUiAssetPath } from "../helpers/built-assets.ts"
import { findChrome } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"

for (const engine of (process.env.QUALITYLAYER_UI_WEBKIT === "1"
  ? ["chromium", "webkit"]
  : ["chromium"]) as ("chromium" | "webkit")[])
  test(`wide recorded terminal output stays contained and scrolls by keyboard in ${engine}`, async () => {
    const chrome = findChrome()
    if (!chrome) throw new Error("Chrome is required for document overflow geometry")
    const folder = await mkdtemp(join(tmpdir(), "ql-document-overflow-"))
    const built = await Bun.build({
      entrypoints: [resolve(import.meta.dir, "../fixtures/browser/document-code-overflow.tsx")],
      outdir: folder,
      target: "browser",
      plugins: [
        {
          name: "inline-css",
          setup(build) {
            build.onResolve({ filter: /\.css\?inline$/ }, (args) => ({
              path: resolve(dirname(args.importer), args.path.replace(/\?inline$/, "")),
              namespace: "inline-css",
            }))
            build.onLoad({ filter: /./, namespace: "inline-css" }, async (args) => ({
              contents: await Bun.file(args.path).text(),
              loader: "text",
            }))
          },
        },
      ],
    })
    if (!built.success) throw new AggregateError(built.logs, "Document fixture build failed")
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const path = new URL(request.url).pathname
        if (path === "/fixture.js")
          return new Response(Bun.file(join(folder, "document-code-overflow.js")))
        if (path === "/app.css")
          return new Response(Bun.file(builtUiAssetPath("app.css.bundle")), {
            headers: { "content-type": "text/css" },
          })
        return new Response(
          '<!doctype html><html><head><link rel="stylesheet" href="/app.css"></head><body style="overflow:auto"><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
          { headers: { "content-type": "text/html" } },
        )
      },
    })
    const scrollbarStyles = await Bun.file(
      resolve(import.meta.dir, "../../src/ui/reader/code-scrollbars.css"),
    ).text()
    const browser =
      engine === "webkit"
        ? await webkit.launch({ headless: true })
        : await chromium.launch({ executablePath: chrome, headless: true })
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
      await page.goto(server.url.origin)
      await page.evaluate(`(() => {
        const events=[];window.__codeScrollEvents=events;
        const ids=new WeakMap();let nextId=0;
        const record=(event)=>{
          const pre=document.querySelector('pre');if(!pre)return;
          if(!ids.has(pre))ids.set(pre,++nextId);
          events.push({type:event.type,key:event.key,defaultPrevented:event.defaultPrevented,isTrusted:event.isTrusted,at:performance.now(),
            case:document.querySelector('[data-testid=code-column]')?.dataset.case,id:ids.get(pre),scrollLeft:pre.scrollLeft,active:document.activeElement===pre});
          if(events.length>80)events.shift();
        };
        document.addEventListener('keydown',event=>queueMicrotask(()=>record(event)));
        document.addEventListener('scroll',record,true);
        document.addEventListener('scrollend',record,true);
      })()`)
      await page.addStyleTag({ content: scrollbarStyles })
      await page.waitForFunction("typeof window.setDocumentCodeCase==='function'")
      for (const [viewport, height] of [
        [1440, 900],
        [1024, 720],
      ]) {
        await page.setViewportSize({ width: viewport ?? 1440, height: height ?? 900 })
        for (const theme of ["light", "dark"])
          for (const surface of ["plan", "verify", "reader"])
            for (const width of [360, 560, 760]) {
              const value = { surface, width }
              await page.evaluate(
                `document.documentElement.dataset.theme='${theme}';window.setDocumentCodeCase(${JSON.stringify(value)});true`,
              )
              await page.waitForFunction(
                `document.querySelector('[data-testid="code-column"]')?.dataset.case===${JSON.stringify(JSON.stringify(value))}&&document.querySelector('pre')?.textContent.includes('END-OF-LINE')`,
              )
              const geometry = await page.evaluate<{
                width: number
                column: number
                scrollWidth: number
                clientWidth: number
                overflow: string
                tabIndex: number
                scrollbar: number
                text: boolean
              }>(
                `(()=>{const pre=document.querySelector('pre');const column=document.querySelector('[data-testid="code-column"]');pre.focus();pre.scrollLeft=0;const r=pre.getBoundingClientRect(),c=column.getBoundingClientRect();return {width:r.width,column:c.width,scrollWidth:pre.scrollWidth,clientWidth:pre.clientWidth,overflow:getComputedStyle(pre).overflowX,tabIndex:pre.tabIndex,scrollbar:pre.offsetHeight-pre.clientHeight-2,text:pre.textContent.endsWith('second line\\n')}})()`,
              )
              expect(geometry.width).toBeLessThanOrEqual(width + 1)
              expect(geometry.scrollWidth).toBeGreaterThan(geometry.clientWidth)
              expect(geometry.overflow).toMatch(/auto|scroll/)
              expect(geometry.tabIndex).toBe(0)
              expect(
                await page
                  .locator("pre")
                  .evaluate((pre) => getComputedStyle(pre, "::-webkit-scrollbar").height),
              ).toBe("8px")
              if (viewport === 1024 && theme === "dark" && surface === "plan" && width === 560) {
                await page.screenshot({ path: join(folder, `ql-code-scrollbar-${engine}.png`) })
              }
              expect(geometry.text).toBe(true)
              // The screenshot and style reads above can move focus; the key must reach the pre itself.
              const where = `${theme} ${surface} ${width}px at ${viewport ?? 1440}`
              await page.locator("pre").focus()
              expect({
                where,
                focused: await page.evaluate(
                  "document.activeElement===document.querySelector('pre')",
                ),
              }).toEqual({ where, focused: true })
              // The pre is reused between cases, and a key scroll glides: the glide of the case before
              // could still be running when this case reset the position, and it swallowed this key
              // (macOS CI, twice in a row). The pre rests before the key is pressed.
              await page.evaluate(
                `new Promise((resolve)=>{const pre=document.querySelector('pre');let rest=0;const tick=()=>{if(pre.scrollLeft!==0){pre.scrollLeft=0;rest=0}else rest++;rest>=6?resolve(true):requestAnimationFrame(tick)};tick()})`,
              )
              await page.keyboard.press("ArrowRight")
              await page
                .waitForFunction("document.querySelector('pre').scrollLeft>0")
                .catch(async (error: unknown) => {
                  const state = await page.evaluate(
                    "(()=>{const pre=document.querySelector('pre');const css=getComputedStyle(pre);return {scrollLeft:pre.scrollLeft,scrollWidth:pre.scrollWidth,clientWidth:pre.clientWidth,active:document.activeElement?.tagName,box:pre.getBoundingClientRect().toJSON(),overflow:css.overflowX,direction:css.direction,scrollBehavior:css.scrollBehavior,events:window.__codeScrollEvents}})()",
                  )
                  if (process.env.QUALITYLAYER_CI_DIAGNOSTICS)
                    await Bun.write(
                      join(process.env.QUALITYLAYER_CI_DIAGNOSTICS, `code-scroll-${engine}.json`),
                      JSON.stringify({ where, state }),
                    )
                  throw new Error(
                    `ArrowRight did not scroll (${where}): ${JSON.stringify(state)}`,
                    {
                      cause: error,
                    },
                  )
                })
            }
      }
    } finally {
      await browser.close()
      server.stop(true)
      await rm(folder, { recursive: true, force: true })
    }
  })
