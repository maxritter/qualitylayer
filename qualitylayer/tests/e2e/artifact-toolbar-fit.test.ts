import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { artifactMenu } from "../helpers/artifactMenu.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { layoutSettled } from "../helpers/settled.ts"
import { seedPlanWithArtifact } from "../helpers/taskWalk.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const chrome = findChrome()
let repo: TmpRepo
let cockpit: Cockpit
let id = ""

beforeAll(async () => {
  if (!chrome) throw new Error("This artifact toolbar regression requires Chrome")
  await ensureBuilt()
  repo = await tmpRepo()
  const made = await repo.run(["task", "start", "fit the artifact toolbar"])
  const folder = await seedPlanWithArtifact(repo, String(made.json.task))
  await Bun.write(
    join(folder, "artifacts/incident-alerts.html"),
    '<!doctype html><html lang="en"><head><title>Incident alerts with a long but meaningful artifact name</title><meta name="description" content="Review incidents"></head><body><main data-screen-label="Incident alerts" id="alerts"><h1>Incident alerts</h1></main></body></html>',
  )
  cockpit = await startCockpit(repo)
  id = ((await cockpit.json("/api/tasks")).tasks as { id: string }[])[0]?.id ?? ""
  expect(id).not.toBe("")
}, 120_000)

afterAll(async () => {
  await cockpit?.kill()
  repo?.cleanup()
})

for (const width of [1280, 1440, 1700, 1920])
  for (const theme of ["light", "dark"])
    test(`artifact toolbar stays inside the reader with its sidebar open at ${width}px ${theme}`, async () => {
      const browser = await launchChrome(chrome as string, {
        window: { width: 1920, height: 900 },
      })
      try {
        const page = await browser.open(
          `${cockpit.base}/?token=${cockpit.token}&in=app#/task/${encodeURIComponent(id)}/${encodeURIComponent("artifacts/incident-alerts.html")}`,
        )
        await page.waitFor(
          "document.querySelector('[data-testid=artifact-edit]') && document.querySelector('.rs-side')",
        )
        if (
          await page.evaluate<boolean>(
            "document.querySelector('[data-testid=shell]')?.dataset.nav==='closed'",
          )
        ) {
          await page.click(
            '[aria-label^="Show the task list"], [aria-label="Expand the task list"]',
          )
          await page.waitFor("document.querySelector('[data-testid=shell]')?.dataset.nav==='open'")
        }
        const wanted = theme === "dark" ? "Dark theme" : "Light theme"
        if (
          await page.evaluate<boolean>(
            `Boolean(document.querySelector('[aria-label="${wanted}"]'))`,
          )
        )
          await page.click(`[aria-label="${wanted}"]`)
        if (
          await page.evaluate<boolean>(
            "document.querySelector('[data-testid=task-view]')?.dataset.rail==='open'",
          )
        )
          await page.click('[data-testid="sidebar-button"]')
        // The theme switch and the closing panel re-lay the bar out; a menu opened while it still
        // moves closes again and its item click lands on nothing (seen under a loaded runner).
        await page.waitFor(
          "document.querySelector('[data-testid=task-view]')?.dataset.rail!=='open'",
        )
        await layoutSettled(page)
        await artifactMenu(page, "Compare artboards")
        await page.waitFor("document.querySelector('[data-testid=artifact-workspace]')")
        await page.click('[aria-label="Back to artifact"]')
        await page.waitFor("document.querySelector('[data-testid=artifact-workspace]')===null")
        await page.viewport(width, 900)
        await page.waitFor(
          "document.querySelector('[data-testid=task-view]')?.dataset.rail==='closed'",
        )
        const railBefore = await page.evaluate<string | null>(
          "document.querySelector('[data-testid=task-view]')?.dataset.rail ?? null",
        )
        await page.click('[data-testid="sidebar-button"][aria-label$="Show the agent and files"]')
        await page.waitFor(
          "document.querySelector('[data-testid=task-view]')?.dataset.rail==='open'",
        )
        const railAfter = await page.evaluate<string | null>(
          "document.querySelector('[data-testid=task-view]')?.dataset.rail ?? null",
        )
        expect([railBefore, railAfter]).toEqual(["closed", "open"])
        console.log(
          JSON.stringify({ case: "artifact-toolbar-sidebar", width, theme, railBefore, railAfter }),
        )
        // The sidebar column opens with a 200 ms grid-column transition: measure only after it
        // has settled, since a slow runner reads the first frames (a 25 px sliver) otherwise.
        await layoutSettled(page)
        const geometry = await page.evaluate<{
          sidebarWidth: number
          barRight: number
          headRight: number
          rows: number
          outside: string[]
          covered: string[]
          overflow: number
        }>(`(() => {
            const bar = document.querySelector('.tb-bars');
            const bounds = bar.getBoundingClientRect();
            const side = document.querySelector('.rs-side').getBoundingClientRect();
            const buttons = [...bar.querySelectorAll('button')].filter(button => !button.closest('[inert]') && button.getBoundingClientRect().width > 0);
            const name = button => button.getAttribute('aria-label') || button.textContent.trim();
            return {
              sidebarWidth: side.width, barRight: bounds.right,
              headRight: document.querySelector('[data-testid=task-head]').getBoundingClientRect().right,
              rows: bounds.bottom <= side.top + 1 ? 1 : 2,
              outside: buttons.filter(button => { const rect=button.getBoundingClientRect(); return rect.left < bounds.left-1 || rect.right > bounds.right+1 || rect.top < bounds.top-1 || rect.bottom > bounds.bottom+1; }).map(name),
              covered: buttons.filter(button => {const rect=button.getBoundingClientRect();const target=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);return !button.contains(target);}).map(name),
              overflow: document.documentElement.scrollWidth-innerWidth
            };
          })()`)
        expect(geometry.sidebarWidth).toBeGreaterThan(200)
        // The tools stand in the task's header, which spans the artifact and the sidebar under it.
        expect(geometry.barRight).toBeLessThanOrEqual(geometry.headRight + 1)
        expect(geometry.rows).toBe(1)
        expect(geometry.outside).toEqual([])
        expect(geometry.covered).toEqual([])
        expect(geometry.overflow).toBeLessThanOrEqual(1)
        await artifactMenu(page, "Source and history")
        await page.waitFor("document.querySelector('[data-testid=artifact-manager]')")
        await artifactMenu(page, "Source and history")
        await artifactMenu(page, "Compare artboards")
        await page.waitFor("document.querySelector('[data-testid=artifact-workspace]')")
        await page.click('[aria-label="Back to artifact"]')
        await page.waitFor("document.querySelector('[data-testid=artifact-workspace]')===null")
        if (process.env.QUALITYLAYER_DOCS_SHOTS)
          await Bun.write(
            `${process.env.QUALITYLAYER_DOCS_SHOTS}/toolbar-sidebar-${width}-${theme}.png`,
            await page.screenshot(),
          )
        expect(page.errorEvents).toEqual([])
      } finally {
        await browser.close()
      }
    })
