// The Plan page's document header row, in a real browser: Sections and Copy are there at 1280 px,
// where the side list of sections is hidden, and Copy does not sit on the document's title below the
// bar; at 500 px no comment "+" lies over a heading. The "Checked by agents" box that stood above the
// title before 13.0 is gone from every step page. Without Chrome the measuring is skipped,
// unless QUALITYLAYER_REQUIRE_RENDER=1 (as CI sets it).

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { findChrome, launchChrome, type Page } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { present } from "../helpers/present"
import { leaveAtPlan } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo } from "../helpers/tmpRepo.ts"
import { ladder } from "../helpers/walkedRepo.ts"
import { openReader } from "../release/person-actions.ts"

let repo: TmpRepo
let cockpit: Cockpit | null = null

// The two tasks the pages open, each walked once and restored as a copy: one whose Plan gate is
// open, one whose Plan is approved.
const walk = ladder({ rungs: ["plan", "planned"], options: { answers: "app" } })

beforeAll(async () => {
  await ensureBuilt()
})

afterEach(async () => {
  await cockpit?.kill()
  cockpit = null
  repo?.cleanup()
})

type Box = { top: number; left: number; right: number; bottom: number }

/** Opens the Plan of a task left at the Plan gate (`gate`) or approved (`implement`), at `width` px. */
async function planPage<T>(
  executable: string,
  width: number,
  stopAt: "gate" | "implement",
  measure: (page: Page) => Promise<T>,
  reading = true,
): Promise<T> {
  const walked =
    stopAt === "gate"
      ? await walk.derive("gate-open", "plan", { gate: leaveAtPlan })
      : await walk.at("planned")
  repo = walked.repo
  const trace = walked.trace
  cockpit = await startCockpit(repo)
  const id =
    ((await cockpit.json("/api/tasks")).tasks as { id: string; slug: string }[]).find(
      (t) => t.slug === trace.taskSlug,
    )?.id ?? ""
  const browser = await launchChrome(executable, { window: { width, height: 900 } })
  try {
    const page = await browser.open(
      `${cockpit.base}/?token=${cockpit.token}${reading ? `#/task/${encodeURIComponent(id)}/01-plan.md/summary` : `#/step/${encodeURIComponent(id)}/plan`}`,
    )
    await page.waitFor("document.querySelector('[data-testid=interaction-workspace]')")
    if (await page.evaluate<boolean>("!!document.querySelector('[role=dialog][data-open]')")) {
      await page.press("Escape")
      await page.waitFor("!document.querySelector('[role=dialog][data-open]')")
    }
    if (reading) {
      // A link to one of the Plan's headings opens the whole document in the Reader.
      await openReader(page, "01-plan.md")
      await page.waitFor("document.querySelector('[data-testid=\"doc-reader\"]')")
    } else
      await page.waitFor(
        `(() => {const actions=document.querySelector('[data-testid="plan-review-actions"]');const plan=document.querySelector('[data-testid="step-page"][data-step="plan"]');return actions?.getBoundingClientRect().width>0 && plan?.getBoundingClientRect().width>0})()`,
      )
    const result = await measure(page)
    if (process.env.QUALITYLAYER_SHOT) {
      await page.evaluate(
        `document.querySelector('[data-testid="doc-reader"]')?.scrollIntoView({ block: "start" })`,
      )
      await Bun.write(
        `${process.env.QUALITYLAYER_SHOT}-${width}-${stopAt}.png`,
        await page.screenshot(),
      )
    }
    return result
  } finally {
    await browser.close()
  }
}

const intersects = (a: Box, b: Box) =>
  a.left < b.right - 0.5 &&
  b.left < a.right - 0.5 &&
  a.top < b.bottom - 0.5 &&
  b.top < a.bottom - 0.5

describe("the Plan page's header row", () => {
  const executable = findChrome()
  const skip = executable === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1"
  for (const width of [1360, 760])
    test.skipIf(skip)(`at ${width} px the task actions and both toggles stay visible`, async () => {
      const seen = await planPage(
        executable as string,
        width,
        "gate",
        async (page) => {
          const result = await page.evaluate<{
            actions: string[]
            menu: boolean
            left: boolean
            right: boolean
            overflow: number
            reading: string | null
          }>(`(() => {
          const visible = (el) => { const r = el?.getBoundingClientRect(); return !!r && r.width > 0 && r.height > 0 && getComputedStyle(el).opacity !== '0' }
          const actions = [...document.querySelectorAll('[data-testid="task-header-actions"] button')].filter(visible).map(el => el.getAttribute('aria-label') || el.textContent.trim())
          const left = document.querySelector('[aria-label^="Show the task list"], [aria-label="Expand the task list"], [aria-label="Hide the task list"], [aria-label^="Menu"]')
          return { actions, menu: visible(document.querySelector('[data-testid="task-header-actions"] [aria-label="More"]')), left: visible(left), right: visible(document.querySelector('[data-testid="sidebar-button"]')), overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, reading: visible(document.querySelector('.q-pick-pill')) ? document.querySelector('.q-pick-pill').getAttribute('aria-label') : null }
        })()`)
          // Actions fold according to their measured space, including the actual title width.
          const reachable = [...result.actions]
          if (result.menu) {
            await page.click('[data-testid="task-header-actions"] [aria-label="More"]')
            await page.waitFor("document.querySelector('[role=menu] [role=menuitem]')")
            const entries = await page.evaluate<string[]>(
              "[...document.querySelectorAll('[role=menu] [role=menuitem]')].map(el=>el.textContent.trim())",
            )
            reachable.push(...entries)
            expect(entries).not.toContain("View changes")
            expect(entries).not.toContain("Change task role")
            await page.press("Escape")
          }
          expect(reachable).toEqual(
            expect.arrayContaining(["Cost", "Show task folder", "Archive", "Delete…"]),
          )
          expect(reachable.some((name) => name === "Cost" || name === "What it cost")).toBe(true)
          expect(
            await page.evaluate<boolean>(`(() => {
              const host=document.querySelector('[data-testid="task-header-actions"]').getBoundingClientRect();
              return [...document.querySelectorAll('[data-testid="task-header-actions"] button')].every(el=>{
                const box=el.getBoundingClientRect();return !box.width || (box.left>=host.left-1 && box.right<=innerWidth+1 && box.top>=host.top-1 && box.bottom<=host.bottom+1);
              });
            })()`),
          ).toBe(true)
          if (process.env.QUALITYLAYER_SLICE_13_SHOTS)
            await Bun.write(
              `${process.env.QUALITYLAYER_SLICE_13_SHOTS}/slice-13-${width}.png`,
              await page.screenshot(),
            )
          return result
        },
        false,
      )
      expect({
        left: seen.left,
        right: seen.right,
        overflow: seen.overflow,
      }).toEqual({ left: true, right: true, overflow: 0 })
      expect(seen.reading).toBeNull()
    })

  for (const stopAt of ["gate", "implement"] as const) {
    test.skipIf(skip)(
      `at 1280 px, ${stopAt === "gate" ? "with the gate open" : "after approval"}: Sections and Copy are there and Copy clears the document's title`,
      async () => {
        const seen = await planPage(executable as string, 1280, stopAt, async (page) => {
          await page.waitFor("document.querySelector('[data-testid=\"doc-reader\"] h1')")
          await page.waitFor(
            "['button[aria-label=\"Copy document\"]','[data-testid=outline-button]'].every(selector=>{const box=document.querySelector(selector)?.getBoundingClientRect();return box && box.width>0 && box.height>0})",
          )
          return page.evaluate<{
            sections: boolean
            column: string
            copy: Box | null
            title: Box | null
          }>(`(() => {
            const box = (el) => {
              if (!el) return null
              const r = el.getBoundingClientRect()
              return { top: r.top, left: r.left, right: r.right, bottom: r.bottom }
            }
            return {
              sections: document.querySelector('[data-testid="outline-button"]') !== null,
              column: getComputedStyle(document.querySelector('.doc-outline') ?? document.body).display,
              copy: box(document.querySelector('button[aria-label="Copy document"]')),
              title: box(document.querySelector('[data-testid="doc-reader"] h1')),
            }
          })()`)
        })
        // The side list is hidden at this width, so the button is the only way to jump.
        expect(seen.column === "none" || seen.column === "block").toBe(true)
        expect(seen.sections).toBe(true)
        expect(seen.copy).not.toBeNull()
        expect(seen.title).not.toBeNull()
        expect(intersects(seen.copy as Box, seen.title as Box)).toBe(false)
      },
    )
  }

  test.skipIf(skip)(
    "at 500 px a selected passage opens a bounded Ask field without shifting headings",
    async () => {
      await planPage(executable as string, 500, "gate", async (page) => {
        await page.evaluate(
          "document.fonts.ready.then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))",
        )
        await page.evaluate(`(() => {
          const readers=[...document.querySelectorAll('[data-testid="document-workspace"] [data-testid="doc-reader"]')].filter(el=>el.getBoundingClientRect().width>0 && el.getBoundingClientRect().height>0 && !el.closest('[inert],[hidden]'));
          if(readers.length!==1)throw new Error('Expected one visible document Reader');
          readers[0].setAttribute('data-header-document','true');
        })()`)
        const passage = '[data-header-document="true"] [data-testid="block"][data-comment-source] p'
        const headings = `(() => {
          const reader=document.querySelector('[data-header-document="true"]');
          let scroll=reader.parentElement;
          while(scroll && !(/auto|scroll/.test(getComputedStyle(scroll).overflowY) && scroll.scrollHeight>scroll.clientHeight))scroll=scroll.parentElement;
          const base=scroll?.getBoundingClientRect().top ?? 0;
          const offset=scroll?.scrollTop ?? window.scrollY;
          return [...reader.querySelectorAll('[data-testid="block"][data-comment-source] h1, [data-testid="block"][data-comment-source] h2, [data-testid="block"][data-comment-source] h3')].filter(el=>!el.closest('[data-testid="quick-ask"]')).map(el=>({
            id:el.closest('[data-testid="block"]').getAttribute('data-block-key')+':'+el.tagName+':'+el.textContent.trim(),
            top:el.getBoundingClientRect().top-base+offset
          }));
        })()`
        const before = await page.evaluate<{
          quote: string
          headings: { id: string; top: number }[]
        }>(`(() => ({
          quote: document.querySelector('${passage}')?.textContent.trim() ?? '',
          headings: ${headings}
        }))()`)
        expect(before.quote.length).toBeGreaterThan(3)
        expect(before.headings.length).toBeGreaterThan(0)
        await page.selectText(passage)
        await page.waitFor("document.querySelector('[data-testid=quick-ask] textarea')")
        const seen = await page.evaluate<{
          count: number
          bounded: boolean
          quote: string
          headings: { id: string; top: number }[]
        }>(`(() => {
          const pop = document.querySelector('[data-testid="quick-ask"]');
          const box = pop.getBoundingClientRect();
          return {
            count: document.querySelectorAll('[data-testid="quick-ask"]').length,
            bounded: box.width>0 && box.height>0 && box.left>=0 && box.right<=innerWidth+1 && box.top>=0 && box.bottom<=innerHeight+1,
            quote: pop.querySelector('.qa-head q')?.textContent.trim() ?? '',
            headings: ${headings}
          }
        })()`)
        expect(seen.count).toBe(1)
        expect(seen.bounded).toBe(true)
        expect(seen.quote).toContain(before.quote.slice(0, 40))
        expect(seen.headings.map((h) => h.id)).toEqual(before.headings.map((h) => h.id))
        for (let i = 0; i < before.headings.length; i++)
          expect(
            Math.abs(
              present(seen.headings[i], "seen.headings[i]").top -
                present(before.headings[i], "before.headings[i]").top,
            ),
          ).toBeLessThanOrEqual(1)
        await page.press("Escape")
        await page.waitFor("!document.querySelector('[data-testid=quick-ask]')")
      })
    },
  )
})
