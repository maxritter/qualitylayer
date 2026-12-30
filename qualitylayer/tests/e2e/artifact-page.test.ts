// A Plan opens its artifact in the full viewer, through the built binary's App.
// This catches the old preview dialog accidentally remaining wired into the new step pages.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { inCode } from "../../src/core/text-boundaries.ts"
import { findChrome, launchChrome, type Page } from "../helpers/chrome.ts"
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
      const more = document.querySelector('[data-testid=task-more]');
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
  // Full screen has no button: F is the way in, and the bar's own button only leaves. The sidebar
  // columns still move for 200 ms, so read the bar only once it is still.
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
  await cockpit?.stop()
  repo?.cleanup()
})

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

/** Direct edits may leave no server history. The visited packed copy survives a reload and page switch. */
async function compareFolderVisits(page: Page) {
  const folder = join(fixtureDir, "artifacts", "review-checkout")
  await mkdir(folder, { recursive: true })
  const head = '<link rel="stylesheet" href="style.css">'
  await Bun.write(
    join(folder, "index.html"),
    `<!doctype html><title>Review checkout</title>${head}<style>body{min-height:1800px}</style><h1>Checkout</h1><p>Cart</p><p>Address</p><p>Payment</p>`,
  )
  await Bun.write(
    join(folder, "details.html"),
    `<!doctype html><title>Review details</title>${head}<h1>Checkout details</h1>`,
  )
  const css = join(folder, "style.css")
  await Bun.write(css, "h1{--checkout-color-witness:first;color:rgb(18,30,42)}")
  const route = (file: string) =>
    `#/task/${encodeURIComponent(id)}/${encodeURIComponent(`artifacts/review-checkout/${file}.html`)}`
  const current = "document.querySelector('.dm-workspace iframe.dg-frame')"
  const move = (file: string) => page.evaluate(`location.hash=${inCode(route(file))}`)
  await move("index")
  await page.waitFor(`${current}?.srcdoc.includes('--checkout-color-witness:first')`)
  await layoutSettled(page)

  await Bun.write(css, "h1{--checkout-color-witness:second;color:rgb(42,30,18)}")
  await page.reload()
  await page.waitFor(`${current}?.srcdoc.includes('--checkout-color-witness:second')`)
  const compare = '[data-testid="artifact-compare"]'
  const earlier = `document.querySelector('iframe[title="Last seen"]')`
  const openCompare = async () => {
    await page.waitFor(
      `document.querySelector(${inCode(compare)})?.getAttribute('aria-label')?.includes('v1–2')`,
    )
    await page.click(compare)
    await page.waitFor(`${earlier}?.srcdoc.includes('--checkout-color-witness:first')`)
    expect(
      await page.evaluate<boolean>(`${earlier}.style.transform === ${current}.style.transform`),
    ).toBe(true)
  }
  await openCompare()
  await page.click(compare)

  await move("details")
  await page.waitFor(`${current}?.srcdoc.includes('<h1>Checkout details</h1>')`)
  await move("index")
  await page.waitFor(`${current}?.srcdoc.includes('<h1>Checkout</h1>')`)
  await openCompare()
  await page.reload()
  await page.waitFor(`${current}?.srcdoc.includes('--checkout-color-witness:second')`)
  await openCompare()
  // The page moves on beside it: the version chosen stays where it is, until the person closes it.
  await page.evaluate(`${earlier}.dataset.kept = "yes"`)
  await Bun.write(css, "h1{--checkout-color-witness:third;color:rgb(9,9,9)}")
  await page.waitFor(`${current}?.srcdoc.includes('--checkout-color-witness:third')`)
  await layoutSettled(page)
  expect(await page.evaluate<string>(`${earlier}?.dataset.kept ?? "closed"`)).toBe("yes")
  await page.click(compare)
  await page.waitFor(
    `document.querySelector(${inCode(compare)})?.getAttribute('aria-label')?.includes('v2–3')`,
  )

  // Another width gives every line another size; only what the agent rewrote is a change.
  await page.evaluate(
    "addEventListener('message',({data})=>{if(data?.kind==='snapshot')window.cart=data.items.find(({text})=>text==='Cart')?.width})",
  )
  await page.click("[data-testid=artifact-width]")
  await page.click(".ar-width button[aria-pressed]:nth-of-type(2)")
  await page.waitFor(`${current}?.style.width==='768px' && window.cart<768`)
  // Applying the displayed width again must keep the existing height even without a new layout event.
  await page.waitFor(`parseInt(${current}.style.height) >= 1800`)
  await page.click("[data-testid=artifact-width]")
  await page.click(".ar-width button[aria-pressed=true]")
  await layoutSettled(page, ".dm-workspace iframe.dg-frame")
  expect(await page.evaluate<number>(`parseInt(${current}.style.height)`)).toBeGreaterThanOrEqual(
    1800,
  )
  const index = join(folder, "index.html")
  const html = await Bun.file(index).text()
  await Bun.write(index, html.replace("<h1>Checkout<", "<h1>Pay for your order<"))
  await page.waitFor(`${current}?.srcdoc.includes('<h1>Pay for your order</h1>')`)
  const chip = "document.querySelector('[data-testid=artifact-change-chip] b')?.textContent"
  await page.waitFor(chip)
  expect(await page.evaluate<string>(chip)).toBe("1 change")
  // The agent's change note is a version of its own that looks the same: no visit to compare with.
  const note = ["--changed", "Clearer heading", "--task", id.split("~")[1] ?? ""]
  expect((await repo.run(["artifact", "show", "review-checkout", ...note])).json.ok).toBe(true)
  await page.waitFor(`${current}?.srcdoc.includes('Clearer heading')`)
  const label = `document.querySelector(${inCode(compare)})?.getAttribute('aria-label')`
  await page.waitFor(`${label}?.includes('–')`)
  expect(await page.evaluate<string>(label)).toContain("v3–4")
  await page.click(compare)
  await page.waitFor(`${earlier}?.srcdoc.includes('<h1>Checkout</h1>')`)
  await bothThemes(page, "compare-after-change-note")
}

/** The view in the App's dark theme and then its light one: every page in it follows. */
async function bothThemes(page: Page, name: string) {
  const shots = process.env.QUALITYLAYER_DOCS_SHOTS
  for (const theme of ["dark", "light"]) {
    await cockpit.json("/api/config", { method: "PUT", body: inCode({ theme }) })
    await page.waitFor(
      `[...document.querySelectorAll('iframe.dg-frame')].every(({dataset})=>dataset.theme===${inCode(theme)})`,
    )
    if (shots) await Bun.write(`${shots}/${name}-${theme}.png`, await page.screenshot())
  }
}

test.concurrent.skipIf(skip)(
  "the Plan preview opens the viewer, zooms, enters full screen and returns",
  async () => {
    const browser = await launchChrome(chrome as string, { window: { width: 1440, height: 900 } })
    try {
      await browser.allowClipboard(cockpit.base)
      const page = await browser.open(
        `${cockpit.base}/?token=${cockpit.token}&in=app#/task/${encodeURIComponent(id)}/01-plan.md`,
      )
      await page.waitFor(
        "document.querySelector('[data-testid=document-workspace] [data-testid=artifact-preview]')",
      )
      await page.waitFor("document.querySelector('[data-testid=\"artifact-preview\"]')")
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
        `document.querySelector(${inCode(copyPath)})?.getBoundingClientRect().width>0`,
      )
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
      await page.evaluate(`document.querySelector(${inCode(copyPath)}).focus()`)
      await page.press("Enter")
      expect(await page.evaluate<string>("navigator.clipboard.readText()")).toBe(expectedPath)
      if (process.env.QUALITYLAYER_SHOT)
        await Bun.write(`${process.env.QUALITYLAYER_SHOT}-file-menu.png`, await page.screenshot())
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
        `(() => {const button=document.querySelector(${inCode(open)});const box=button?.getBoundingClientRect();return button && !button.disabled && box.width>0 && box.height>0})()`,
      )
      expect(
        await page.evaluate<string>(`document.querySelector(${inCode(open)}).textContent.trim()`),
      ).toBe("Open in card")
      await page.click(open)
      await page.waitFor("document.querySelector('[data-testid=artifact-preview-overlay]')")
      await page.evaluate(
        "[...document.querySelectorAll('[data-testid=artifact-preview-overlay] button')].find(button=>button.textContent.trim()==='Open full size').setAttribute('data-open-full-size','true')",
      )
      await page.click('[data-open-full-size="true"]')
      await page.waitFor("document.querySelector('[data-testid=\"artifact-page\"]')")
      // Width reflows the preview independently of magnification.
      await layoutSettled(page)
      expect(
        await page.evaluate<boolean>(
          "['artifact-zoom','artifact-theme','artifact-edit'].every(id=>(document.querySelector('[data-testid='+id+']')?.getBoundingClientRect().width??0)>0)",
        ),
      ).toBe(true)
      expect(
        await page.evaluate<number>(
          "document.querySelectorAll('[data-testid=sidebar-button]').length",
        ),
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
      await page.click('[aria-label="Zoom in"]')
      const readout = () =>
        page.evaluate<string>(
          "document.querySelector('[data-testid=artifact-zoom]').textContent.trim()",
        )
      expect(await readout()).toMatch(/%$/)
      const zoomed = await readout()
      await page.click("[data-testid=artifact-width]")
      await page.click(".ar-width button[aria-pressed]:nth-of-type(2)")
      await page.waitFor(
        "document.querySelector('.dm-workspace iframe.dg-frame')?.style.width==='768px'",
      )
      expect(await readout()).toBe(zoomed)
      await page.click("[data-testid=artifact-width]")
      await page.click(".ar-width button[aria-pressed]:first-of-type")
      await page.click("[data-testid=artifact-zoom]")
      expect(await readout()).toBe("Fit")
      await layoutSettled(page)
      // F enters full screen; the bar's one full-screen button leaves it.
      await page.evaluate("document.querySelector('[data-testid=artifact-canvas]').focus()")
      await page.press("f")
      await layoutSettled(page)
      await page.waitFor("!!document.querySelector('button[aria-label=\"Leave full screen\"]')")
      if (process.env.QUALITYLAYER_SHOT)
        await Bun.write(`${process.env.QUALITYLAYER_SHOT}-artifact.png`, await page.screenshot())
      await page.click('[aria-label="Leave full screen"]')
      await page.evaluate(
        "document.querySelector('[data-testid=task-head] button[aria-label^=\"Back to\"]').click()",
      )
      await page.waitFor(
        "document.querySelector('[data-testid=document-workspace] [data-testid=artifact-preview]')",
      )
      await compareFolderVisits(page)
      expect(page.errors).toEqual([])
    } finally {
      await browser.close()
    }
  },
)
