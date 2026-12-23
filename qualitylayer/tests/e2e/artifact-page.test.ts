// A Plan opens its artifact in the full viewer, through the built binary's App.
// This catches the old preview dialog accidentally remaining wired into the new step pages.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { artifactMenu } from "../helpers/artifactMenu.ts"
import { findChrome, launchChrome, type Page, showTaskList } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { layoutSettled } from "../helpers/settled.ts"
import { seedPlanWithArtifact } from "../helpers/taskWalk.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const chrome = findChrome()
const skip = chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1"
// On GitHub's macos-14 runners headless Chrome stops answering CDP for 30 s in the compact viewer
// and the native-dialog Escape path (four release runs, 2026-10-13); it passes on Linux CI and on
// developer Macs. Those cases run everywhere else; the inbox tracks the runner hang.
const macRunner = process.env.CI === "true" && process.platform === "darwin"
const focusWitnesses: unknown[] = []
let focusCall = 0
/** The page's own keys never started full screen; the focus then reaches the artifact frame by Tab. */
async function fullScreenNotStarted(page: Page) {
  const call = ++focusCall
  const witness = async (phase: string, timedOut = false) => {
    const file = process.env.QUALITYLAYER_ARTIFACT_FOCUS_EVIDENCE
    if (!file && !timedOut) return
    const state = await page.evaluate(`(() => {
      const active = document.activeElement;
      const frame = document.querySelector('[data-testid=artifact-page-frame]');
      const more = document.querySelector('[aria-label="More artifact tools"]');
      return {
        active: active ? {tag:active.tagName,id:active.id.slice(0,120),testId:active.getAttribute('data-testid')?.slice(0,120),role:active.getAttribute('role')?.slice(0,120),label:active.getAttribute('aria-label')?.slice(0,120)} : null,
        visible:document.visibilityState, documentFocused:document.hasFocus(),
        framePresent:!!frame,frameActive:active===frame,
        frameBox:frame?.getBoundingClientRect().toJSON(),
        menuCount:document.querySelectorAll('[role=menu]').length,
        moreExpanded:more?.getAttribute('aria-expanded'),moreActive:active===more,
        frameEvents:(window.dialogProof??[]).slice(-20).map(value=>String(value).slice(0,120))
      };
    })()`)
    if (focusWitnesses.length < 128) focusWitnesses.push({ call, phase: phase.slice(0, 64), state })
    if (timedOut) console.error(`Artifact frame focus timeout: ${JSON.stringify(focusWitnesses)}`)
    if (file) await Bun.write(file, `${JSON.stringify(focusWitnesses, null, 2)}\n`)
  }
  // Full screen has no button: F is the way in, and the bar's own button only leaves. The bar measures its
  // room while the sidebar columns still move (200 ms transition), so read it only once it is still.
  await layoutSettled(page)
  await witness("before-toolbar-inspection")
  const entered = await page.evaluate<boolean>(
    "!!document.querySelector('button[aria-label=\"Leave full screen\"]')",
  )
  await witness("full-screen-read")
  for (
    let n = 0;
    n < 30 &&
    !(await page.evaluate<boolean>(
      "document.activeElement?.matches('[data-testid=artifact-page-frame]')",
    ));
    n++
  ) {
    await page.press("Tab")
    await witness(`tab-${n + 1}`)
  }
  try {
    await page.waitFor("document.activeElement?.matches('[data-testid=artifact-page-frame]')")
    await witness("frame-focus-returned")
  } catch (error) {
    try {
      await witness("frame-focus-return-timeout", true)
    } catch (diagnosticError) {
      console.error(
        `Artifact focus diagnostic unavailable: ${String(diagnosticError).slice(0, 240)}`,
      )
    }
    throw error
  }
  return !entered
}
let repo: TmpRepo
let cockpit: Cockpit
let id = ""
let fixtureDir = ""

beforeAll(async () => {
  if (skip) return
  await ensureBuilt()
  repo = await tmpRepo()
  const started = await repo.run(["task", "start", "verify the Plan artifact"])
  expect(started.json.ok).toBe(true)
  fixtureDir = await seedPlanWithArtifact(repo, String(started.json.task))
  expect((await repo.run(["gate", "open", "plan"])).json.ok).toBe(true)
  cockpit = await startCockpit(repo)
  id = ((await cockpit.json("/api/tasks")).tasks as { id: string }[])[0]?.id ?? ""
})

afterAll(async () => {
  await cockpit?.kill()
  repo?.cleanup()
})

test.skipIf(skip)(
  "the normal artifact route fits short and long titles with both sidebars open",
  async () => {
    const file = join(fixtureDir, "01-plan.md")
    const original = await Bun.file(file).text()
    const browser = await launchChrome(chrome as string, { window: { width: 1100, height: 900 } })
    try {
      for (const [title, theme, entry] of [
        ["Saved views", "light", "default"],
        [
          "Saved task views preserve the current filters and every existing task record",
          "dark",
          "collapsed",
        ],
      ] as const) {
        await Bun.write(file, original.replace(/^title: .*$/m, `title: ${title}`))
        const page = await browser.open(
          `${cockpit.base}/?token=${cockpit.token}&in=app#/task/${encodeURIComponent(id)}/${encodeURIComponent("artifacts/builder-editor.html")}`,
        )
        await page.waitFor(
          "document.querySelector('[data-testid=task-view] [data-testid=task-head] .q-title')",
        )
        await page.waitFor(
          `document.querySelector('[data-testid=task-view] .q-title').textContent===${JSON.stringify(title)}`,
        )
        await page.evaluate(
          `document.documentElement.dataset.theme=${JSON.stringify(theme)};document.documentElement.classList.toggle('dark',${theme === "dark"})`,
        )
        if (entry === "collapsed") {
          await page.click('[aria-label="Hide the task list"]')
          await page.waitFor("document.querySelector('[data-testid=shell]').dataset.nav==='closed'")
        }
        await showTaskList(page)
        if (
          await page.evaluate<boolean>(
            "document.querySelector('[data-testid=task-view]')?.dataset.rail!=='open'",
          )
        )
          await page.click('[data-testid="sidebar-button"]')
        await page.waitFor(
          "document.querySelector('[data-testid=shell]').dataset.nav==='open' && document.querySelector('[data-testid=task-view]').dataset.rail==='open'",
        )
        await page.waitFor(
          "document.querySelector('[role=toolbar][aria-label=Artifact]')?.getBoundingClientRect().width>0",
        )
        await layoutSettled(page, "[data-testid=task-view] [data-testid=task-head]:not([hidden])")
        await page.waitFor(
          "(() => { const box=document.querySelector('[data-testid=artifact-page-frame]')?.getBoundingClientRect(); return box?.width>0 && box.height>0 })()",
        )
        const geometry = await page.evaluate<{
          width: number
          labels: string[]
          overlaps: string[]
          overflow: number
          controls: boolean
          titleFits: boolean
          sidebarVisible: boolean
          contentVisible: boolean
        }>(`(() => {
        const topbar=document.querySelector('[data-testid=task-view] [data-testid=interaction-topbar]');
        const header=topbar.querySelector('[data-testid=task-head]:not([hidden])'), h=header.getBoundingClientRect();
        const steps=[...topbar.querySelectorAll('.ir-inline-steps button')];
        const tools=[...header.querySelectorAll('.ir-agent-chip,[data-testid=task-header-actions] button,.rs-hb')].filter(el=>el.getBoundingClientRect().width>0);
        const title=header.querySelector('.q-title').getBoundingClientRect();
        const overlaps=tools.filter(tool=>{const b=tool.getBoundingClientRect();return title.left<b.right && b.left<title.right && title.top<b.bottom && b.top<title.bottom}).map(tool=>'Title / '+tool.getAttribute('aria-label'));
        const side=document.querySelector('[data-testid=right-sidebar]'), frame=document.querySelector('[data-testid=artifact-page-frame]').getBoundingClientRect();
        return {width:h.width,labels:steps.filter(step=>getComputedStyle(step.querySelector('.ir-track-label')).display!=='none').map(step=>step.querySelector('.ir-track-label').textContent),overlaps,overflow:Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth),controls:['[aria-label="Hide the task list"]','[data-testid=sidebar-button]'].every(selector=>document.querySelector(selector)?.getBoundingClientRect().width>0),titleFits:title.top>=h.top && title.height<=30 && title.bottom<=h.top+54 && title.left>=h.left && title.right<=h.right,sidebarVisible:!!side && side.getBoundingClientRect().width>0 && !side.inert,contentVisible:frame.width>0 && frame.height>0};
      })()`)
        if (process.env.QUALITYLAYER_DOCS_SHOTS)
          await Bun.write(
            `${process.env.QUALITYLAYER_DOCS_SHOTS}/normal-artifact-${title === "Saved views" ? "short" : "long"}-${theme}.png`,
            await page.screenshot(),
          )
        // The shell's header spans the grid, over the artifact and the sidebar beside it.
        expect(geometry.width).toBeGreaterThan(480)
        expect(geometry.labels).toEqual([])
        expect(
          await page.evaluate<boolean>(
            "[...document.querySelectorAll('[data-testid=task-head] button')].some(button=>/Back to/.test(button.getAttribute('aria-label')||'')&&button.getBoundingClientRect().width>0)",
          ),
        ).toBe(true)
        expect(geometry.overlaps).toEqual([])
        expect(geometry.overflow).toBe(0)
        expect(geometry.controls).toBe(true)
        expect(geometry.titleFits).toBe(true)
        expect(geometry.sidebarVisible).toBe(true)
        expect(geometry.contentVisible).toBe(true)
        expect(
          await page.evaluate<number>(
            "document.querySelectorAll('.ir-inline-steps button[title]').length",
          ),
        ).toBe(0)
        expect(
          await page.evaluate<string>(
            "document.querySelector('[data-testid=task-view] .ir-agent-chip b').textContent",
          ),
        ).toBe("The agent")
        expect(page.errors).toEqual([])
      }
    } finally {
      await browser.close()
      await Bun.write(file, original)
    }
  },
)

test.skipIf(skip || macRunner)(
  "Escape closes an inner native artifact dialog, and the page's own keys stay out of it",
  async () => {
    const artifact = join(fixtureDir, "artifacts", "dialog-proof.html")
    await Bun.write(
      artifact,
      `<!doctype html><html><head><title>Dialog proof</title><style>body{margin:0;min-height:300px}#open{position:fixed;inset:0;width:100%;height:100%}dialog{width:220px}section{position:fixed;inset:30px;background:white;color:black}</style></head><body><button id="open">View actions</button><dialog><h1>View actions</h1><button>Close view actions</button></dialog><section role="dialog" aria-modal="true" hidden><button>Close custom view actions</button></section><script>
    const dialog=document.querySelector('dialog'), button=document.querySelector('#open');
    const report=(state)=>parent.postMessage({type:'dialog-proof',state},'*');
    button.onclick=()=>{dialog.showModal();report('open')};
    dialog.addEventListener('cancel',()=>{report('cancel');setTimeout(()=>report(dialog.open?'open':'closed'),0)});
    dialog.addEventListener('close',()=>{button.focus();report('closed')});
    const custom=document.querySelector('section');
    document.addEventListener('keydown',event=>{
      if(event.key==='d'){custom.hidden=false;custom.querySelector('button').focus();report('custom-open')}
      else if(!custom.hidden){report('custom-'+event.key);if(event.key==='Escape'){custom.hidden=true;button.focus();report('custom-closed');event.preventDefault()}}
    });
  </script></body></html>`,
    )
    const browser = await launchChrome(chrome as string, { window: { width: 1100, height: 900 } })
    try {
      const page = await browser.open(
        `${cockpit.base}/?token=${cockpit.token}&in=app#/task/${encodeURIComponent(id)}/${encodeURIComponent("artifacts/dialog-proof.html")}`,
      )
      await page.waitFor(
        "document.querySelector('[data-testid=artifact-page-frame]')?.getAttribute('srcdoc')?.includes('dialog-proof')",
      )
      await page.evaluate(
        "window.dialogProof=[];addEventListener('message',event=>{if(event.source===document.querySelector('[data-testid=artifact-page-frame]').contentWindow && event.data?.type==='dialog-proof')window.dialogProof.push(event.data.state)})",
      )
      await page.click('[data-testid="artifact-page-frame"]')
      await page.waitFor("window.dialogProof.includes('open')")
      await page.press("Escape")
      await page.waitFor("window.dialogProof.includes('closed')")
      expect(await page.evaluate<string[]>("window.dialogProof")).toContain("cancel")
      // The page's own keys never reached the viewer: full screen did not start.
      expect(await fullScreenNotStarted(page)).toBe(true)
      if (process.env.QUALITYLAYER_DOCS_SHOTS)
        await Bun.write(
          `${process.env.QUALITYLAYER_DOCS_SHOTS}/inner-dialog-closed-full-size.png`,
          await page.screenshot(),
        )
      await page.press("d")
      await page.waitFor("window.dialogProof.includes('custom-open')")
      await page.press("f")
      await page.press("c")
      // The frame reports each key by postMessage, which lands in a later task than the key press;
      // then let any App render those keys could have caused commit before checking the toolbar.
      await page.waitFor(
        "['custom-f','custom-c'].every(state=>window.dialogProof.includes(state)) && new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))",
      )
      expect(await page.evaluate<string[]>("window.dialogProof")).toEqual(
        expect.arrayContaining(["custom-f", "custom-c"]),
      )
      expect(
        await page.evaluate<boolean>(
          "document.querySelector('[data-testid=artifact-comment-mode]') === null",
        ),
      ).toBe(true)
      expect(await fullScreenNotStarted(page)).toBe(true)
      await page.press("Escape")
      await page.waitFor("window.dialogProof.includes('custom-closed')")
      expect(await fullScreenNotStarted(page)).toBe(true)
      expect(page.errors).toEqual([])
    } finally {
      await browser.close()
    }
  },
)

for (const width of [1440, 1024, 820, 760])
  test.concurrent.skipIf(skip || (macRunner && width <= 820))(
    `at ${width} px the Plan preview opens the viewer, zooms, enters full screen and returns`,
    async () => {
      const browser = await launchChrome(chrome as string, { window: { width, height: 900 } })
      try {
        await browser.allowClipboard(cockpit.base)
        const page = await browser.open(
          `${cockpit.base}/?token=${cockpit.token}&in=app#/task/${encodeURIComponent(id)}/01-plan.md`,
        )
        await page.waitFor(
          "document.querySelector('[data-testid=document-workspace] [data-testid=artifact-preview]')",
        )
        await page.waitFor("document.querySelector('[data-testid=\"artifact-preview\"]')")
        expect(await page.evaluate<number>("innerWidth")).toBe(width)
        if (
          !(await page.evaluate<boolean>(
            "document.querySelector('[data-testid=right-sidebar]')?.getBoundingClientRect().width>0&&!document.querySelector('[data-testid=right-sidebar]')?.inert",
          ))
        )
          await page.press("]")
        await page.click("#rs-tab-files")
        const copyPath =
          '[data-testid=files-tab] li[data-file="01-plan.md"][data-selected] button[aria-label="Copy path"]'
        await page.waitFor(
          `document.querySelector(${JSON.stringify(copyPath)})?.getBoundingClientRect().width>0`,
        )
        const menuFits = await page.evaluate<boolean>(`(() => {
          const chip = document.querySelector(${JSON.stringify(copyPath)})
          if (!chip) return false
          const a = chip.getBoundingClientRect()
          const c = chip.querySelector('svg').getBoundingClientRect()
          const peers = [...document.querySelectorAll('[data-testid=task-header-actions] button, .ir-agent-chip, .ir-inline-steps button')].map(el=>el.getBoundingClientRect()).filter(r=>r.width>0 && r.height>0)
          const overlap = peers.some(p=>a.left < p.right && p.left < a.right && a.top < p.bottom && p.top < a.bottom)
          return a.width > 0 && c.width > 0 && c.left >= a.left && c.right <= a.right && !overlap &&
            document.documentElement.scrollWidth <= document.documentElement.clientWidth
        })()`)
        if (!menuFits && process.env.QUALITYLAYER_SHOT)
          await Bun.write(
            `${process.env.QUALITYLAYER_SHOT}-menu-${width}.png`,
            await page.screenshot(),
          )
        expect(menuFits).toBe(true)
        const expectedPath = await page.evaluate<string>(
          "document.querySelector('[data-testid=files-tab] button[data-testid=document-row][data-step=plan]').title",
        )
        expect(expectedPath).toMatch(/[\\/]01-plan\.md$/)
        expect(
          await page.evaluate<string[]>(
            "[...document.querySelectorAll('[data-testid=files-tab] li[data-file=\"01-plan.md\"][data-selected] .ir-doc-actions button')].map(button=>button.getAttribute('aria-label'))",
          ),
        ).toEqual([
          "Copy path",
          "Open file",
          process.platform === "darwin"
            ? "Show in Finder"
            : process.platform === "win32"
              ? "Show in File Explorer"
              : "Show in folder",
        ])
        await page.evaluate(`document.querySelector(${JSON.stringify(copyPath)}).focus()`)
        await page.press("Enter")
        expect(await page.evaluate<string>("navigator.clipboard.readText()")).toBe(expectedPath)
        if (process.env.QUALITYLAYER_SHOT)
          await Bun.write(
            `${process.env.QUALITYLAYER_SHOT}-file-menu-${width}.png`,
            await page.screenshot(),
          )
        if (
          width <= 820 &&
          (await page.evaluate<boolean>(
            "document.querySelector('[data-testid=sidebar-close]')?.getBoundingClientRect().width>0",
          ))
        )
          await page.click("[data-testid=sidebar-close]")
        await page.waitFor(
          "document.querySelector('[data-testid=artifact-preview] .shot img')?.naturalWidth>0",
        )
        expect(
          await page.evaluate(
            "document.querySelectorAll('[data-testid=artifact-preview] iframe').length",
          ),
        ).toBe(0)
        const open =
          '[data-testid=gallery-tabs]:has([data-testid="artifact-preview"][data-file="artifacts/builder-editor.html"]) [data-testid=preview-actions] button'
        await page.waitFor(
          `(() => {const button=document.querySelector(${JSON.stringify(open)});const box=button?.getBoundingClientRect();return button && !button.disabled && box.width>0 && box.height>0})()`,
        )
        expect(
          await page.evaluate<string>(
            `document.querySelector(${JSON.stringify(open)}).textContent.trim()`,
          ),
        ).toBe("Open in card")
        await page.click(open)
        await page.waitFor("document.querySelector('[data-testid=artifact-preview-overlay]')")
        await page.evaluate(
          "[...document.querySelectorAll('[data-testid=artifact-preview-overlay] button')].find(button=>button.textContent.trim()==='Open full size').setAttribute('data-open-full-size','true')",
        )
        await page.click('[data-open-full-size="true"]')
        await page.waitFor("document.querySelector('[data-testid=\"artifact-page\"]')")
        // Theme and device sit in the bar, or in "More view options" once the names need the room.
        // The bar folds its controls one at a time as it measures (and starts again when its late
        // notifications arrive), so read it once settled and take both lists in one read.
        await layoutSettled(page)
        const viewBar = await page.evaluate<{ names: string[]; more: boolean }>(
          "({names:[...document.querySelectorAll('fieldset[aria-label=\"Theme\"] button, fieldset[aria-label=\"Device\"] button')].map(node=>node.getAttribute('aria-label')),more:!!document.querySelector('[aria-label=\"More view options\"]')})",
        )
        const viewNames = viewBar.names
        if (viewBar.more) {
          await page.click('[aria-label="More view options"]')
          await page.waitFor("document.querySelector('[role=menuitemradio]')")
          viewNames.push(
            ...(await page.evaluate<string[]>(
              "[...document.querySelectorAll('[role=menuitemradio]')].map(node=>node.textContent.trim())",
            )),
          )
          await page.press("Escape")
        }
        const wanted = ["Dark", "Desktop", "Light", "Phone"]
        expect([...new Set(viewNames)].filter((name) => wanted.includes(name)).sort()).toEqual(
          wanted,
        )
        expect(
          await page.evaluate<number>("document.querySelectorAll('.ir-agent-chip').length"),
        ).toBe(1)
        expect(await page.evaluate<string>("location.hash")).toContain(
          "artifacts%2Fbuilder-editor.html",
        )
        expect(
          await page.evaluate<boolean>(
            "!!document.querySelector('[data-testid=\"artifact-page-fullscreen\"]')",
          ),
        ).toBe(false)
        expect(
          await page.evaluate<boolean>(
            "document.querySelector('[data-testid=artifact-jump]') === null",
          ),
        ).toBe(true)
        expect(
          await page.evaluate<boolean>(
            "!!document.querySelector('[data-testid=\"artifact-comment-mode\"]')",
          ),
        ).toBe(false)
        await artifactMenu(page, "View", "Zoom in")
        // With zoom folded into the menu the bar has no readout; with it in the bar the readout follows.
        if (
          await page.evaluate<boolean>(
            "!!document.querySelector('[data-testid=\"artifact-zoom\"]')",
          )
        ) {
          expect(
            await page.evaluate<string>(
              "document.querySelector('[data-testid=\"artifact-zoom\"]').textContent",
            ),
          ).toMatch(/%$/)
          await page.evaluate("document.querySelector('[data-testid=\"artifact-zoom\"]').click()")
          expect(
            await page.evaluate<string>(
              "document.querySelector('[data-testid=\"artifact-zoom\"]').textContent",
            ),
          ).toBe("Fit")
        }
        await layoutSettled(page)
        // F enters full screen; the bar's one full-screen button leaves it.
        await page.evaluate("document.querySelector('[data-testid=artifact-canvas]').focus()")
        await page.press("f")
        await layoutSettled(page)
        await page.waitFor("!!document.querySelector('button[aria-label=\"Leave full screen\"]')")
        if (process.env.QUALITYLAYER_SHOT)
          await Bun.write(
            `${process.env.QUALITYLAYER_SHOT}-artifact-${width}.png`,
            await page.screenshot(),
          )
        await page.click('[aria-label="Leave full screen"]')
        await page.evaluate(
          "document.querySelector('[data-testid=task-head] button[aria-label^=\"Back to\"]').click()",
        )
        await page.waitFor(
          "document.querySelector('[data-testid=document-workspace] [data-testid=artifact-preview]')",
        )
        expect(page.errors).toEqual([])
      } finally {
        await browser.close()
      }
    },
  )
