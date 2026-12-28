import { expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { declineImplementChoice } from "../helpers/app-by-selector.ts"
import { findChrome, launchChrome, type Page, skipAppTour } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { openOptionsScript } from "../helpers/launch-options.ts"
import { present } from "../helpers/present"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

/**
 * The sidebar's Report control as the person sees it at any column width: one visible label inside
 * its button and the column, and clear of the foot icons beside it.
 */
const reportControlScript = `(() => {
  const side=document.querySelector('[data-testid=sidebar]'), box=side.getBoundingClientRect(), button=side.querySelector('[data-testid=feedback-button]'), rect=button.getBoundingClientRect();
  const shown=[...button.querySelectorAll('span')].filter(e=>getComputedStyle(e).display!=='none');
  const others=[...button.closest('.q-footrow').querySelectorAll('button:not([data-testid=feedback-button]),a')].map(e=>e.getBoundingClientRect()).filter(r=>r.width>0);
  return {labels:shown.filter(e=>e.textContent.trim()!=='').length,
    inButton:shown.every(e=>{const r=e.getBoundingClientRect();return r.left>=rect.left-0.5&&r.right<=rect.right+0.5})&&button.scrollWidth<=button.clientWidth+1,
    inColumn:rect.left>=box.left&&rect.right<=box.right,
    clear:others.every(r=>r.right<=rect.left+0.5)}
})()`
const reportControlFits = { labels: 1, inButton: true, inColumn: true, clear: true }

async function showNavigation(page: Page) {
  if (
    await page.evaluate<boolean>(
      "document.querySelector('[data-testid=shell]')?.dataset.nav==='closed'",
    )
  ) {
    await page.click('[aria-label^="Show the task list"], [aria-label="Expand the task list"]')
    await page.waitFor("document.querySelector('[data-testid=shell]')?.dataset.nav==='open'")
  }
}
/** Choose where the agent runs in a launch card, when the card offers the choice. */
async function chooseWhere(page: Page, card: string, destination: "app" | "terminal") {
  const segment = `${card} [role="radiogroup"][aria-label="New task: where the agent runs"] [role="radio"]:nth-of-type(${destination === "app" ? 1 : 2})`
  if (await page.evaluate<boolean>(`!!document.querySelector(${JSON.stringify(segment)})`)) {
    await page.click(segment)
    return
  }
  await page.evaluate(openOptionsScript(card))
  if (
    await page.evaluate<boolean>(
      `!!document.querySelector('${card} input[type=radio][value=${destination}]')`,
    )
  )
    await page.click(`${card} label:has(input[type="radio"][value="${destination}"])`)
}
async function applyTheme(page: Page, theme: string) {
  if (await page.evaluate<boolean>(`document.documentElement.dataset.theme==='${theme}'`)) return
  const visible = await page.evaluate<boolean>(
    "(()=>{const b=document.querySelector('[data-testid=theme-toggle]');return !!b&&getComputedStyle(b).visibility!=='hidden'&&b.getBoundingClientRect().width>0})()",
  )
  if (!visible) {
    await page.click(
      '[aria-label^="Menu"], [aria-label^="Show the task list"], [aria-label="Expand the task list"]',
    )
    await page.waitFor(
      "(()=>{const b=document.querySelector('[data-testid=theme-toggle]');return !!b&&getComputedStyle(b).visibility!=='hidden'&&b.getBoundingClientRect().width>0})()",
    )
  }
  for (let n = 0; n < 2; n++) {
    if (await page.evaluate<boolean>(`document.documentElement.dataset.theme==='${theme}'`)) break
    const next = await page.evaluate<string>(
      "document.querySelector('[data-testid=theme-toggle]').getAttribute('aria-label')==='Dark theme'?'dark':'light'",
    )
    await page.click('[data-testid="theme-toggle"]')
    await page.waitFor(`document.documentElement.dataset.theme==='${next}'`)
  }
  if (
    await page.evaluate<boolean>("!!document.querySelector('[role=dialog] [data-testid=sidebar]')")
  ) {
    await page.click('[role="dialog"] [aria-label="Hide the task list"]')
    await page.waitFor("!document.querySelector('[role=dialog] [data-testid=sidebar]')")
  }
  await page.waitFor(`document.documentElement.dataset.theme==='${theme}'`)
}

test.concurrent("Home separates attention and running without showing recorded priced or unpriced spend", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  await runAgent(repo, "add a --version flag", { stopAt: "stop:implement" })
  const now = Date.now()
  const rows = [
    { call: "priced", taskId: "p~priced", title: "Priced task", usd: 18.26 },
    { call: "unpriced", taskId: "p~unpriced", title: "Unpriced task", usd: null },
  ].map((row) => ({
    ...row,
    at: now,
    model: row.usd === null ? "unlisted-model" : "priced-model",
    input: row.usd === null ? 478_000_000 : 1_000,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
  }))
  const cost = join(repo.home, ".qualitylayer", "cost")
  await mkdir(cost, { recursive: true })
  await Bun.write(
    join(cost, `${new Date(now).toISOString().slice(0, 7)}.ndjson`),
    `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`,
  )
  const server = await startCockpit(repo)
  const browser = await launchChrome(present(findChrome(), "a Chrome install"), {
    window: { width: 1280, height: 900 },
  })
  const shots = process.env.QUALITYLAYER_SHELL_SHOTS
  if (shots) await mkdir(shots, { recursive: true })
  try {
    const page = await browser.open(`${server.base}/?token=${server.token}`)
    await skipAppTour(page)
    await page.waitFor(
      "document.querySelector('[data-testid=home]')||[...document.querySelectorAll('button')].some(b=>b.textContent==='Open QualityLayer')",
    )
    if (
      await page.evaluate<boolean>(
        "[...document.querySelectorAll('button')].some(b=>b.textContent==='Open QualityLayer')",
      )
    ) {
      await page.evaluate(
        "[...document.querySelectorAll('button')].find(b=>b.textContent==='Open QualityLayer').click();true",
      )
    }
    await page.waitFor(
      "document.querySelector('[data-testid=needs-you]') && document.querySelector('[data-testid=in-progress]')",
    )
    for (const width of [1280, 390]) {
      await page.viewport(width, 900)
      for (const theme of ["light", "dark"]) {
        await applyTheme(page, theme)
        const state = await page.evaluate<{
          fits: boolean
          spending: boolean
          dollars: boolean
          controls: number
          separated: boolean
        }>(`(() => {
          const home = document.querySelector('[data-testid=home]')
          const needs = home.querySelector('[data-testid=needs-you]').getBoundingClientRect()
          const running = home.querySelector('[data-testid=in-progress]').getBoundingClientRect()
          return {
            fits: document.documentElement.scrollWidth <= innerWidth,
            spending: !!home.querySelector('[data-testid=home-spending], [data-testid=interaction-home-facts]'),
            dollars: home.textContent.includes('$'),
            controls: [...home.querySelectorAll('button')].filter(button => /cost|notifications|shipped/i.test(button.textContent)).length,
            separated: needs.bottom < running.top
          }
        })()`)
        expect(state).toEqual({
          fits: true,
          spending: false,
          dollars: false,
          controls: 0,
          separated: true,
        })
        if (shots)
          await Bun.write(
            join(shots, `home-personal-${width}-${theme}.png`),
            await page.screenshot(),
          )
      }
    }
    expect(
      page.requests.filter(
        (url) => url.includes("/api/interaction/shell/home") || /\/cost(?:\?|$)/.test(url),
      ),
    ).toEqual([])
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
})

test.concurrent("the reviewed Home and copied New/Start controls fit desktop and phone", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  const trace = await runAgent(repo, "add a --version flag", { stopAt: "stop:implement" })
  await mkdir(join(repo.home, ".claude"), { recursive: true })
  await mkdir(join(repo.home, ".codex"), { recursive: true })
  await Bun.write(join(repo.home, ".claude", "settings.json"), "{}")
  await Bun.write(join(repo.home, ".codex", "config.toml"), "")
  const server = await startCockpit(repo)
  const browser = await launchChrome(present(findChrome(), "a Chrome install"), {
    window: { width: 1440, height: 900 },
  })
  const shots = process.env.QUALITYLAYER_SHELL_SHOTS
  if (shots) await mkdir(shots, { recursive: true })
  try {
    const task = present(
      ((await server.json("/api/tasks")).tasks as { id: string; slug: string }[]).find(
        (t) => t.slug === trace.taskSlug,
      ),
      "the task",
    )
    await browser.allowClipboard(server.base)
    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(task.id)}`,
    )
    await page.waitFor("document.querySelector('[data-testid=task-view]')")
    // This task waits for its build to start: the App offers the start in a dialog first.
    await declineImplementChoice(page)
    await showNavigation(page)
    await page.click(".ir-home-nav")
    await skipAppTour(page)
    await page.waitFor("document.querySelector('[data-testid=home]')")
    for (const width of [1440, 390]) {
      await page.viewport(width, 900)
      for (const theme of ["light", "dark"]) {
        await applyTheme(page, theme)
        if (shots)
          await Bun.write(join(shots, `t60-home-${width}-${theme}.png`), await page.screenshot())
        expect(
          await page.evaluate<boolean>("document.documentElement.scrollWidth<=innerWidth"),
        ).toBe(true)
        expect(
          await page.evaluate<boolean>(
            "![...document.querySelectorAll('.ir-home-header button')].some(e=>e.textContent.includes('0 agents')||e.textContent.includes('Nothing for you'))",
          ),
        ).toBe(true)
        await page.click('[data-testid="new-task-button"]')
        await page.waitFor("document.querySelector('.ses-new-mi[data-kind=task]')")
        await page.click('.ses-new-mi[data-kind="task"]')
        await page.waitFor("document.querySelector('[data-testid=new-task]')")
        await page.type('[data-testid="new-task-field"]', "Add rate limits to the public API", {
          replace: true,
        })
        // In QualityLayer the card asks for the project folder and the branch.
        await chooseWhere(page, '[data-testid="new-task"]', "app")
        await page.waitFor(
          "document.querySelector('[data-testid=new-task] [data-testid=launch-branch]')",
        )
        expect(
          await page.evaluate<boolean>(
            "!!document.querySelector('[data-testid=new-task] [role=combobox][aria-label=\"Project / folder\"]') && !document.querySelector('[data-testid=new-task] .q-launch-options')",
          ),
        ).toBe(true)
        // In the terminal it is the prompt and Copy prompt, with the project that names its folder.
        await chooseWhere(page, '[data-testid="new-task"]', "terminal")
        await page.waitFor("document.querySelector('[data-testid=new-task-copy]')")
        // The dialog keeps one width; at the narrow width, the shared dialog's 16 px gutter.
        const settled = width === 1440 ? 720 : 358
        await page.waitFor(
          `Math.round(document.querySelector('[data-testid=new-task]').getBoundingClientRect().width)===${settled}&&document.querySelector('[data-testid=new-task]').getAnimations().length===0`,
        )
        expect(
          await page.evaluate<number>(
            "document.querySelector('[data-testid=new-task]').getBoundingClientRect().width",
          ),
        ).toBe(settled)
        expect(
          await page.evaluate<boolean>(
            "[...document.querySelectorAll('[data-testid=new-task] [role=combobox]')].every(e=>e.getAttribute('aria-label')==='Project / folder') && !document.querySelector('[data-testid=new-task] [data-testid=launch-branch]')",
          ),
        ).toBe(true)
        expect(
          await page.evaluate<boolean>(
            "(()=>{const card=document.querySelector('[data-testid=new-task]').getBoundingClientRect(),b=document.querySelector('[data-testid=new-task-copy]').getBoundingClientRect();return document.documentElement.scrollWidth<=innerWidth&&b.width>0&&b.top>=card.top&&b.bottom<=card.bottom&&b.left>=card.left&&b.right<=card.right})()",
          ),
        ).toBe(true)
        if (shots)
          await Bun.write(join(shots, `t60-new-${width}-${theme}.png`), await page.screenshot())
        await page.click('[data-testid="new-task-copy"]')
        await page.waitFor(
          "document.querySelector('[data-testid=new-task-copy]')?.textContent.trim()==='Copied'",
        )
        expect(await page.evaluate<string>("navigator.clipboard.readText()")).toContain(
          "Add rate limits to the public API",
        )
        // The dialog's corner button is named by its screen-reader text "Close", not an aria-label.
        expect(
          await page.evaluate<string>(
            'document.querySelector(\'[data-testid="new-task"] [data-slot="dialog-close"]\').textContent.trim()',
          ),
        ).toBe("Close")
        await page.click('[data-testid="new-task"] [data-slot="dialog-close"]')
      }
    }
    await page.viewport(1440, 900)
    await page.evaluate(
      `location.hash='#/task/${encodeURIComponent(task.id)}/02-implement.md';true`,
    )
    // Reopen the launch controls through the approved Plan's Start the build action.
    await declineImplementChoice(page)
    await page.waitFor(
      "document.querySelector('[data-testid=sidebar-button]') && document.body.textContent.includes('Implementation hasn')",
    )
    if (
      await page.evaluate<boolean>(
        "Boolean(document.querySelector('[data-testid=sidebar-button][aria-label$=\"Show the agent and files\"]'))",
      )
    )
      await page.click('[data-testid="sidebar-button"]')
    await page.waitFor(
      "Boolean(document.querySelector('[data-testid=sidebar-button][aria-label=\"Hide the agent and files\"]'))",
    )
    if (
      await page.evaluate<boolean>(
        "[...document.querySelectorAll('[data-testid=right-sidebar] [role=tab]')].some(el=>/^(Agent|Conversation)$/.test(el.textContent?.trim()??''))",
      )
    ) {
      await page.evaluate(
        "[...document.querySelectorAll('[data-testid=right-sidebar] [role=tab]')].find(el=>/^(Agent|Conversation)$/.test(el.textContent?.trim()??''))?.setAttribute('data-test-conv','true');true",
      )
      await page.click('[data-test-conv="true"]')
    }
    await page.waitFor(
      "[...document.querySelectorAll('[data-testid=task-agent-build-ready] button')].some(button=>button.textContent.trim()==='Start the build')",
    )
    await page.evaluate(
      "[...document.querySelectorAll('[data-testid=task-agent-build-ready] button')].find(button=>button.textContent.trim()==='Start the build').setAttribute('data-home-start-build','true')",
    )
    await page.click('[data-home-start-build="true"]')
    await page.waitFor("document.querySelector('[data-testid=implement-start]')")
    // In QualityLayer the build asks for the agent, model, effort and branch.
    await chooseWhere(page, '[data-testid="implement-start"]', "app")
    await page.waitFor(
      "document.querySelector('[data-testid=implement-start] [data-testid=agent-launch-fields]')",
    )
    await page.evaluate(openOptionsScript("[data-testid=implement-start]"))
    expect(
      await page.evaluate<boolean>(`(() => {
      const card=document.querySelector('[data-testid=implement-start]');
      return ['Build: agent','Build: build model','Build: effort'].every(name=>card.querySelector('[role=combobox][aria-label="'+name+'"]')) &&
        !card.querySelector('[aria-label="Build permissions"],[aria-label="Terminal session"]');
    })()`),
    ).toBe(true)
    await page.waitFor(
      "document.querySelector('[data-testid=implement-start] [role=radiogroup][aria-label=\"Build: branch\"]')",
    )
    expect(
      await page.evaluate<boolean>(
        "[...document.querySelectorAll('[data-testid=implement-start] [role=radiogroup][aria-label=\"Build: branch\"] [role=radio]')].find(node=>node.textContent==='Current branch')?.getAttribute('aria-checked')==='true'",
      ),
    ).toBe(true)
    // In the terminal the build is one prompt, with no fields to fill.
    await chooseWhere(page, '[data-testid="implement-start"]', "terminal")
    await page.waitFor("document.querySelector('[data-testid=start-command]')")
    expect(
      await page.evaluate<boolean>(`(() => {
      const card=document.querySelector('[data-testid=implement-start]');
      return !card.querySelector('[role=combobox],[data-testid=launch-branch]') &&
        !/--yolo|--dangerously-skip-permissions|--full-auto/.test(card.querySelector('[data-testid=start-command]').textContent);
    })()`),
    ).toBe(true)
    for (const width of [1440, 390]) {
      await page.viewport(width, 900)
      for (const theme of ["light", "dark"]) {
        await page.evaluate(
          `document.documentElement.dataset.theme='${theme}';document.documentElement.classList.toggle('dark',${theme === "dark"})`,
        )
        expect(
          await page.evaluate<boolean>("document.documentElement.scrollWidth<=innerWidth"),
        ).toBe(true)
        expect(
          await page.evaluate<boolean>(
            "document.querySelector('[data-testid=implement-start]')?.getBoundingClientRect().width>0",
          ),
        ).toBe(true)
        if (shots)
          await Bun.write(join(shots, `t60-start-${width}-${theme}.png`), await page.screenshot())
      }
    }
    await page.viewport(1440, 900)
    await page.evaluate(
      "window.__realCopy=navigator.clipboard.writeText.bind(navigator.clipboard);window.__realCopyItems=navigator.clipboard.write.bind(navigator.clipboard);const denied=async()=>{throw new Error('fixture clipboard denied')};navigator.clipboard.writeText=denied;navigator.clipboard.write=denied;true",
    )
    await page.evaluate(
      "document.querySelectorAll('[data-testid=implement-start] details.q-outside-copy').forEach(d => { d.open = true })",
    )
    await page.click(
      '[data-testid="implement-start"] .q-launch-prompt [aria-label="Copy this prompt"]',
    )
    await page.waitFor(
      "[...document.querySelectorAll('[data-sonner-toast]')].some(e=>e.textContent.includes('Copy failed'))",
    )
    expect(
      await page.evaluate<boolean>(
        "document.querySelector('[data-testid=implement-start] .q-launch-prompt [aria-label=\"Copy this prompt\"]')?.textContent.trim()==='Copy'",
      ),
    ).toBe(true)
    expect(page.requests.filter((url) => url.endsWith("/start"))).toHaveLength(0)
    await page.evaluate(
      "navigator.clipboard.writeText=window.__realCopy;navigator.clipboard.write=window.__realCopyItems;delete window.__realCopy;delete window.__realCopyItems;true",
    )
    await page.evaluate(
      "document.querySelectorAll('[data-testid=implement-start] details.q-outside-copy').forEach(d => { d.open = true })",
    )
    await page.click(
      '[data-testid="implement-start"] .q-launch-prompt [aria-label="Copy this prompt"]',
    )
    await page.waitFor("!document.querySelector('.q-build-launch-dialog')")
    expect(await page.evaluate<string>("navigator.clipboard.readText()")).toContain(
      `Using QualityLayer in the terminal, implement the approved task ${trace.taskSlug}`,
    )
    expect(page.requests.filter((url) => url.endsWith("/start"))).toHaveLength(1)
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
})

test.concurrent("Home clears a saved Shipped filter and the selected Implement task stays visible", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  const trace = await runAgent(repo, "add a --version flag", { build: true, stopAt: "implement" })
  const server = await startCockpit(repo)
  const browser = await launchChrome(present(findChrome(), "a Chrome install"), {
    window: { width: 1360, height: 1000 },
  })
  try {
    const task = present(
      (
        (await server.json("/api/tasks")).tasks as { id: string; stage: string; slug: string }[]
      ).find((t) => t.slug === trace.taskSlug),
      "the task",
    )
    expect(task.stage).toBe("implement")
    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(task.id)}`,
    )
    await page.waitFor("document.querySelector('[data-testid=task-view]')")
    await showNavigation(page)
    await page.click(".ir-home-nav")
    await skipAppTour(page)
    await page.waitFor("document.querySelector('[data-testid=home]')")
    await page.click("[data-testid=task-item]")
    await page.waitFor("document.querySelector('[data-testid=task-view]')")
    await showNavigation(page)
    await page.click(".ir-home-nav")
    await page.waitFor(
      "document.querySelector('[data-testid=home]')&&localStorage.getItem('qualitylayer-route')==='#/'",
    )
    expect(
      await page.evaluate<boolean>(
        "!document.querySelector('[data-testid=home] [data-testid=interaction-home-facts]')",
      ),
    ).toBe(true)
    await page.evaluate("localStorage.setItem('qualitylayer-need','shipped');true")
    await page.reload()
    await page.waitFor(
      "document.querySelector('[data-testid=home]')||[...document.querySelectorAll('button')].some(b=>b.textContent==='Open QualityLayer')",
    )
    if (
      await page.evaluate<boolean>(
        "[...document.querySelectorAll('button')].some(b=>b.textContent==='Open QualityLayer')",
      )
    )
      await page.click('[data-testid="blocked"] .foot button')
    await page.waitFor(
      "document.querySelector('[data-testid=filter-note]')?.textContent.includes('Shipped')",
    )
    await page.evaluate(`location.hash='#/task/${encodeURIComponent(task.id)}';true`)
    await page.waitFor("document.querySelector('[data-testid=task-view]')")
    expect(
      await page.evaluate<boolean>(
        "!!document.querySelector('[data-testid=task-item][aria-current=page]')",
      ),
    ).toBe(true)
    if (process.env.QUALITYLAYER_SHELL_SHOTS)
      await Bun.write(
        join(process.env.QUALITYLAYER_SHELL_SHOTS, "slice-14-active-shipped-1360.png"),
        await page.screenshot(),
      )
    await showNavigation(page)
    await page.click(".ir-home-nav")
    await page.waitFor(
      "document.querySelector('[data-testid=home]') && !document.querySelector('[data-testid=filter-note]')",
    )
    await page.click("[data-testid=task-item]")
    await page.waitFor("document.querySelector('[data-testid=task-view]')")
    expect(await page.evaluate<string>("location.hash")).toContain(encodeURIComponent(task.id))
    for (const width of [1360, 760]) {
      await page.viewport(width, 1000)
      if (
        width === 760 &&
        !(await page.evaluate<boolean>(
          "!!document.querySelector('[role=dialog] [data-testid=sidebar]')",
        ))
      ) {
        await page.click('[aria-label^="Menu"]')
        await page.waitFor(
          "document.querySelector('[data-testid=sidebar]')?.getBoundingClientRect().width > 100",
        )
      }
      for (const theme of ["light", "dark"]) {
        await applyTheme(page, theme)
        expect(
          await page.evaluate<boolean>("document.documentElement.scrollWidth <= innerWidth"),
        ).toBe(true)
        if (process.env.QUALITYLAYER_SHELL_SHOTS)
          await Bun.write(
            join(
              process.env.QUALITYLAYER_SHELL_SHOTS,
              `slice-14-${width}${theme === "dark" ? "-dark" : ""}.png`,
            ),
            await page.screenshot(),
          )
      }
    }
    await page.viewport(1360, 1000)
    if (
      await page.evaluate<boolean>(
        "document.querySelector('[data-testid=shell]')?.getAttribute('data-nav')==='closed'",
      )
    ) {
      await page.click('[aria-label^="Show the task list"], [aria-label="Expand the task list"]')
      await page.waitFor(
        "document.querySelector('[data-testid=shell]')?.getAttribute('data-nav')==='open'",
      )
    }
    for (const sidebarWidth of [200, 223, 224, 232]) {
      await page.evaluate(`localStorage.setItem('qualitylayer-nav-width','${sidebarWidth}');true`)
      await page.reload()
      await page.waitFor(
        "document.querySelector('[data-testid=sidebar] [data-testid=feedback-button]') && document.querySelector('[data-testid=sidebar] [data-testid=logo]') && document.querySelector('[data-testid=task-item]')",
      )
      await showNavigation(page)
      await page.waitFor(
        `document.querySelector('[data-testid=sidebar]').getBoundingClientRect().width===${sidebarWidth}`,
      )
      const narrow = await page.evaluate<{
        width: number
        brand: string
        outside: string[]
      }>(`(() => {
        const side=document.querySelector('[data-testid=sidebar]'), box=side.getBoundingClientRect();
        return {width:box.width, brand:getComputedStyle(side.querySelector('.q-brand > span')).display,
          outside:[...side.querySelectorAll('button')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&(r.left<box.left||r.right>box.right+1)}).map(e=>e.textContent)}
      })()`)
      expect(narrow.width).toBe(sidebarWidth)
      expect(narrow.outside).toEqual([])
      expect(await page.evaluate<typeof reportControlFits>(reportControlScript)).toEqual(
        reportControlFits,
      )
      expect(narrow.brand).toBe(sidebarWidth <= 225 ? "none" : "block")
      if (process.env.QUALITYLAYER_SHELL_SHOTS)
        await Bun.write(
          join(process.env.QUALITYLAYER_SHELL_SHOTS, `t60-sidebar-${sidebarWidth}.png`),
          await page.screenshot(),
        )
    }
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
})

test.concurrent("at 200px the sidebar keeps its logo and Feedback icon inside the column", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  const trace = await runAgent(repo, "add a --version flag", { build: true, stopAt: "implement" })
  const server = await startCockpit(repo)
  const browser = await launchChrome(present(findChrome(), "a Chrome install"), {
    window: { width: 1360, height: 1000 },
  })
  try {
    const task = present(
      ((await server.json("/api/tasks")).tasks as { id: string; slug: string }[]).find(
        (t) => t.slug === trace.taskSlug,
      ),
      "the task",
    )
    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(task.id)}`,
    )
    await page.waitFor("document.querySelector('[data-testid=sidebar]')")
    await page.evaluate("localStorage.setItem('qualitylayer-nav-width','200');true")
    await page.reload()
    await page.waitFor(
      "document.querySelector('[data-testid=sidebar] [data-testid=feedback-button]') && document.querySelector('[data-testid=sidebar] [data-testid=logo]')",
    )
    await showNavigation(page)
    await page.waitFor(
      "document.querySelector('[data-testid=sidebar]').getBoundingClientRect().width===200",
    )
    const seen = await page.evaluate<{
      brand: string
      logoWidth: number
      overflow: boolean
    }>(`(() => {
      const side=document.querySelector('[data-testid=sidebar]'),box=side.getBoundingClientRect(),feedback=side.querySelector('[data-testid=feedback-button]').getBoundingClientRect();
      return {brand:getComputedStyle(side.querySelector('.q-brand > span')).display,logoWidth:side.querySelector('[data-testid=logo]').getBoundingClientRect().width,overflow:feedback.right>box.right}
    })()`)
    expect(seen.brand).toBe("none")
    expect(seen.logoWidth).toBe(20)
    expect(seen.overflow).toBe(false)
    expect(await page.evaluate<typeof reportControlFits>(reportControlScript)).toEqual(
      reportControlFits,
    )
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
})
