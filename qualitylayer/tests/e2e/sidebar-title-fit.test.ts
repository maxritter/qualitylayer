import { expect, test } from "bun:test"
import { join } from "node:path"
import { findChrome, launchChrome, type Page, showTaskList } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { layoutSettled } from "../helpers/settled.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

const shots = process.env.QUALITYLAYER_SIDEBAR_SHOTS
const selected = "[data-testid=sidebar] [data-testid=task-item][aria-current=page]"
async function shot(page: Page, name: string) {
  if (shots) await Bun.write(join(shots, `${name}.png`), await page.screenshot())
}

test("the selected task retains its title and separate status at every supported sidebar width", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  const requested = "Keep the selected task visible while long project checks are running"
  const started = await repo.run(["task", "start", `${requested}`], {
    env: { CODEX_THREAD_ID: "sidebar-title-fixture" },
  })
  expect(started.code).toBe(0)
  const server = await startCockpit(repo)
  const executable = findChrome()
  expect(executable).not.toBeNull()
  const browser = await launchChrome(executable as string, {
    window: { width: 1440, height: 900 },
  })
  try {
    const tasks = (await server.json("/api/tasks")).tasks as { id: string; title: string }[]
    const task = tasks[0]
    expect(task).toBeDefined()
    if (!task) throw new Error("the fixture task is missing")
    const title = task.title
    expect(title.length).toBeGreaterThan(40)
    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(task.id)}`,
    )
    await page.waitFor(
      "document.querySelector('[data-testid=task-view]').textContent.includes('Plan')",
    )
    await showTaskList(page)
    await page.waitFor(`document.querySelector(${JSON.stringify(selected)})`)
    await page.waitFor("document.querySelector('[aria-label=\"Resize the task list\"]')")
    const theme = async (value: string) => {
      if (
        (await page.evaluate<boolean>("document.documentElement.classList.contains('dark')")) !==
        (value === "dark")
      )
        await page.click('[data-testid="theme-toggle"]')
      await page.waitFor(
        `document.documentElement.classList.contains('dark')===${value === "dark"}`,
      )
    }
    const resize = async (width: number) => {
      await page.evaluate(`(() => {
        const handle = document.querySelector('[aria-label="Resize the task list"]');
        const rect = handle.getBoundingClientRect();
        handle.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:rect.x,pointerId:1}));
        return new Promise(resolve => requestAnimationFrame(() => {
          window.dispatchEvent(new PointerEvent('pointermove',{clientX:rect.x+${width}-Number(handle.getAttribute('aria-valuenow')),pointerId:1}));
          window.dispatchEvent(new PointerEvent('pointerup',{pointerId:1}));
          requestAnimationFrame(resolve);
        }));
      })()`)
      await page.waitFor(
        `document.querySelector('[aria-label="Resize the task list"]').getAttribute('aria-valuenow') === '${width}'`,
      )
    }
    const geometry = async () =>
      page.evaluate<{
        title: string
        tooltip: string
        status: string
        titleWidth: number
        titleTop: number
        titleBottom: number
        statusTop: number
        statusWidth: number
        rowInside: boolean
        sidebarOverflow: boolean
        sidebarScrollWidth: number
        sidebarClientWidth: number
        pageOverflow: boolean
        truncates: boolean
      }>(`(() => {
        const row = document.querySelector(${JSON.stringify(selected)});
        const title = row.querySelector('.title'), status = row.querySelector('.sub');
        const sidebar = row.closest('[data-testid=sidebar]');
        const r = row.getBoundingClientRect(), t = title.getBoundingClientRect(), s = status.getBoundingClientRect(), nav = sidebar.getBoundingClientRect();
        return { title:title.textContent,tooltip:row.getAttribute('aria-label'),status:status.textContent,
          titleWidth:t.width,titleTop:t.top,titleBottom:t.bottom,statusTop:s.top,statusWidth:s.width,
          rowInside:r.left>=nav.left && r.right<=nav.right,
          sidebarOverflow:sidebar.scrollWidth>sidebar.clientWidth,
          sidebarScrollWidth:sidebar.scrollWidth,sidebarClientWidth:sidebar.clientWidth,
          pageOverflow:document.documentElement.scrollWidth>innerWidth,
          truncates:title.scrollWidth>title.clientWidth && getComputedStyle(title).textOverflow==='ellipsis'};
      })()`)
    for (const appearance of ["light", "dark"])
      for (const width of [200, 232, 260]) {
        await resize(width)
        await theme(appearance)
        await layoutSettled(page, "[data-testid=sidebar]")
        await shot(page, `sidebar-${width}-${appearance}`)
        const fit = await geometry()
        expect(fit.title).toBe(title)
        expect(fit.tooltip).toContain(title)
        expect(fit.tooltip).toContain(fit.status)
        expect(fit.titleWidth).toBeGreaterThan(80)
        expect(fit.statusWidth).toBeGreaterThan(80)
        expect(fit.statusTop).toBeGreaterThanOrEqual(fit.titleBottom)
        expect(fit.rowInside).toBe(true)
        expect(fit.sidebarOverflow, JSON.stringify({ width, appearance, ...fit })).toBe(false)
        expect(fit.pageOverflow).toBe(false)
        expect(fit.truncates).toBe(true)
        expect(
          await page.evaluate<number>(
            "document.querySelector('[data-testid=task-view]').getBoundingClientRect().width",
          ),
        ).toBeGreaterThan(440)
      }
    for (const label of ["What needs you", "Shipped"]) {
      await resize(200)
      await page.click('button[aria-label="View options"]')
      await page.waitFor("document.querySelector('[data-testid=view-menu]')")
      const choice = await page.evaluate<string>(
        `(()=>{const group=document.querySelector('[data-testid=view-menu] [role=radiogroup][aria-label=Show]');const item=[...group.querySelectorAll('[role=radio]')].find(item=>item.querySelector('.vm-label')?.textContent.trim()===${JSON.stringify(label)});if(!item)throw new Error('Sidebar filter missing');return '[data-testid=view-menu] [role=radiogroup][aria-label=Show] > :nth-child('+([...item.parentElement.children].indexOf(item)+1)+')'})()`,
      )
      await page.click(choice)
      await page.waitFor(
        `document.querySelector(${JSON.stringify(choice)})?.getAttribute('aria-checked')==='true'`,
      )
      await page.press("Escape")
      await page.waitFor("!document.querySelector('[data-testid=view-menu]')")
      await page.waitFor(`document.querySelector(${JSON.stringify(selected)})`)
      expect(
        await page.evaluate<boolean>(
          `document.querySelector(${JSON.stringify(selected)}).closest('[data-testid=project-group]')!==null`,
        ),
      ).toBe(true)
      expect((await geometry()).titleWidth).toBeGreaterThan(80)
      await shot(page, `sidebar-filter-${label === "Shipped" ? "shipped" : "you"}`)
    }
    await page.click('button[aria-label="Hide the task list"]')
    await page.waitFor("document.querySelector('[data-testid=shell]').dataset.nav==='closed'")
    expect(await page.evaluate<boolean>("document.documentElement.scrollWidth<=innerWidth")).toBe(
      true,
    )
    await shot(page, "sidebar-collapsed")
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
})
