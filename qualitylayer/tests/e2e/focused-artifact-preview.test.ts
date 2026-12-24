import { expect, test } from "bun:test"
import { mkdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { leaveAtPlan, runAgent, taskFolder } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

test("the Plan shows focused canonical and --on folder sections and opens their exact page and position", async () => {
  await ensureBuilt()
  const fixture = await tmpRepo()
  fixture.env.CLAUDE_CODE_SESSION_ID = "focused-preview-owner"
  let server: Awaited<ReturnType<typeof startCockpit>> | undefined
  let browser: Awaited<ReturnType<typeof launchChrome>> | undefined
  try {
    const source = join(fixture.repo, "model-source")
    await mkdir(source, { recursive: true })
    await Bun.write(
      join(fixture.repo, ".qualitylayer/artifacts/app-model/artifact.json"),
      JSON.stringify({
        v: 1,
        title: "App Model",
        purpose: "Focused control fixtures",
        source: "model-source",
        entry: "settings.html",
      }),
    )
    const html = (id: string) =>
      `<!doctype html><html lang="en"><head><title>App Model</title><meta name="viewport" content="width=1200"><link rel="stylesheet" href="model.css"></head><body><p class="outside">This surrounding application must not appear in the focused preview.</p><section id="${id}" data-screen-label="Loading"><h1>${id === "workflow-planning" ? "Planning settings" : "New task"}</h1><label>Where people answer <select><option>Inside QualityLayer</option></select></label><button type="button">${id === "workflow-planning" ? "Save settings" : "Start task"}</button></section><script src="model.js"></script></body></html>`
    await Bun.write(join(source, "settings.html"), html("workflow-planning"))
    await Bun.write(join(source, "new-task.html"), html("new-task-dialog"))
    await Bun.write(
      join(source, "model.css"),
      "body{margin:0;height:2400px;background:#f4f4f4;font:16px/1.5 system-ui;color:#171717}.outside{padding:24px}section{position:absolute;left:200px;top:1000px;width:600px;height:280px;box-sizing:border-box;padding:24px;border:1px solid #999;border-radius:8px;background:white}h1{font-size:22px;margin:0 0 24px}label{display:block}select,button{font:inherit;padding:8px;margin:8px 0}button{display:block;background:#2076c5;color:white;border:0;border-radius:6px}",
    )
    await Bun.write(
      join(source, "model.js"),
      'const part=document.querySelector("section");part.dataset.screenLabel=part.id==="workflow-planning"?"Planning settings from local assets":"New task from local assets";',
    )
    const trace = await runAgent(fixture, "focused controls in the Plan", {
      gate: leaveAtPlan,
      ui: true,
    })
    const folder = taskFolder(fixture.repo, trace.taskSlug)
    const draft = await fixture.run([
      "artifact",
      "new",
      "settings-copy",
      "--on",
      "app-model/settings",
      "--task",
      trace.taskSlug,
    ])
    expect(draft.json.ok, JSON.stringify(draft.json)).toBe(true)
    expect(draft.json.file).toBe("artifacts/settings-copy/settings.html")
    expect(await readFile(join(folder, "artifacts/settings-copy/model.css"), "utf8")).toContain(
      "top:1000px",
    )
    const planPath = join(folder, "01-plan.md")
    const plan = await readFile(planPath, "utf8")
    const references = [
      ".qualitylayer/artifacts/app-model/settings.html#workflow-planning",
      ".qualitylayer/artifacts/app-model/new-task.html#new-task-dialog",
      "artifacts/settings-copy/settings.html#workflow-planning",
    ]
    await Bun.write(
      join(folder, "artifacts/short-card.html"),
      // A valid artifact may focus its own controls; inline, that must not move the Plan around it.
      '<!doctype html><title>Short settings</title><style>body{margin:0}.screen{min-height:100vh}section{height:240px;background:#ddd}footer{height:30px}</style><div class="screen"><section><h1>Short settings</h1><button type="button" autofocus>Save</button></section><footer>Settings caption</footer></div><script>document.querySelector("footer").scrollIntoView();document.querySelector("button").focus();setTimeout(()=>document.querySelector("button").focus(),300);</script>',
    )
    const interfaceText = [...references, "artifacts/short-card.html"]
      .map((reference) => `<!-- ql:artifact ${reference} -->\n<!-- /ql:artifact -->`)
      .join("\n\n")
    const previewNotes = [
      "Review the planning screen with its saved answer location and the controls that belong to that screen.",
      "Check the New task screen separately, keeping its request and model choices visible while reviewing the design.",
      "Compare the task's copied settings with the canonical settings page before accepting a change to either one.",
      "Read each screen's caption and confirm that its name still identifies the screen beside the others.",
      "Open the focused screen in its card, then close the card and continue reading from the same place in the Plan.",
      "Review the short settings card at its own size, including the Save button and the caption below the screen.",
      "Use full size when a screen needs a closer look, and check that the address names the intended page and section.",
      "Return to the Plan after reviewing the section and continue with the same screen in the Interface.",
      ...Array.from(
        { length: 12 },
        (_, i) =>
          `Additional preview verification note ${i + 1}: confirm the outer Plan scroller remains stationary when inline previews mount and focus.`,
      ),
    ].join("\n\n")
    const interfaceAndNotes = `${interfaceText}\n\n## Preview verification\n\n${previewNotes}`
    await Bun.write(
      planPath,
      /^## Interface\s*$/m.test(plan)
        ? plan.replace(
            /(^## Interface\s*\n)[\s\S]*?(?=^## |$(?![\s\S]))/m,
            `$1\n${interfaceAndNotes}\n\n`,
          )
        : `${plan}\n\n## Interface\n\n${interfaceAndNotes}\n`,
    )
    server = await startCockpit(fixture)
    const row = ((await server.json("/api/tasks")).tasks as { id: string; project: string }[]).find(
      (item) => item.id.endsWith(trace.taskSlug),
    )
    if (!row) throw new Error("Focused fixture task missing")
    const chrome = findChrome()
    if (!chrome) throw new Error("Chrome is required for focused previews")
    browser = await launchChrome(chrome, { window: { width: 1440, height: 900 } })
    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(row.id)}/01-plan.md`,
    )
    await page.evaluate(
      `(() => {
        window.__previewErrors=[];window.__sectionTrace=[];
        const box=()=>{const el=document.querySelector('[data-testid=artifact-canvas]');return el?{scrollTop:el.scrollTop,scrollHeight:el.scrollHeight,clientHeight:el.clientHeight,scale:el.dataset.scale}:null};
        const note=(row)=>{if(window.__sectionTrace.length<128)window.__sectionTrace.push({at:performance.now(),hash:location.hash,...row})};
        addEventListener('message',event=>{
          if(event.data?.type==='ql:artifact'&&event.data.kind==='runtime-error')window.__previewErrors.push(event.data.message);
          const frame=document.querySelector('[data-testid=artifact-canvas] [data-testid=artifact-page-frame]');
          if(event.source===frame?.contentWindow&&event.data?.type==='ql:artifact'&&event.data.kind==='layout'){
            note({event:'layout',size:event.data.size,targets:event.data.sections?.filter(part=>part.id==='workflow-planning'),canvas:box()});
            requestAnimationFrame(()=>note({event:'layout-next-frame',canvas:box()}));
          }
        });
        const original=Element.prototype.scrollTo;
        Element.prototype.scrollTo=function(...args){
          const watched=this.matches('[data-testid=artifact-canvas]');
          if(watched)note({event:'scroll-call',args,canvas:box()});
          const result=original.apply(this,args);
          if(watched){note({event:'scroll-return',canvas:box()});requestAnimationFrame(()=>note({event:'scroll-next-frame',canvas:box()}));}
          return result;
        };
        return true;
      })()`,
    )
    // The document draws its screens one under the other. A screen mounts once it is near the view.
    const all = "[data-testid=stop-document] [data-testid=artifact-preview]"
    const screen = (index: number) => `${all}[data-screen="${index}"]`
    /** Brings the document's n-th screen (1-based) into view and waits for its preview. */
    const show = async (index: number, focused: boolean) => {
      const wanted = JSON.stringify(screen(index))
      await page.waitFor(
        `(()=>{const screens=document.querySelectorAll(${JSON.stringify(all)});screens.forEach((el,at)=>{el.dataset.screen=at+1});return screens.length===4})()`,
      )
      await page.evaluate(`document.querySelector(${wanted}).scrollIntoView({block:'center'});true`)
      await page.waitFor(
        focused
          ? `document.querySelector(${wanted})?.dataset.focusResolved==='true'`
          : `document.querySelector(${wanted})?.querySelector('.shot')`,
      )
      return screen(index)
    }
    try {
      // Its picture sets the height, and with it where everything below stands.
      for (const index of [1, 2, 3])
        await page.waitFor(
          `document.querySelector(${JSON.stringify(`${await show(index, true)} .shot img`)})?.naturalWidth>0`,
        )
    } catch (cause) {
      const out = process.env.QUALITYLAYER_FOCUSED_EVIDENCE
      if (out) {
        await Bun.write(
          join(out, "layout-failure.json"),
          JSON.stringify(
            await page.evaluate(
              "({errors:window.__previewErrors,previews:[...document.querySelectorAll('[data-testid=artifact-preview]')].map(el=>({data:{...el.dataset},text:el.textContent,bridge:el.querySelector('iframe')?.srcdoc.includes('contentHeight'),length:el.querySelector('iframe')?.srcdoc.length}))})",
            ),
          ),
        )
        await Bun.write(join(out, "layout-failure.png"), await page.screenshot())
      }
      throw cause
    }
    // The autofocusing inline artifact moves nothing: once it stands near the view and mounts, no
    // scroller outside the preview moves, and focus stays out of its frame.
    const scrolled = `(()=>[document.scrollingElement,...document.querySelectorAll('*')].filter(el=>el&&el.scrollTop>0&&!el.closest('[data-testid=artifact-preview]')).map(el=>[el.className||el.tagName,el.scrollTop]))()`
    await page.evaluate(
      `document.querySelector(${JSON.stringify(screen(4))}).scrollIntoView({block:'center'});true`,
    )
    const before = await page.evaluate<unknown[]>(scrolled)
    expect(before.length).toBeGreaterThan(0)
    await page.waitFor(`document.querySelector(${JSON.stringify(`${screen(4)} .shot`)})`)
    await page.evaluate("new Promise(r=>setTimeout(r,800))")
    expect(
      await page.evaluate<number>("document.querySelector('.q-terminal-workspace')?.scrollTop"),
    ).toBe(0)
    expect(await page.evaluate<unknown[]>(scrolled)).toEqual(before)
    expect(await page.evaluate<string>("document.activeElement?.tagName??''")).not.toBe("IFRAME")
    // Each screen stands under its own name.
    expect(
      await page.evaluate<string[]>(
        "[...document.querySelectorAll('[data-testid=stop-document] [data-testid=figure-card] .gal-tab-label')].map(el=>el.textContent)",
      ),
    ).toEqual(["Workflow planning", "New task dialog", "Workflow planning", "Short card"])
    const out = process.env.QUALITYLAYER_FOCUSED_EVIDENCE
    if (out) await mkdir(out, { recursive: true })
    const retainSectionProbe = async (phase: string) => {
      const probe = await page.evaluate(`(() => {
        const canvas=document.querySelector('[data-testid=artifact-canvas]');
        return {phase:${JSON.stringify(phase)},hash:location.hash,trace:window.__sectionTrace,canvas:canvas?{scrollTop:canvas.scrollTop,scrollHeight:canvas.scrollHeight,clientHeight:canvas.clientHeight,scale:canvas.dataset.scale}:null,errors:window.__previewErrors};
      })()`)
      if (out) await Bun.write(join(out, `${phase}.json`), JSON.stringify(probe, null, 2))
    }
    for (const [width, height] of [
      [1440, 900],
      [1024, 720],
    ] as const) {
      await page.viewport(width, height)
      // The previews refit on their ResizeObserver; let the resize render before measuring.
      await page.evaluate(
        "new Promise(r=>setTimeout(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))),250))",
      )
      for (const theme of ["light", "dark"]) {
        await page.evaluate(`document.documentElement.dataset.theme='${theme}';true`)
        for (const index of [1, 2, 3]) {
          const shown = await show(index, true)
          const focused = JSON.stringify(`${shown}[data-focus-section]`)
          // Check the actual raster and its crop. The source fixture has a 600 × 280
          // section positioned 200px from the left and 1,000px below the top.
          await page.waitFor(
            `document.querySelector(${JSON.stringify(`${shown} .shot img`)})?.naturalWidth>0`,
          )
          const fits = `(()=>{
            const previews=document.querySelectorAll(${focused})
            if(previews.length!==1)return false
            const preview=previews[0],view=preview.querySelector('.dg-prv-view'),shot=preview.querySelector('.shot').getBoundingClientRect(),picture=preview.querySelector('.shot img')
            const box=view.getBoundingClientRect(),cap=Math.min(560,Math.max(320,innerHeight*.7))
            return !preview.querySelector('iframe')&&picture.naturalWidth===600&&picture.naturalHeight===280&&getComputedStyle(picture).visibility==='visible'&&
              shot.width>=360&&shot.height>=168&&view.clientHeight<=cap+1&&box.right<=innerWidth&&box.left>=0&&
              (shot.width>view.clientWidth+1?view.scrollWidth>view.clientWidth&&getComputedStyle(view).overflowX==='auto':view.scrollWidth<=view.clientWidth+1)
          })()`
          await page.waitFor(fits, 5000).catch(() => {})
          expect(
            await page.evaluate<boolean>(fits),
            `${width} ${theme} screen ${index} ${JSON.stringify(await page.evaluate(`(()=>{const p=document.querySelector(${focused}),i=p.querySelector('.shot img');return [i.naturalWidth,i.naturalHeight,i.width,i.height,p.querySelector('.shot').getBoundingClientRect()]})()`))}`,
          ).toBe(true)
          if (out) {
            await page.evaluate(
              `document.querySelector(${JSON.stringify(shown)}).scrollIntoView({block:'start'});true`,
            )
            await Bun.write(
              join(out, `focused-plan-${width}-${theme}-${index}.png`),
              await page.screenshot(),
            )
          }
        }
      }
    }
    // The first screen again: its card opens full size in place, over the Plan.
    const shown = await show(1, true)
    await page.evaluate(
      `document.querySelector(${JSON.stringify(shown)}).scrollIntoView({block:'center'});true`,
    )
    await page.waitFor(`document.querySelector(${JSON.stringify(`${shown} .shot img`)})`)
    const planHash = await page.evaluate<string>("location.hash")
    await page.evaluate(
      `document.querySelector(${JSON.stringify(`${shown} .shot`)}).addEventListener('pointerdown',()=>{window.__focusedScroll=[...document.querySelectorAll('*')].filter(el=>el.scrollTop>0).map(el=>[el,el.scrollTop]);},{once:true});document.querySelector(${JSON.stringify(`${shown} .shot img`)}).dataset.retained='same';true`,
    )
    await page.click(`${shown} .shot`)
    await page.waitFor("document.querySelector('[data-testid=artifact-preview-overlay]')!==null")
    expect(await page.evaluate<string>("location.hash")).toBe(planHash)
    expect(
      await page.evaluate<string>(
        `document.querySelector(${JSON.stringify(`${shown} .shot img`)}).dataset.retained`,
      ),
    ).toBe("same")
    if (out) await Bun.write(join(out, "focused-overlay.png"), await page.screenshot())
    await page.press("Escape")
    await page.waitFor("document.querySelector('[data-testid=artifact-preview-overlay]')===null")
    await page.waitFor(
      `document.activeElement===document.querySelector(${JSON.stringify(`${shown} .shot`)})`,
    )
    expect(
      await page.evaluate<boolean>(
        `document.activeElement===document.querySelector(${JSON.stringify(`${shown} .shot`)})&&window.__focusedScroll.every(([el,top])=>el.scrollTop===top)`,
      ),
    ).toBe(true)
    await show(4, false)
    await page.click('[data-file="artifacts/short-card.html"] .shot')
    await page.waitFor(
      "document.querySelector('[data-testid=artifact-preview-overlay] .dg-preview-dialog-picture')?.getBoundingClientRect().height<400",
    )
    if (out)
      await Bun.write(join(out, "short-preview-no-empty-canvas.png"), await page.screenshot())
    await page.press("Escape")
    await page.waitFor("document.querySelector('[data-testid=artifact-preview-overlay]')===null")
    // Full size is one step past the card: Open in card, then the card header's Open full size.
    await show(1, true)
    await page.evaluate(
      `[...document.querySelector(${JSON.stringify(shown)}).closest('[data-testid=figure-card]').querySelectorAll('[data-testid=preview-actions] button')].find(button=>/Open in card/.test(button.textContent)).setAttribute('data-open-card','true');true`,
    )
    await page.click('[data-open-card="true"]')
    await page.waitFor("document.querySelector('[data-testid=artifact-preview-overlay]')!==null")
    await page.evaluate(
      "[...document.querySelectorAll('[data-testid=artifact-preview-overlay] button')].find(button=>button.textContent.trim()==='Open full size').setAttribute('data-open-full','true');true",
    )
    await page.click('[data-testid=artifact-preview-overlay] [data-open-full="true"]')
    const canonical = `#/artifact/${encodeURIComponent(row.project)}/${encodeURIComponent(".qualitylayer/artifacts/app-model/settings.html")}/workflow-planning`
    // The route is waited for on its own first, so a failure says which half of the proof is missing:
    // the address, or the canvas scrolled to the section.
    await page.waitFor(`location.hash===${JSON.stringify(canonical)}`)
    await page
      .waitFor(
        `location.hash===${JSON.stringify(canonical)}&&document.querySelector('[data-testid=artifact-canvas]')?.scrollTop>0`,
      )
      .catch(async (cause) => {
        await retainSectionProbe("section-failed")
        const state = await page.evaluate(`(() => {
          const canvas = document.querySelector('[data-testid=artifact-canvas]')
          return {
            hash: location.hash,
            canvas: canvas ? {scrollTop: canvas.scrollTop, scrollHeight: canvas.scrollHeight, clientHeight: canvas.clientHeight, scale: canvas.dataset.scale} : null,
            frames: [...document.querySelectorAll('[data-testid=artifact-page-frame]')].map(frame => ({height: frame.getAttribute('height'), box: frame.getBoundingClientRect().toJSON()})),
            notes: [...document.querySelectorAll('.dg-note, [role=alert]')].map(node => node.textContent),
            errors: window.__previewErrors,
          }
        })()`)
        throw new Error(`The exact section was not scrolled to: ${JSON.stringify(state)}`, {
          cause,
        })
      })
    await retainSectionProbe("section-matched")
    expect(
      await page.evaluate<string>(
        "document.querySelector('[data-testid=artifact-shell]').dataset.side",
      ),
    ).toBe("closed")
    if (out) await Bun.write(join(out, "focused-open-exact-section.png"), await page.screenshot())
    const returning = Date.now()
    await page.evaluate("history.back();true")
    // The Plan comes back with its first screen resolved.
    await page.waitFor(`location.hash===${JSON.stringify(planHash)}`)
    await show(1, true)
    const warmReturnMs = Date.now() - returning
    if (out) await Bun.write(join(out, "warm-return.json"), JSON.stringify({ warmReturnMs }))
  } finally {
    await browser?.close()
    await server?.stop()
    fixture.cleanup()
  }
})
