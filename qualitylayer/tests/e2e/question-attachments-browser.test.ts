import { expect, test } from "bun:test"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { builtUiAssetPath } from "../helpers/built-assets.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { ensureBuilt } from "../helpers/tmpRepo.ts"

test("both question composers retain files on refusal and fit narrow content in both themes", async () => {
  await ensureBuilt()
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome is required for answer attachment acceptance")
  const folder = await mkdtemp(join(tmpdir(), "ql-answer-files-"))
  const built = await Bun.build({
    entrypoints: [resolve(import.meta.dir, "../fixtures/browser/question-choice-layout.tsx")],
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
  if (!built.success) throw new AggregateError(built.logs, "Attachment fixture build failed")
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname
      if (path === "/fixture.js")
        return new Response(Bun.file(join(folder, "question-choice-layout.js")))
      if (path === "/app.css")
        return new Response(Bun.file(builtUiAssetPath("app.css.bundle")), {
          headers: { "content-type": "text/css" },
        })
      return new Response(
        '<!doctype html><html lang="en"><head><title>Answer attachments</title><link rel="stylesheet" href="/app.css"></head><body style="overflow:auto"><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
        { headers: { "content-type": "text/html" } },
      )
    },
  })
  const browser = await launchChrome(chrome, { window: { width: 1440, height: 900 } })
  try {
    const page = await browser.open(server.url.origin)
    await page.waitFor("typeof window.setLayoutCase==='function'")
    const evidence = process.env.QUALITYLAYER_ANSWER_EVIDENCE
    if (evidence) await mkdir(evidence, { recursive: true })
    for (const surface of ["focus", "batch"])
      for (const theme of ["light", "dark"])
        for (const width of [360, 700]) {
          await page.evaluate(
            `document.documentElement.dataset.theme='${theme}';window.sent=null;window.rejectSend=true;window.setLayoutCase({surface:'${surface}',width:${width},count:3,grade:2,multi:false});true`,
          )
          await page.waitFor(
            `document.querySelector('[data-testid=layout-column]').dataset.case.includes('"surface":"${surface}"')&&!!document.querySelector('.question-composer')`,
          )
          await page.evaluate(
            `(() => {const input=document.querySelector('input[type=file]'),data=new DataTransfer();data.items.add(new File(['request log'], 'long-request-name-with-useful-context.log',{type:'text/plain'}));data.items.add(new File(['%PDF-1.7\\nfixture'],'details.pdf',{type:'application/pdf'}));data.items.add(new File([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jq1cAAAAASUVORK5CYII='), c=>c.charCodeAt(0))], 'example.png', {type:'image/png'}));input.files=data.files;input.dispatchEvent(new Event('change',{bubbles:true}));return true})()`,
          )
          await page.waitFor(
            "document.querySelector('.question-composer').textContent.includes('details.pdf')&&!document.querySelector('.question-composer-send').disabled",
          )
          await page.waitFor("document.querySelector('.question-composer img')?.naturalWidth>0")
          await page.click(".question-composer-send")
          await page.waitFor(
            "document.querySelector('.question-composer [role=alert]')?.textContent.includes('Try again')",
          )
          expect(await page.evaluate<string[]>("window.filesSent")).toEqual([
            "long-request-name-with-useful-context.log",
            "details.pdf",
            "example.png",
          ])
          expect(
            await page.evaluate<boolean>(
              "document.querySelector('.question-composer').textContent.includes('details.pdf')",
            ),
          ).toBe(true)
          const geometry = await page.evaluate<boolean>(
            `(() => { const c=document.querySelector('.question-composer'),r=c.getBoundingClientRect(),send=c.querySelector('.question-composer-send').getBoundingClientRect();return c.scrollWidth<=c.clientWidth+1&&send.right<=r.right+1&&send.left>=r.left&&send.width>=44})()`,
          )
          expect(geometry, `${surface} ${theme} ${width}`).toBe(true)
          if (evidence)
            await Bun.write(
              join(evidence, `answer-${surface}-${theme}-${width}.png`),
              await page.screenshot(),
            )
          await page.evaluate("window.rejectSend=false;true")
          await page.click(".question-composer-send")
          await page.waitFor("!document.querySelector('.question-composer [role=alert]')")
          expect(await page.evaluate<string[]>("window.filesSent")).toHaveLength(3)
          // A new question owns a new draft; prior attachments must not leak into it.
          await page.evaluate(
            `window.setLayoutCase({surface:'${surface}',width:${width},count:4,grade:2,multi:false});true`,
          )
          await page.waitFor(
            "document.querySelectorAll('[data-testid=batch-choice],[data-testid=focus-choice]').length===4",
          )
          expect(
            await page.evaluate<boolean>(
              "document.querySelector('.question-composer-send').disabled",
            ),
          ).toBe(true)
        }
  } finally {
    await browser.close()
    server.stop(true)
    await rm(folder, { recursive: true, force: true })
  }
})
