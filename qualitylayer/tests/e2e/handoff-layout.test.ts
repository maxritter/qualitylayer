import { expect, test } from "bun:test"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { builtUiAssetPath } from "../helpers/built-assets.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { ensureBuilt } from "../helpers/tmpRepo.ts"

test("Run it in my own agent wraps complete task and artifact requests and paths in its dialog beside narrow sidebars", async () => {
  await ensureBuilt()
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome is required for handoff verification")
  const folder = await mkdtemp(join(tmpdir(), "ql-handoff-layout-"))
  const built = await Bun.build({
    entrypoints: [resolve(import.meta.dir, "../fixtures/browser/handoff-layout.tsx")],
    outdir: folder,
    target: "browser",
    naming: { entry: "[name].[ext]", chunk: "[name]-[hash].[ext]", asset: "[name]-[hash].[ext]" },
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
  if (!built.success) {
    await rm(folder, { recursive: true, force: true })
    throw new AggregateError(built.logs, "Handoff fixture failed")
  }
  const css = await Bun.file(builtUiAssetPath("app.css.bundle")).text()
  const local = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname
      if (path === "/fixture.js") return new Response(Bun.file(join(folder, "handoff-layout.js")))
      if (path.endsWith(".css"))
        return new Response(
          `${css}\n${await Bun.file(join(folder, "handoff-layout.css")).text()}`,
          { headers: { "content-type": "text/css" } },
        )
      return new Response(
        '<!doctype html><html lang="en"><head><title>Agent handoff</title><link rel="stylesheet" href="/app.css"></head><body style="overflow:auto"><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
        { headers: { "content-type": "text/html" } },
      )
    },
  })
  // The two viewports each have a browser of their own and run side by side; the checks after them
  // read the 1024 px page, where the sequential run ended.
  const browser = await launchChrome(chrome, { window: { width: 1440, height: 900 } })
  const wideBrowser = await launchChrome(chrome, { window: { width: 1440, height: 900 } })
  try {
    const out = process.env.QUALITYLAYER_HANDOFF_EVIDENCE
    if (out) await mkdir(out, { recursive: true })
    let cases = 0
    const walk = async (host: typeof browser, viewport: number, height: number) => {
      const page = await host.open(local.url.origin)
      await page.waitFor("typeof window.setHandoffCase==='function'")
      await page.viewport(viewport, height)
      for (const theme of ["light", "dark"])
        for (const width of [280, 360, 520])
          for (const surface of ["plan", "verify", "artifact"]) {
            const value = { surface, width }
            await page.evaluate(
              // As the App sets a theme: its data-theme, the dark class the dialog primitives read, and the scheme.
              `document.documentElement.dataset.theme='${theme}';document.documentElement.classList.toggle('dark','${theme}'==='dark');document.documentElement.style.colorScheme='${theme}';window.failHandoffCopy=false;window.setHandoffCase(${JSON.stringify(value)});true`,
            )
            await page.waitFor(
              `document.querySelector('[data-testid=handoff-column]').dataset.case===${JSON.stringify(JSON.stringify(value))}`,
            )
            if (surface === "artifact")
              await page.type(
                "[role=dialog] textarea",
                "Make the handoff easy to read in the current artifact folder.",
                { replace: true },
              )
            await page.click("[data-testid=handoff-copy]")
            await page.waitFor(
              "document.querySelector('[data-testid=handoff-request] [role=status]')",
            )
            const read = await page.evaluate<{
              request: string
              copied: string
              path: string
              overflow: boolean
              within: boolean
              height: number
              primary: number
            }>(`(() => {
                const column=document.querySelector('[role=dialog]'), body=column.querySelector('.q-launch-prompt-body'), chip=column.querySelector('[data-testid=handoff-path]');
          const rect=column.getBoundingClientRect(), b=body.getBoundingClientRect(), c=chip.getBoundingClientRect();
          return {request:body.textContent,copied:window.copiedHandoff,path:chip.dataset.path,overflow:body.scrollWidth>body.clientWidth+1||c.left<rect.left-1||c.right>rect.right+1||document.documentElement.scrollWidth>innerWidth+1,within:b.left>=rect.left&&b.right<=rect.right+1,height:b.height,primary:column.querySelectorAll('button.primary').length};
        })()`)
            expect(read.request).toBe(read.copied)
            expect(read.request.length).toBeGreaterThan(300)
            expect(read.path.length).toBeGreaterThan(300)
            expect(read.overflow, `${surface} ${width} ${theme}`).toBe(false)
            expect(read.within).toBe(true)
            expect(read.height).toBeLessThanOrEqual(322)
            expect(read.primary).toBe(1)
            // The folder chip copies the complete path (it shows the folder name only).
            await page.click("[data-testid=handoff-path]")
            expect(await page.evaluate<string>("window.copiedHandoff")).toBe(read.path)
            if (out && viewport === 1024 && width !== 360 && surface !== "verify") {
              await page.evaluate("window.scrollTo(0,0);true")
              await Bun.write(
                join(out, `${surface}-${theme}-${width}.png`),
                await page.screenshot(),
              )
            }
            cases++
          }
      return page
    }
    const [, page] = await Promise.all([walk(wideBrowser, 1440, 900), walk(browser, 1024, 720)])
    await page.evaluate("document.querySelector('.q-launch-prompt-body').focus();true")
    await page.press("End")
    await page.waitFor("document.querySelector('.q-launch-prompt-body').scrollTop>0")
    await page.evaluate(
      await Bun.file(resolve(import.meta.dir, "../../node_modules/axe-core/axe.min.js")).text(),
    )
    for (const theme of ["light", "dark"]) {
      await page.evaluate(
        // The dialog's colour transition would otherwise still show the previous theme to axe.
        `document.documentElement.dataset.theme='${theme}';document.documentElement.classList.toggle('dark','${theme}'==='dark');document.documentElement.style.colorScheme='${theme}';document.getAnimations().forEach((a)=>a.finish());true`,
      )
      const violations = await page.evaluate<{ id: string; impact: string }[]>(
        "(async()=>{const result=await axe.run(document.querySelector('[role=dialog]'),{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}});return result.violations.map(({id,impact})=>({id,impact}));})()",
      )
      expect(violations, `artifact handoff ${theme}`).toEqual([])
    }
    await page.evaluate("window.failHandoffCopy=true;true")
    await page.click("[data-testid=handoff-copy]")
    await page.waitFor("document.querySelector('[data-testid=handoff-request] [role=alert]')")
    expect(
      await page.evaluate<boolean>(
        "Boolean(document.querySelector('.q-launch-prompt-body')?.textContent.length>300)&&!document.querySelector('[data-testid=handoff-request] [role=status]')",
      ),
    ).toBe(true)
    if (out) await Bun.write(join(out, "geometry.json"), JSON.stringify({ cases }, null, 2))
  } finally {
    await wideBrowser.close()
    await browser.close()
    local.stop(true)
    await rm(folder, { recursive: true, force: true })
  }
})
