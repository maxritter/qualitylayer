import { expect, test } from "bun:test"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { readLaunchBody } from "../../src/server/run-launch-files.ts"
import { builtUiAssetPath } from "../helpers/built-assets.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { ensureBuilt } from "../helpers/tmpRepo.ts"

function previewPdf() {
  const stream = "BT /F1 18 Tf 25 100 Td (Attachment preview fixture) Tj ET"
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ]
  let pdf = "%PDF-1.4\n"
  const offsets = [0]
  for (const [index, object] of objects.entries()) {
    offsets.push(pdf.length)
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
  }
  const start = pdf.length
  return `${pdf}xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`
}

test("New task and build transmit picked file bytes and retain them after refusal, in both themes", async () => {
  await ensureBuilt()
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome is required for launch attachment acceptance")
  const folder = await mkdtemp(join(tmpdir(), "ql-launch-files-browser-"))
  let server: ReturnType<typeof Bun.serve> | undefined
  let browser: Awaited<ReturnType<typeof launchChrome>> | undefined
  const geometry: unknown[] = []
  try {
    const bundle = await Bun.build({
      entrypoints: [resolve(import.meta.dir, "../fixtures/browser/launch-attachments.tsx")],
      outdir: folder,
      target: "browser",
    })
    if (!bundle.success) throw new AggregateError(bundle.logs, "Launch fixture build failed")
    const serveSource = await Bun.file(
      resolve(import.meta.dir, "../../src/server/serve-stream.ts"),
    ).text()
    const cspBlock = serveSource.slice(
      serveSource.indexOf("const SHELL_CSP = ["),
      serveSource.indexOf('].join("; ")', serveSource.indexOf("const SHELL_CSP = [")),
    )
    // The frame rule also lists the machines' loopback listeners, which this fixture does not use.
    const csp = [...cspBlock.matchAll(/["`]([^"`\n]+)["`]/g)]
      .map((match) => (match[1] ?? "").replace(` \${MACHINE_FRAME_SOURCES}`, ""))
      .join("; ")
    expect(csp).toContain("frame-src blob: data:")
    expect(csp).toContain("object-src 'none'")
    let received: Awaited<ReturnType<typeof readLaunchBody>> | undefined
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname
        if (path === "/api/agent-runs") {
          if (request.method === "POST") {
            received = await readLaunchBody(request, (value) => value.json())
            return Response.json(
              { error: "Could not start the fixture agent. Try again." },
              { status: 503 },
            )
          }
          return Response.json({
            supported: true,
            platform: "darwin",
            canStart: true,
            canConfigure: true,
            runs: [],
          })
        }
        if (path === "/fixture.js")
          return new Response(Bun.file(join(folder, "launch-attachments.js")))
        if (path === "/app.css")
          return new Response(Bun.file(builtUiAssetPath("app.css.bundle")), {
            headers: { "content-type": "text/css" },
          })
        if (path.endsWith(".css"))
          return new Response(Bun.file(join(folder, "launch-attachments.css")), {
            headers: { "content-type": "text/css" },
          })
        return new Response(
          '<!doctype html><html><head><title>Launch attachments</title><link rel="stylesheet" href="/app.css"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
          { headers: { "content-type": "text/html", "Content-Security-Policy": csp } },
        )
      },
    })
    browser = await launchChrome(chrome, { window: { width: 1024, height: 720 } })
    const evidence = process.env.QUALITYLAYER_LAUNCH_EVIDENCE
    if (evidence) await mkdir(evidence, { recursive: true })
    for (const surface of ["new", "build"])
      for (const theme of ["light", "dark"]) {
        const page = await browser.open(server.url.origin)
        await page.waitFor("typeof window.showLaunch==='function'")
        await page.evaluate(
          `document.documentElement.dataset.theme='${theme}';window.showLaunch('${surface}');true`,
        )
        await page.waitFor("!!document.querySelector('.q-launch-attachments input[type=file]')")
        await page.evaluate(
          `(() => {const input=document.querySelector('.q-launch-attachments input[type=file]'),data=new DataTransfer();data.items.add(new File(['exact browser log <script>window.previewExecuted=true</script>'], 'long-browser-session-request.log', {type:'text/plain'}));data.items.add(new File([${JSON.stringify(previewPdf())}],'task-brief.pdf',{type:'application/pdf'}));const canvas=document.createElement('canvas');canvas.width=640;canvas.height=360;const context=canvas.getContext('2d');context.fillStyle='#17212f';context.fillRect(0,0,640,360);context.fillStyle='#5da3e5';context.fillRect(32,32,576,40);context.fillStyle='#fff';context.font='28px sans-serif';context.fillText('Attachment preview fixture',42,140);context.fillStyle='#a1a1a1';context.font='20px sans-serif';context.fillText('Inspect the image, then return to your draft.',42,190);data.items.add(new File([Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]),c=>c.charCodeAt(0))],'example.png',{type:'image/png'}));input.files=data.files;input.dispatchEvent(new Event('change',{bubbles:true}));return true})()`,
        )
        await page.waitFor("document.querySelector('.q-launch-attachments img')?.naturalWidth>0")
        const requestBefore = await page.evaluate<string>(
          "document.querySelector('textarea')?.value",
        )
        for (const file of ["example.png", "task-brief.pdf", "long-browser-session-request.log"]) {
          await page.click(`[aria-label="Preview ${file}"]`)
          await page.waitFor("!!document.querySelector('[data-testid=attachment-preview]')")
          if (file.endsWith("png"))
            await page.waitFor(
              "document.querySelector('[data-testid=attachment-preview] img')?.naturalWidth>0",
            )
          if (file.endsWith("png")) {
            await page.click('[data-testid="attachment-preview"] button[aria-pressed]')
            await page.waitFor(
              "document.querySelector('.cm-preview-body')?.dataset.actual==='true'",
            )
            await page.click('[data-testid="attachment-preview"] button[aria-pressed]')
            await page.waitFor(
              "document.querySelector('.cm-preview-body')?.dataset.actual==='false'",
            )
          }
          if (file.endsWith("pdf")) {
            await page.waitFor(
              "document.querySelector('[data-testid=attachment-preview]')?.textContent.includes('PDF preview is unavailable in this view')",
            )
            expect(
              await page.evaluate<number>(
                "document.querySelectorAll('[data-testid=attachment-preview] iframe').length",
              ),
            ).toBe(0)
          }
          if (file.endsWith("log")) {
            await page.waitFor(
              "document.querySelector('[data-testid=attachment-preview] pre')?.textContent.includes('<script>')",
            )
            expect(await page.evaluate<boolean>("window.previewExecuted===true")).toBe(false)
          }
          for (const width of [390, 1024]) {
            await page.viewport(width, width === 390 ? 700 : 720)
            const capture = async (phase: string) => {
              const state = await page.evaluate(`(() => {
                const dialog=document.querySelector('[data-testid=attachment-preview]');
                const ref=document.createElement('div');ref.style.cssText='position:fixed;visibility:hidden;pointer-events:none;box-sizing:border-box;width:min(1400px,96vw);height:1px;';document.documentElement.append(ref);
                const referenceWidth=ref.getBoundingClientRect().width;ref.remove();
                const box=dialog?.getBoundingClientRect(),html=getComputedStyle(document.documentElement),body=getComputedStyle(document.body),css=dialog?getComputedStyle(dialog):null;
                return {found:!!dialog,innerWidth,clientWidth:document.documentElement.clientWidth,bodyClientWidth:document.body.clientWidth,referenceWidth,expectedClientWidth:Math.min(1400,document.documentElement.clientWidth*.96),
                  visualViewport:visualViewport?{width:visualViewport.width,scale:visualViewport.scale}:null,
                  box:box?{width:box.width,height:box.height,left:box.left,right:box.right}:null,
                  style:css?{width:css.width,maxWidth:css.maxWidth,transform:css.transform,scale:css.scale,zoom:css.zoom,inline:dialog.getAttribute('style')}:null,
                  root:{gutter:html.scrollbarGutter,overflow:html.overflow,width:html.width,inline:document.documentElement.getAttribute('style')},body:{gutter:body.scrollbarGutter,width:body.width,overflow:body.overflow,margin:body.margin},
                  dialogs:[...document.querySelectorAll('[role=dialog]')].map(node=>({testId:node.getAttribute('data-testid'),state:node.getAttribute('data-state'),title:node.getAttribute('aria-labelledby')}))};
              })()`)
              if (geometry.length >= 96)
                throw new Error("Attachment geometry probe exceeded its case bound")
              geometry.push({ phase, surface, theme, file, width, state })
              if (evidence)
                await Bun.write(join(evidence, "geometry.json"), JSON.stringify(geometry, null, 2))
              return state
            }
            await capture("before-predicate")
            // The dialog's 100 ms duration animates its width to the new window; measure it settled.
            // Resolve the fixed CSS contract independently: a stable root scrollbar gutter can
            // change vw without changing documentElement.clientWidth or innerWidth.
            await page
              .waitFor(
                "(() => {const d=document.querySelector('[data-testid=attachment-preview]');if(!d)return false;const ref=document.createElement('div');ref.style.cssText='position:fixed;visibility:hidden;pointer-events:none;box-sizing:border-box;width:min(1400px,96vw);height:1px;';document.documentElement.append(ref);const expected=ref.getBoundingClientRect().width;ref.remove();return Math.abs(d.getBoundingClientRect().width-expected)<1})()",
              )
              .catch(async (cause) => {
                const state = await capture("predicate-failed")
                throw new Error(
                  `Attachment preview resize: ${JSON.stringify({ surface, theme, file, width, state })}`,
                  { cause },
                )
              })
            await capture("predicate-matched")
            expect(
              await page.evaluate<boolean>(
                "(() => {const d=document.querySelector('[data-testid=attachment-preview]'),r=d.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&d.scrollWidth<=d.clientWidth+1})()",
              ),
            ).toBe(true)
            if (evidence)
              await Bun.write(
                join(evidence, `preview-${surface}-${theme}-${file}-${width}.png`),
                await page.screenshot(),
              )
          }
          await page.press("Escape")
          await page.waitFor("!document.querySelector('[data-testid=attachment-preview]')")
          await page.waitFor(
            `document.activeElement?.getAttribute('aria-label')===${JSON.stringify(`Preview ${file}`)}`,
          )
          expect(await page.evaluate<string>("document.querySelector('textarea')?.value")).toBe(
            requestBefore,
          )
          expect(
            await page.evaluate<number>(
              "document.querySelectorAll('.q-launch-attachments [aria-label^=Remove]').length",
            ),
          ).toBe(3)
        }
        await page.viewport(1024, 720)
        const action =
          surface === "new"
            ? ".q-nt-go .primary"
            : '[data-testid="implement-start"] .q-start-go .primary'
        await page.waitFor(`!document.querySelector('${action}')?.disabled`)
        await page.click(action)
        await page.waitFor(
          "document.querySelector('[role=alert]')?.textContent.includes('Try again')",
        )
        expect(received?.files.map((file) => file.name)).toEqual([
          "long-browser-session-request.log",
          "task-brief.pdf",
          "example.png",
        ])
        expect(new TextDecoder().decode(received?.files[0]?.bytes)).toBe(
          "exact browser log <script>window.previewExecuted=true</script>",
        )
        // The view is the server's to fill from the Default view setting.
        expect(received?.input).toMatchObject({ settings: { answers: "app" } })
        expect(JSON.stringify(received?.input)).not.toContain("agentView")
        expect(
          await page.evaluate<number>(
            "document.querySelectorAll('.q-launch-attachments [aria-label^=Remove]').length",
          ),
        ).toBe(3)
        expect(
          await page.evaluate<boolean>(
            "(() => {const x=document.querySelector('.q-launch-attachments');return x.scrollWidth<=x.clientWidth+1})()",
          ),
        ).toBe(true)
        for (const width of [1024, 1440]) {
          await page.viewport(width, width === 1024 ? 720 : 900)
          expect(
            await page.evaluate<boolean>("document.documentElement.scrollWidth<=innerWidth+1"),
          ).toBe(true)
          if (evidence)
            await Bun.write(
              join(evidence, `launch-${surface}-${theme}-${width}.png`),
              await page.screenshot(),
            )
        }
        await page.click('.q-launch-attachments [aria-label="Remove task-brief.pdf"]')
        await page.click(action)
        await page.waitFor("!document.querySelector('[aria-label=\"Remove task-brief.pdf\"]')")
        await page.waitFor(
          "document.querySelector('[role=alert]')?.textContent.includes('Try again')",
        )
        expect(received?.files.map((file) => file.name)).toEqual([
          "long-browser-session-request.log",
          "example.png",
        ])
      }
    for (const surface of ["task", "artifact"])
      for (const theme of ["light", "dark"]) {
        const page = await browser.open(server.url.origin)
        await page.waitFor("typeof window.showLaunch==='function'")
        await page.evaluate(
          `document.documentElement.dataset.theme='${theme}';window.showLaunch('${surface}');true`,
        )
        await page.waitFor("!!document.querySelector('.q-agent-launch')")
        if (surface === "artifact") await page.type("textarea", "Refine the attached source")
        const action =
          surface === "artifact"
            ? ".q-btn.primary"
            : '[data-testid="task-agent-launch"] .q-btn.primary'
        await page.click(action)
        await page.waitFor(
          "document.querySelector('[role=alert]')?.textContent.includes('Try again')",
        )
        // The view is the server's to fill from the Default view setting.
        expect(received?.input).toMatchObject({ settings: { answers: "app" } })
        expect(JSON.stringify(received?.input)).not.toContain("agentView")
        expect(
          await page.evaluate<boolean>(
            "(() => {const x=document.querySelector('.q-agent-launch');return x.scrollWidth<=x.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1})()",
          ),
        ).toBe(true)
        if (evidence)
          await Bun.write(
            join(evidence, `launch-${surface}-${theme}-340-column.png`),
            await page.screenshot(),
          )
      }
  } finally {
    await browser?.close()
    await server?.stop(true)
    await rm(folder, { recursive: true, force: true })
  }
})
