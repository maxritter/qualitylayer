import { expect, test } from "bun:test"
import { join } from "node:path"
import { artifactMenu } from "../helpers/artifactMenu.ts"
import { findChrome, launchChrome, type Page } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { present } from "../helpers/present"
import { leaveAtPlan, runAgent, taskFolder } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"
import { declineImplementChoice, openReader } from "../release/person-actions.ts"

const shot = async (page: Page, name: string) => {
  if (process.env.QUALITYLAYER_DOCS_SHOTS)
    await Bun.write(`${process.env.QUALITYLAYER_DOCS_SHOTS}/${name}.png`, await page.screenshot())
}
const clickVisible = async (page: Page, selector: string) => {
  await page.evaluate(`(() => {
    document.querySelectorAll('[data-large-click]').forEach(el=>el.removeAttribute('data-large-click'));
    const el=[...document.querySelectorAll(${JSON.stringify(selector)})].find(el=>{
      const box=el.getBoundingClientRect();return box.width>0 && box.height>0 && !el.closest('[inert],[hidden]');
    });
    if (!el) throw new Error('No visible control: '+${JSON.stringify(selector)});
    el.setAttribute('data-large-click','true');
  })()`)
  await page.click('[data-large-click="true"]')
}

test.concurrent("a long task folds helper histories, scrolls their actual rows and keeps Cost reachable", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  const trace = await runAgent(repo, "keep large task status reachable", { gate: leaveAtPlan })
  const runtime = (
    await Array.fromAsync(
      new Bun.Glob(`projects/*/tasks/${trace.taskSlug}`).scan({
        cwd: repo.env.QUALITYLAYER_HOME,
        onlyFiles: false,
        absolute: true,
      }),
    )
  )[0]
  expect(runtime).toBeDefined()
  const now = Date.now()
  const ids: string[] = []
  const lines: Record<
    string,
    { id: string; line: string; at: number; started: number; done?: true }
  > = {}
  const slices: Record<string, { n: number; at: number }> = {}
  for (const [group, count] of Object.entries({
    running: 2,
    quiet: 2,
    queued: 11,
    awaiting: 14,
    done: 34,
  })) {
    for (let i = 0; i < count; i++) {
      const id = `${group}-${i}`
      ids.push(id)
      if (group === "queued") continue
      lines[id] = {
        id,
        line: `${group} helper ${i} · checking the long task's preserved evidence and document passages`,
        started: now - 300_000,
        at: group === "quiet" ? now - 3_600_000 : now,
        ...(group === "done" || group === "awaiting" ? { done: true } : {}),
      }
      if (group === "awaiting") slices[id] = { n: i + 1, at: now - 300_000 }
    }
  }
  await Bun.write(
    join(present(runtime, "runtime"), "helpers.json"),
    JSON.stringify({ started: now, stage: "plan", role: "research", ids, lines, slices }),
  )
  const server = await startCockpit(repo)
  const task = present(((await server.json("/api/tasks")).tasks as { id: string }[])[0], "the task")
  const browser = await launchChrome(present(findChrome(), "a Chrome install"), {
    window: { width: 1280, height: 700 },
  })
  try {
    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(task.id)}`,
    )
    for (const [width, theme] of [
      [1280, "light"],
      [760, "dark"],
      [390, "light"],
    ] as const) {
      await page.viewport(width, 700)
      await page.evaluate(
        `document.documentElement.dataset.theme=${JSON.stringify(theme)};document.documentElement.classList.toggle('dark',${theme === "dark"})`,
      )
      // Resizing moves the chip to the compact header's portal; wait for that layout to settle.
      await page.waitFor(
        "[...document.querySelectorAll('.ir-agent-chip')].some(el=>el.getBoundingClientRect().width>0 && el.getBoundingClientRect().height>0)",
      )
      await clickVisible(page, ".ir-agent-chip")
      await page.waitFor("document.querySelector('[data-testid=agent-details]')")
      await page.evaluate(
        `document.documentElement.dataset.theme=${JSON.stringify(theme)};document.documentElement.classList.toggle('dark',${theme === "dark"})`,
      )
      await page.evaluate(
        "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))",
      )
      await shot(page, `large-status-folded-${width}-${theme}`)
      // The 63 helpers wait behind one closed fold; the lead's activity and Cost stay in view.
      expect(
        await page.evaluate<[boolean, number]>(
          "[document.querySelector('[data-testid=agent-details]').open,document.querySelectorAll('[data-testid=helper-history] .ir-agent-row').length]",
        ),
      ).toEqual([false, 63])
      await page.click("[data-testid=agent-details] summary")
      await page.waitFor("document.querySelector('[data-testid=agent-details]').open")
      expect(
        await page.evaluate<boolean>(`(() => {
        const panel=document.querySelector('[data-testid=interaction-status-panel]') ?? document.querySelector('[role=dialog]');
        const scroll=document.querySelector('[data-testid=status-panel-scroll]');
        const p=panel.getBoundingClientRect();
        // Cost is the header's own button (one fact, one place): the panel carries no link to it.
        return p.left>=0 && p.right<=innerWidth+1 && p.top>=0 && p.bottom<=innerHeight+1 &&
          !panel.querySelector('.ir-status-cost') && scroll.scrollHeight>scroll.clientHeight;
      })()`),
      ).toBe(true)
      await page.evaluate(
        "document.querySelector('[data-testid=status-panel-scroll]').scrollTo({top:100000,behavior:'instant'})",
      )
      await page.waitFor("document.querySelector('[data-testid=status-panel-scroll]').scrollTop>0")
      expect(
        await page.evaluate<boolean>(`(() => {
        const scroll=document.querySelector('[data-testid=status-panel-scroll]').getBoundingClientRect();
        const last=document.querySelector('[data-testid=helper-history] .ir-agent-row:last-child').getBoundingClientRect();
        return last.top>=scroll.top-1 && last.bottom<=scroll.bottom+1;
      })()`),
      ).toBe(true)
      await shot(page, `large-status-${width}-${theme}`)
      await page.press("Escape")
      await page.waitFor("!document.querySelector('[data-testid=status-panel-body]')")
      // The measured header may fold Cost at any width when the task title needs the space.
      const costOpen =
        "document.querySelector('[role=dialog]') && !document.querySelector('[data-testid=status-panel-body]')"
      const directCost = await page.evaluate<boolean>(`(() => {
        const button=document.querySelector('[aria-label="Cost"]');
        const box=button?.getBoundingClientRect();return !!box && box.width>0 && box.height>0;
      })()`)
      if (!directCost) {
        await clickVisible(page, '[aria-label="More"]')
        await page.waitFor("document.querySelector('[role=menu][data-open]')")
        await page.evaluate(
          "document.querySelectorAll('[data-large-cost-menu]').forEach(el=>el.removeAttribute('data-large-cost-menu'));[...document.querySelectorAll('[role=menu][data-open] [role=menuitem]')].find(el=>/^(What it cost|Cost)$/.test(el.textContent.trim())).setAttribute('data-large-cost-menu','true')",
        )
        await page.click('[data-large-cost-menu="true"]')
        await page.waitFor(costOpen)
      } else await clickVisible(page, '[aria-label="Cost"]')
      await page.waitFor(
        "document.querySelector('[role=dialog]') && !document.querySelector('[data-testid=status-panel-body]')",
      )
      expect(
        await page.evaluate<string>("document.querySelector('[role=dialog]').textContent"),
      ).toMatch(/cost|list price/i)
      await page.press("Escape")
      await page.waitFor("!document.querySelector('[role=dialog]')")
      if (width <= 480) {
        await clickVisible(page, '[aria-label="More"]')
        await page.waitFor("document.querySelector('[role=menu][data-open]')")
        const entries = await page.evaluate<number>(
          "document.querySelectorAll('[role=menu][data-open] [role=menuitem]').length",
        )
        for (let n = 0; n <= entries; n++) {
          if (
            await page.evaluate<boolean>(
              "document.activeElement?.textContent.trim()==='What it cost'",
            )
          )
            break
          await page.press("ArrowDown")
        }
        expect(await page.evaluate<string>("document.activeElement?.textContent.trim()")).toBe(
          "What it cost",
        )
        await page.press("Enter")
        await page.waitFor(costOpen)
        expect(
          await page.evaluate<string>("document.querySelector('[role=dialog]').textContent"),
        ).toMatch(/cost|list price/i)
        await page.press("Escape")
        await page.waitFor("!document.querySelector('[role=dialog]')")
      }
    }
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
})

test.concurrent("full-size long Discuss and an Implement artifact in Phone reserve the visible icon rail", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  const trace = await runAgent(repo, "read a long task and inspect its phone artifact", {
    stopAt: "implement",
  })
  const folder = taskFolder(repo.repo, trace.taskSlug)
  const discuss = join(folder, "01-plan.md")
  await Bun.write(
    discuss,
    `${await Bun.file(discuss).text()}\n\n## Large saved discussion\n\n${Array.from({ length: 100 }, (_, i) => `Preserved passage ${i}: the reader keeps every question, decision and long explanation reachable.\n\n`).join("")}`,
  )
  expect(
    (
      await repo.run([
        "artifact",
        "new",
        "phone-check",
        "--task",
        trace.taskSlug,
        "--purpose",
        "Read the long task on a phone",
      ])
    ).json.ok,
  ).toBe(true)
  const server = await startCockpit(repo)
  const task = present(((await server.json("/api/tasks")).tasks as { id: string }[])[0], "the task")
  const browser = await launchChrome(present(findChrome(), "a Chrome install"), {
    window: { width: 1280, height: 900 },
  })
  try {
    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(task.id)}`,
    )
    await page.waitFor("document.querySelector('[data-testid=task-view]')")
    // The task waits for its build to start: the App offers the start in a dialog first.
    await declineImplementChoice(page)
    for (const [width, theme] of [
      [1280, "light"],
      [760, "dark"],
      [390, "light"],
    ] as const) {
      await page.viewport(width, 900)
      await page.evaluate(
        `document.documentElement.dataset.theme=${JSON.stringify(theme)};document.documentElement.classList.toggle('dark',${theme === "dark"})`,
      )
      await page.evaluate(
        `location.hash=${JSON.stringify(`#/task/${encodeURIComponent(task.id)}/01-plan.md`)}`,
      )
      await page.waitFor(
        "document.querySelector('[data-testid=task-head]') && !document.querySelector('[data-testid=artifact-page]')",
      )
      await declineImplementChoice(page)
      await openReader(page, "01-plan.md")
      await page.waitFor(
        "!!document.querySelector('[data-testid=document-workspace] [data-testid=doc-reader]') || [...document.querySelectorAll('[data-testid=document-workspace] [data-testid=step-page][data-step=plan] [data-testid=file-row] button')].some(el=>{const b=el.getBoundingClientRect();return b.width>0&&b.height>0&&!el.closest('[inert],[hidden]')})",
      )
      // The step page folds a section its schema does not list; the whole file, with every passage in
      // reach, is the Reader the page's "Read the discussion" row opens.
      if (
        !(await page.evaluate<boolean>(
          "!!document.querySelector('[data-testid=document-workspace] [data-testid=doc-reader]')",
        ))
      )
        await clickVisible(page, "[data-testid=document-workspace] [data-testid=file-row] button")
      await page.waitFor(
        "document.querySelector('[data-testid=document-workspace] [data-testid=doc-reader]') && !document.querySelector('[aria-label=\"Document full size · F\"]')",
      )
      await page.waitFor(
        "[...document.querySelectorAll('[data-testid=document-workspace] [data-testid=doc-reader], [data-testid=document-workspace] [data-testid=step-page]')].some(el=>el.getBoundingClientRect().width>0 && el.textContent.includes('Preserved passage 99:'))",
      )
      await page.evaluate(`(async () => {
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const grids = document.querySelectorAll('[data-testid=shell], [data-testid=task-view]');
        const transitions = [...grids].flatMap(el => el.getAnimations()).filter(animation =>
          animation.playState === 'running' && animation.transitionProperty === 'grid-template-columns');
        await Promise.all(transitions.map(animation => animation.finished.catch(() => {})));
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return true;
      })()`)
      const discussGeometry = await page.evaluate<{
        right: number
        boxes: { selector: string; left: number; width: number }[]
        overflow: number
      }>(`(() => {
        const sidebar=document.querySelector('[data-testid=sidebar]');
        const right=sidebar&&sidebar.getBoundingClientRect().width>100?sidebar.getBoundingClientRect().right:0;
        const selectors=['[data-testid=task-head] h1, [data-testid=top-bar] > b','nav[aria-label="The task’s steps"]','[data-testid=document-workspace] [data-testid=doc-reader], [data-testid=document-workspace] [data-testid=step-page]'];
        const boxes=selectors.map(selector=>{const el=[...document.querySelectorAll(selector)].find(el=>el.getBoundingClientRect().width>0); const box=el?.getBoundingClientRect(); return {selector,left:box?.left??-1,width:box?.width??0}});
        return {right,boxes,overflow:Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth)};
      })()`)
      expect(discussGeometry.overflow).toBe(0)
      expect(
        await page.evaluate<boolean>("!document.querySelector('[data-testid=question-batch]')"),
      ).toBe(true)
      for (const box of discussGeometry.boxes) {
        expect(box.width, box.selector).toBeGreaterThan(0)
        expect(box.left, JSON.stringify(discussGeometry)).toBeGreaterThanOrEqual(
          discussGeometry.right,
        )
      }
      await page.evaluate(
        `document.documentElement.dataset.theme=${JSON.stringify(theme)};document.documentElement.classList.toggle('dark',${theme === "dark"})`,
      )
      await shot(page, `large-discuss-${width}-${theme}`)
      await page.evaluate(`(() => {
        const tail=[...document.querySelectorAll('[data-testid=document-workspace] [data-testid=doc-reader] p, [data-testid=document-workspace] [data-testid=step-page] p')].find(el=>el.getBoundingClientRect().width>0 && el.textContent.startsWith('Preserved passage 99:'));
        if (!tail) throw new Error('The final saved passage is missing');
        tail.setAttribute('data-large-tail','true');
        tail.scrollIntoView({block:'end',behavior:'instant'});
      })()`)
      await page.waitFor(
        "(() => {const range=document.createRange();range.selectNodeContents(document.querySelector('[data-large-tail]'));const r=range.getBoundingClientRect();return r.top>=0 && r.bottom<=innerHeight})()",
      )
      expect(
        await page.evaluate<string>("document.querySelector('[data-large-tail]').textContent"),
      ).toContain("every question, decision and long explanation reachable")
      await page.evaluate(
        "(() => {let el=document.querySelector('[data-large-tail]');while(el){el.scrollTo({top:0,behavior:'instant'});el=el.parentElement}})()",
      )
      if (
        !(await page.evaluate<boolean>(
          "[...document.querySelectorAll('[data-testid=right-sidebar]')].some(el=>el.getBoundingClientRect().width>0 && !el.closest('[inert],[hidden]'))",
        ))
      )
        await clickVisible(page, '[data-testid="sidebar-button"]')
      await clickVisible(page, "#rs-tab-files")
      await page.waitFor("document.querySelector('[data-testid=artifact-row]')")
      await clickVisible(page, '[data-testid="artifact-row"]')
      await page.waitFor("document.querySelector('[data-testid=artifact-page-frame]')")
      await page.waitFor("document.querySelector('[data-testid=artifact-page]')")
      expect(
        await page.evaluate<boolean>("!!document.querySelector('[aria-label*=\"ull size\"]')"),
      ).toBe(false)
      await artifactMenu(page, "View", "Phone")
      await page.waitFor(
        "document.querySelector('[data-testid=artifact-page-frame]').style.width==='390px'",
      )
      expect(
        await page.evaluate<boolean>(`(() => {
        const selectors=['.dg-bar .nm','.ir-agent-chip','[data-testid=artifact-zoom], [data-testid=artifact-view-options]','[aria-label="More artifact tools"]','[data-testid=artifact-canvas]'];
        return selectors.every(s=>{const el=document.querySelector(s);return !!el && el.getBoundingClientRect().left>=0}) &&
          document.documentElement.scrollWidth<=document.documentElement.clientWidth;
      })()`),
      ).toBe(true)
      if (await page.evaluate<boolean>("!!document.querySelector('[data-testid=artifact-zoom]')")) {
        await clickVisible(page, "[data-testid=artifact-zoom]")
        expect(
          await page.evaluate<string>(
            "document.querySelector('[data-testid=artifact-zoom]').textContent.trim()",
          ),
        ).toBe("Fit")
      } else {
        await clickVisible(page, "[data-testid=artifact-view-options]")
        await page.waitFor(
          "[...document.querySelectorAll('[role=menuitemradio]')].some(item=>item.textContent.trim().startsWith('Fit the width'))",
        )
        expect(
          await page.evaluate<boolean>(`(() => {
            const item=[...document.querySelectorAll('[role=menuitemradio]')].find(item=>item.textContent.trim().startsWith('Fit the width'));
            item.setAttribute('data-large-fit','true');
            const menu=item.closest('[role=menu]');
            return [item,menu].every(el=>{const r=el.getBoundingClientRect();return r.width>0&&r.height>0&&r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight});
          })()`),
        ).toBe(true)
        await page.click('[data-large-fit="true"]')
        if (await page.evaluate<boolean>("!!document.querySelector('[role=menu]')"))
          await page.press("Escape")
        await page.waitFor("!document.querySelector('[role=menu]')")
      }
      expect(
        await page.evaluate<boolean>(
          "document.querySelector('[data-testid=artifact-page-frame]').style.width==='390px' && document.documentElement.scrollWidth<=document.documentElement.clientWidth",
        ),
      ).toBe(true)
      await shot(page, `large-artifact-phone-${width}-${theme}`)
    }
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
})
