import { expect, test } from "bun:test"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { builtUiAssetPath } from "../helpers/built-assets.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"

async function footerFixture() {
  const dir = await mkdtemp(join(tmpdir(), "ql-footer-browser-"))
  const built = await Bun.build({
    entrypoints: [resolve(import.meta.dir, "../fixtures/browser/footer-conversation.tsx")],
    outdir: dir,
    target: "browser",
  })
  if (!built.success) throw new AggregateError(built.logs, "Footer fixture failed")
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname
      if (path === "/fixture.js") return new Response(Bun.file(join(dir, "footer-conversation.js")))
      if (path === "/fixture.css")
        return new Response(Bun.file(join(dir, "footer-conversation.css")), {
          headers: { "content-type": "text/css" },
        })
      if (path === "/app.css")
        return new Response(Bun.file(builtUiAssetPath("app.css.bundle")), {
          headers: { "content-type": "text/css" },
        })
      if (path.startsWith("/api/")) return Response.json([])
      return new Response(
        '<!doctype html><html><head><title>Footer acceptance</title><link rel="stylesheet" href="/app.css"><link rel="stylesheet" href="/fixture.css"></head><body style="margin:0"><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
        { headers: { "content-type": "text/html" } },
      )
    },
  })
  return { dir, server }
}

test("compact footer fits both contexts/themes; child is read-only and navigation preserves main draft and scroll", async () => {
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome required")
  const { dir, server } = await footerFixture()
  const browser = await launchChrome(chrome, { window: { width: 1024, height: 720 } })
  try {
    const evidence = process.env.QUALITYLAYER_FOOTER_EVIDENCE
    if (evidence) await mkdir(evidence, { recursive: true })
    for (const context of ["workflow", "artifact"])
      for (const theme of ["light", "dark"])
        for (const width of [320, 340, 520]) {
          const page = await browser.open(
            `${server.url.origin}/?context=${context}&width=${width}&long=1`,
          )
          await page.waitFor("!!document.querySelector('.cv-worker-row')")
          await page.evaluate(`document.documentElement.dataset.theme='${theme}';true`)
          expect(
            await page.evaluate<number>(
              "document.querySelector('#root').firstElementChild.getBoundingClientRect().width",
            ),
          ).toBe(width)
          expect(
            await page.evaluate<boolean>(
              "(() => {const m=document.querySelector('.cv-session-meta'),s=m.querySelector('.cv-pick'),c=m.querySelector('.cv-ctx'),r=m.getBoundingClientRect();return m.scrollWidth<=m.clientWidth+1&&Math.abs((s.getBoundingClientRect().y+s.getBoundingClientRect().height/2)-(c.getBoundingClientRect().y+c.getBoundingClientRect().height/2))<1&&r.bottom<=innerHeight})()",
            ),
          ).toBe(true)
          expect(
            await page.evaluate<boolean>(
              "!document.querySelector('.cv-strip')&&document.querySelector('.cv-input').contains(document.querySelector('.cv-input-actions button[type=submit]'))",
            ),
          ).toBe(true)
          expect(
            await page.evaluate<boolean>(
              "(() => {const buttons=[...document.querySelector('.cv-send-actions').children].map(button=>button.getBoundingClientRect());return buttons.every(rect=>Math.abs(rect.y-buttons[0].y)<1)})()",
            ),
          ).toBe(true)
          await page.type("textarea", "Keep my unsent message")
          await page.evaluate(
            "document.querySelector('.cv-log').scrollTop=100;document.querySelector('.cv-log').dispatchEvent(new Event('scroll'));true",
          )
          // The virtual list measures the turns it draws and moves the offset to keep the reader's place:
          // the place to keep is the one it settles on.
          let before = -1
          let settled = 0
          for (let tries = 0; settled < 3 && tries < 40; tries++) {
            await new Promise((resolve) => setTimeout(resolve, 150))
            const now = await page.evaluate<number>("document.querySelector('.cv-log').scrollTop")
            settled = now === before ? settled + 1 : 0
            before = now
          }
          expect(settled, "the log's scroll position settles").toBe(3)
          await page.click(".cv-worker-row")
          await page.waitFor(
            "document.querySelector('.cv-child-panel')?.textContent.includes('duplicate guard')",
          )
          expect(
            await page.evaluate<number>(
              "document.querySelectorAll('.cv-child-panel textarea').length",
            ),
          ).toBe(0)
          expect(
            await page.evaluate<boolean>(
              "document.querySelector('.cv-child-panel').textContent.includes('Read-only · managed by main agent')",
            ),
          ).toBe(true)
          if (evidence && context === "workflow" && theme === "light" && width === 320)
            await Bun.write(join(evidence, "footer-child-320-light.png"), await page.screenshot())
          await page.click("[aria-label='Expand subagent conversation']")
          await page.waitFor("!!document.querySelector('.cv-child-modal')")
          expect(
            await page.evaluate<boolean>(
              "document.querySelector('.cv-child-modal').getBoundingClientRect().width===innerWidth",
            ),
          ).toBe(true)
          if (evidence && context === "workflow" && theme === "light" && width === 320)
            await Bun.write(
              join(evidence, "footer-child-fullscreen-light.png"),
              await page.screenshot(),
            )
          await page.press("Escape")
          await page.waitFor("!document.querySelector('.cv-child-modal')")
          await page.click(".cv-child-footer>.q-link")
          await page.waitFor("!document.querySelector('.cv-child-panel')")
          expect(await page.evaluate<string>("document.querySelector('textarea').value")).toBe(
            "Keep my unsent message",
          )
          expect(await page.evaluate<number>("document.querySelector('.cv-log').scrollTop")).toBe(
            before,
          )
          expect(await page.evaluate<number>("window.sent.length")).toBe(0)
          if (evidence)
            await Bun.write(
              join(evidence, `footer-${context}-${theme}-${width}.png`),
              await page.screenshot(),
            )
        }
  } finally {
    await browser.close()
    await server.stop(true)
    await rm(dir, { recursive: true, force: true })
  }
})

test("all eight agents keep tool context and full Working status at 320, 360 and 440 pixels in both themes", async () => {
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome required")
  const { dir, server } = await footerFixture()
  const browser = await launchChrome(chrome, { window: { width: 1024, height: 720 } })
  try {
    const page = await browser.open(`${server.url.origin}/?tool-fit=1`)
    const evidence = process.env.QUALITYLAYER_FOOTER_EVIDENCE
    if (evidence) await mkdir(evidence, { recursive: true })
    for (const agent of [
      "claude-code",
      "codex",
      "pi",
      "opencode",
      "cursor",
      "grok",
      "antigravity",
      "copilot",
    ])
      for (const theme of ["light", "dark"])
        for (const width of [320, 360, 440])
          for (const permission of agent === "copilot" ? ["own", "bypass"] : ["own"]) {
            await page.evaluate(
              `history.replaceState(null,'',${JSON.stringify(`/?tool-fit=1&agent=${agent}&width=${width}&permission=${permission}&long=1`)});true`,
            )
            await page.reload()
            await page.waitFor(
              "document.querySelectorAll('.cv-tool').length>=7 && document.querySelector('[data-testid=composer-activity]')?.textContent.includes('Working')",
            )
            await page.evaluate(
              `document.documentElement.dataset.theme=${JSON.stringify(theme)};true`,
            )
            await page.type("textarea", "Keep this unsent message")
            const fit = await page.evaluate<{
              toolRows: number
              split: string[]
              overflow: string[]
              countsHaveContext: boolean
              workingVisible: boolean
              actionsInside: boolean
              actionsReachable: boolean
              buttonsTogether: boolean
              metadataOverlap: string[]
              metadataInside: boolean
              metadataFrame: { x: number; y: number; width: number; height: number }
              metadataBoxes: {
                label: string
                x: number
                y: number
                width: number
                height: number
              }[]
              permissionReadable: boolean
            }>(`(() => {
            const rows=[...document.querySelectorAll('.cv-tool')],pane=document.querySelector('#root').firstElementChild.getBoundingClientRect();
            const split=[],overflow=[];
            for(const row of rows){
              const parts=[...row.querySelectorAll(':scope > .cv-ic,:scope > b,:scope > code,:scope > .cv-what,:scope > .cv-res,:scope > .cv-chev,:scope > .cv-chev-space')].map(el=>el.getBoundingClientRect()).filter(r=>r.width>0&&r.height>0);
              const centers=parts.map(r=>r.y+r.height/2);
              if(Math.max(...centers)-Math.min(...centers)>2)split.push(row.textContent);
              const bounds=row.getBoundingClientRect();
              if(row.scrollWidth>row.clientWidth+1||bounds.left<pane.left-1||bounds.right>pane.right+1)overflow.push(row.textContent);
            }
            const countRows=rows.filter(row=>row.querySelector('.cv-res')?.textContent==='193 lines'||row.querySelector('.cv-res')?.textContent==='184 lines');
            const commands=countRows.filter(row=>row.textContent.includes('QualityLayer'));
            const activity=document.querySelector('.cv-activity-text'),a=activity?.getBoundingClientRect(),css=activity&&getComputedStyle(activity);
            const action=document.querySelector('.cv-input-actions'),r=action.getBoundingClientRect();
            const elements=[...document.querySelectorAll('.cv-send-actions button')],buttons=elements.map(el=>el.getBoundingClientRect());
            const meta=document.querySelector('.cv-session-meta'),frame=meta.getBoundingClientRect();
            const controls=[...meta.querySelectorAll('.cv-pick,.cv-ctx')].filter(el=>el.getBoundingClientRect().width>0),metadataOverlap=[];
            for(let i=0;i<controls.length;i++)for(let j=i+1;j<controls.length;j++){const a=controls[i].getBoundingClientRect(),b=controls[j].getBoundingClientRect();if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1)metadataOverlap.push(controls[i].getAttribute('aria-label')+' / '+controls[j].getAttribute('aria-label'));}
            const permission=controls.find(el=>el.getAttribute('aria-label')?.startsWith('Permissions ')),word=permission?.querySelector('span');
            return {toolRows:rows.length,split,overflow,metadataOverlap,
              metadataFrame:{x:frame.x,y:frame.y,width:frame.width,height:frame.height},
              metadataBoxes:controls.map(el=>{const b=el.getBoundingClientRect();return {label:el.getAttribute('aria-label'),x:b.x,y:b.y,width:b.width,height:b.height}}),
              metadataInside:controls.every(el=>{const b=el.getBoundingClientRect();return b.left>=frame.left-1&&b.right<=frame.right+1&&b.top>=frame.top-1&&b.bottom<=frame.bottom+1&&b.height>=27}),
              permissionReadable:!permission||(word?.getBoundingClientRect().width>0&&word.scrollWidth<=word.clientWidth+1),
              countsHaveContext:commands.length===2&&commands.every(row=>row.textContent.includes('read docs/plans/current-task/')),
              workingVisible:activity?.textContent==='Working'&&a.width>20&&a.height>10&&a.left>=r.left-1&&a.right<=r.right+1&&activity.scrollWidth<=activity.clientWidth+1&&css.visibility==='visible'&&css.clipPath==='none',
              actionsInside:action.scrollWidth<=action.clientWidth+1&&buttons.every(b=>b.left>=r.left-1&&b.right<=r.right+1&&b.top>=r.top-1&&b.bottom<=r.bottom+1),
              actionsReachable:elements.every(el=>{const b=el.getBoundingClientRect();return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))}),
              buttonsTogether:buttons.length===2&&Math.abs(buttons[0].y-buttons[1].y)<1};
          })()`)
            const label = `${agent}/${theme}/${width}/${permission}: ${JSON.stringify(fit)}`
            if (evidence && (!fit.metadataInside || fit.metadataOverlap.length))
              await Bun.write(
                join(evidence, `metadata-failure-${agent}-${theme}-${width}-${permission}.png`),
                await page.screenshot(),
              )
            expect(fit.toolRows, label).toBeGreaterThanOrEqual(7)
            expect(fit.split, label).toEqual([])
            expect(fit.overflow, label).toEqual([])
            expect(fit.countsHaveContext, label).toBe(true)
            expect(fit.workingVisible, label).toBe(true)
            expect(fit.actionsInside, label).toBe(true)
            expect(fit.actionsReachable, label).toBe(true)
            expect(fit.buttonsTogether, label).toBe(true)
            expect(fit.metadataOverlap, label).toEqual([])
            expect(fit.metadataInside, label).toBe(true)
            expect(fit.permissionReadable, label).toBe(true)
            if (agent === "copilot")
              expect(
                await page.evaluate<string>(
                  "document.querySelector('[aria-label^=\"Permissions \"]')?.textContent",
                ),
              ).toBe(permission === "bypass" ? "Allow All" : "Agent settings")
            expect(await page.evaluate<number>("window.sent.length")).toBe(0)
            expect(page.errors).toEqual([])
            if (evidence && (agent === "copilot" || agent === "claude-code"))
              await Bun.write(
                join(
                  evidence,
                  `tool-fit-${agent}-${theme}-${width}${permission === "bypass" ? "-allow-all" : ""}.png`,
                ),
                await page.screenshot(),
              )
          }
  } finally {
    await browser.close()
    await server.stop(true)
    await rm(dir, { recursive: true, force: true })
  }
})
