import { expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { openOptionsScript } from "../helpers/launch-options.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"
import { declineImplementChoice } from "../release/person-actions.ts"

const dialog = ".q-build-launch-dialog"
const card = `${dialog} [data-testid="implement-start"]`
const body = `${card} .q-start-body`
const workspace = `${card} [data-testid="launch-branch"] [role="radiogroup"]`
const visible = `(el)=>{if(!el)return false;const box=el.getBoundingClientRect();return box.width>0&&box.height>0&&getComputedStyle(el).visibility==='visible'&&!el.closest('[inert],[hidden]')&&box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight}`

test("the approved build dialog keeps every workspace choice readable and reachable at supported native window sizes", async () => {
  await ensureBuilt()
  const fixture = await tmpRepo()
  await mkdir(join(fixture.home, ".claude"), { recursive: true })
  fixture.env.CLAUDE_CODE_SESSION_ID = "workspace-width-fixture"
  const trace = await runAgent(fixture, "add a version flag to the CLI")
  expect(trace.final.json.stop).toBe("implement")
  const server = await startCockpit(fixture)
  const executable = findChrome()
  if (!executable) {
    await server.kill()
    fixture.cleanup()
    throw new Error("Chrome required for the build workspace layout regression")
  }
  const browser = await launchChrome(executable, {
    env: fixture.env,
    window: { width: 1024, height: 720 },
  })
  let recordSetup: ((phase: string) => Promise<void>) | undefined
  try {
    const tasks = (await server.json("/api/tasks")).tasks as {
      id: string
      slug: string
      stage: string
    }[]
    const task = tasks.find((entry) => entry.slug === trace.taskSlug)
    expect(task?.stage).toBe("implement")
    if (!task) throw new Error("The approved fixture task was not found")
    const page = await browser.open(
      `${server.base}/?token=${server.token}&in=app#/task/${encodeURIComponent(task.id)}`,
    )
    const setupStates: unknown[] = []
    recordSetup = async (phase) => {
      const state = await page.evaluate(`(() => {
        const facts=el=>el?{label:el.getAttribute('aria-label'),selected:el.getAttribute('aria-selected'),disabled:el.getAttribute('aria-disabled'),hidden:el.hidden,inert:!!el.closest('[inert]'),visible:(${visible})(el),box:el.getBoundingClientRect().toJSON()}:null;
        const task=document.querySelector('[data-testid=task-view]');
        const side=document.querySelector('[data-testid=right-sidebar]');
        return {phase:${JSON.stringify(phase)},hash:location.hash,viewport:{width:innerWidth,height:innerHeight},nav:document.querySelector('[data-testid=shell]')?.dataset.nav,
          toggles:[...document.querySelectorAll('[data-testid=sidebar-button]')].slice(0,4).map(facts),
          rail:task?.dataset.rail,task: facts(task),sidebar:{...facts(side),tab:side?.dataset.tab,parent:facts(side?.closest('.ir-task-sidebar-column'))},
          tabs:[...(side?.querySelectorAll('[role=tab]')??[])].slice(0,6).map(facts),
          ready:[...document.querySelectorAll('[data-testid=task-agent-build-ready]')].slice(0,2).map(facts),
          starts:[...document.querySelectorAll('[data-testid=task-agent-build-ready] button')].slice(0,4).map(button=>({...facts(button),text:button.textContent?.trim()})),
          overlays:[...document.querySelectorAll('[role=dialog],[data-testid=tour],[data-testid=blocked]')].filter(${visible}).slice(0,4).map(facts)};
      })()`)
      if (setupStates.length < 64) setupStates.push(state)
      const output = process.env.QUALITYLAYER_DOCS_SHOTS ?? fixture.root
      await Bun.write(
        join(output, "workspace-setup-state.json"),
        JSON.stringify(setupStates, null, 2),
      )
      if (phase === "failure")
        await Bun.write(join(output, "workspace-setup-failure.png"), await page.screenshot())
    }
    await page.evaluate(`(() => {
      window.__workspaceStartRequests=[];
      const original=window.fetch;
      window.fetch=function(input,init){
        const path=new URL(input instanceof Request?input.url:String(input),location.href).pathname;
        const method=(init?.method??(input instanceof Request?input.method:'GET')).toUpperCase();
        if(method==='POST'&&(path==='/api/agent-runs'||new RegExp('^/api/tasks/[^/]+/start$').test(path)))
          window.__workspaceStartRequests.push({path,method});
        return original.call(this,input,init);
      };
    })()`)
    const cases: unknown[] = []
    // Tauri's minimum is 900×600 and its default is 1280×860; 1024×720 keeps the compact case.
    for (const [width, height, theme] of [
      [900, 600, "light"],
      [900, 600, "dark"],
      [1024, 720, "light"],
      [1024, 720, "dark"],
      [1280, 860, "light"],
      [1280, 860, "dark"],
    ] as const) {
      await page.viewport(width, height)
      await page.evaluate(
        `document.documentElement.dataset.theme=${JSON.stringify(theme)};document.documentElement.classList.toggle('dark',${theme === "dark"})`,
      )
      await declineImplementChoice(page)
      await recordSetup("before-sidebar-toggle")
      await page.waitFor(
        `[...document.querySelectorAll('[data-testid=sidebar-button]')].some(${visible})`,
      )
      const toggleLabel = await page.evaluate<string>(`(() => {
        const button=[...document.querySelectorAll('[data-testid=sidebar-button]')].find(${visible});
        button.setAttribute('data-workspace-sidebar-toggle','true');
        return button.getAttribute('aria-label');
      })()`)
      expect(["Show the sidebar", "Hide the sidebar"]).toContain(toggleLabel)
      if (toggleLabel === "Show the sidebar")
        await page.click('[data-workspace-sidebar-toggle="true"]')
      await recordSetup("after-sidebar-toggle")
      await page.waitFor(`(() => {
        const task=document.querySelector('[data-testid=task-view]');
        const side=document.querySelector('[data-testid=right-sidebar]');
        const parent=side?.closest('.ir-task-sidebar-column');
        return task?.dataset.rail==='open'&&(${visible})(side)&&(${visible})(parent);
      })()`)
      await recordSetup("sidebar-open")
      const readyVisible = `([...document.querySelectorAll('[data-testid=task-agent-build-ready] button')].some(button=>button.textContent.trim()==='Start the build'&&(${visible})(button)))`
      if (!(await page.evaluate<boolean>(readyVisible))) {
        const agentTab = `[...document.querySelectorAll('[data-testid=right-sidebar] [role=tab]')].find(button=>['Conversation','Agent'].includes(button.getAttribute('aria-label')??button.textContent.trim())&&button.getAttribute('aria-disabled')!=='true'&&(${visible})(button))`
        await page.waitFor(`Boolean(${agentTab})`)
        await page.evaluate(`(${agentTab}).setAttribute('data-workspace-agent-tab','true')`)
        await page.click('[data-workspace-agent-tab="true"]')
      }
      await recordSetup("agent-panel-selected")
      await page.waitFor(readyVisible)
      await recordSetup("ready-visible")
      await page.evaluate(
        `[...document.querySelectorAll('[data-testid=task-agent-build-ready] button')].find(button=>button.textContent.trim()==='Start the build'&&(${visible})(button)).setAttribute('data-workspace-start-build','true')`,
      )
      await page.click('[data-workspace-start-build="true"]')
      await page.waitFor(`(() => {
          const popup=document.querySelector(${JSON.stringify(dialog)});
          return popup&&getComputedStyle(popup).opacity==='1'&&!popup.getAnimations().some(animation=>animation.playState==='running');
        })()`)
      await recordSetup("modal-open")
      await page.evaluate(openOptionsScript(card))
      await page.click(`${card} label:has(input[type="radio"][value="app"])`)
      await page.waitFor(`(() => {
          const radios=[...document.querySelectorAll(${JSON.stringify(`${workspace} [role=radio]`)})];
          return radios.length===3&&radios.every(button=>!button.disabled&&button.getAttribute('aria-disabled')!=='true');
        })()`)
      await page.evaluate(
        `document.querySelector(${JSON.stringify(workspace)}).scrollIntoView({block:'center',behavior:'instant'})`,
      )
      await page.evaluate(
        "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
      )
      const measured = await page.evaluate<{
        viewport: { width: number; height: number }
        container: number
        bodyInside: boolean
        dialogInside: boolean
        sidebarBehind: boolean
        footerVisible: boolean
        sideways: number
        rows: { text: string; contained: boolean; textFits: boolean; visible: boolean }[]
      }>(`(() => {
          const popup=document.querySelector(${JSON.stringify(dialog)});
          const bounds=popup.getBoundingClientRect();
          const body=document.querySelector(${JSON.stringify(body)}).getBoundingClientRect();
          const group=document.querySelector(${JSON.stringify(workspace)}).getBoundingClientRect();
          const footer=document.querySelector(${JSON.stringify(`${card} .q-start-go`)}).getBoundingClientRect();
          const sidebar=document.querySelector('[data-testid=right-sidebar]');
          const side=sidebar?.getBoundingClientRect();
          return {viewport:{width:innerWidth,height:innerHeight},container:body.width,
            dialogInside:bounds.left>=0&&bounds.right<=innerWidth&&bounds.top>=0&&bounds.bottom<=innerHeight,
            bodyInside:body.left>=bounds.left&&body.right<=bounds.right&&body.top>=bounds.top&&body.bottom<=bounds.bottom,
            sidebarBehind:!!side&&side.width>0&&side.height>0&&!popup.contains(sidebar),
            footerVisible:footer.left>=bounds.left&&footer.right<=bounds.right&&footer.top>=bounds.top&&footer.bottom<=bounds.bottom&&footer.bottom<=innerHeight,
            sideways:document.documentElement.scrollWidth-innerWidth,
            rows:[...document.querySelectorAll(${JSON.stringify(`${workspace} [role=radio]`)})].map(button=>{
              const box=button.getBoundingClientRect();
              const walker=document.createTreeWalker(button,NodeFilter.SHOW_TEXT);
              const rects=[];let node;
              while(node=walker.nextNode())if(node.textContent.trim()){
                const range=document.createRange();range.selectNodeContents(node);rects.push(...range.getClientRects());
              }
              return {text:button.textContent.trim(),
                contained:box.width>0&&box.left>=group.left-1&&box.right<=group.right+1&&box.left>=body.left-1&&box.right<=body.right+1,
                textFits:rects.length>0&&rects.every(rect=>rect.left>=box.left-1&&rect.right<=box.right+1&&rect.top>=box.top-1&&rect.bottom<=box.bottom+1),
                visible:box.left>=0&&box.right<=innerWidth&&box.top>=body.top&&box.bottom<=body.bottom&&box.bottom<=innerHeight};
            })};
        })()`)
      expect(measured.viewport).toEqual({ width, height })
      expect(measured.container).toBeGreaterThan(200)
      expect(measured.dialogInside).toBe(true)
      expect(measured.bodyInside).toBe(true)
      expect(measured.sidebarBehind).toBe(true)
      expect(measured.footerVisible).toBe(true)
      expect(measured.sideways).toBeLessThanOrEqual(1)
      expect(measured.rows.map((row) => row.text)).toEqual([
        "Current branch",
        "New branch",
        "New worktree",
      ])
      for (const row of measured.rows) {
        expect(row.contained).toBe(true)
        expect(row.textFits).toBe(true)
        expect(row.visible).toBe(true)
      }
      for (let index = 0; index < 3; index++) {
        await page.click(`${workspace} [role="radio"]:nth-of-type(${index + 1})`)
        await page.waitFor(
          `document.querySelectorAll(${JSON.stringify(`${workspace} [role="radio"]`)})[${index}]?.getAttribute('aria-checked')==='true'`,
        )
      }
      await page.click(`${workspace} [role="radio"]:first-of-type`)
      for (const [key, index] of [
        ["ArrowRight", 1],
        ["ArrowRight", 2],
        ["ArrowLeft", 1],
        ["ArrowLeft", 0],
      ] as const) {
        await page.press(key)
        await page.waitFor(`(() => {
            const button=document.querySelectorAll(${JSON.stringify(`${workspace} [role="radio"]`)})[${index}];
            return button?.getAttribute('aria-checked')==='true'&&document.activeElement===button;
          })()`)
      }
      const requests = await page.evaluate<unknown[]>("window.__workspaceStartRequests")
      expect(requests).toEqual([])
      expect(((await server.json("/api/agent-runs")).runs as unknown[]).length).toBe(0)
      cases.push({
        width,
        height,
        theme,
        measured,
        pointerChoices: 3,
        keyboardChoices: 3,
        requests,
      })
      const output = process.env.QUALITYLAYER_DOCS_SHOTS
      if (output) {
        await Bun.write(
          join(output, `workspace-modal-${width}-${theme}.png`),
          await page.screenshot(),
        )
        await Bun.write(
          join(output, "workspace-modal-proof.json"),
          JSON.stringify({ cases }, null, 2),
        )
      }
      await page.evaluate(
        `([...document.querySelectorAll(${JSON.stringify(`${card} .q-start-go button`)})].find(button=>button.textContent.trim()==='Cancel')).setAttribute('data-workspace-cancel','true')`,
      )
      await page.click('[data-workspace-cancel="true"]')
      await page.waitFor(`!document.querySelector(${JSON.stringify(dialog)})`)
      await recordSetup("cancelled")
      expect(page.errors).toEqual([])
    }
    expect(await page.evaluate<unknown[]>("window.__workspaceStartRequests")).toEqual([])
    expect(((await server.json("/api/agent-runs")).runs as unknown[]).length).toBe(0)
  } catch (error) {
    await recordSetup?.("failure").catch(() => {})
    throw error
  } finally {
    await browser.close()
    await server.kill()
    fixture.cleanup()
  }
})
