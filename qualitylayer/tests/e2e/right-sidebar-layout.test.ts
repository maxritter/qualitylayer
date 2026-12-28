// The right sidebar and the header in a real browser: a task at its Plan gate opens in a headless
// Chrome at 1280 px (a column beside the page) and at 760 px (a sheet from the right), in light and
// dark. The sidebar opens from the header's button, shows its Artifacts tab, closes with its own button and opens again; the
// page never scrolls sideways and the header's title block and its buttons never overlap. Without
// Chrome the measuring is skipped, unless QUALITYLAYER_REQUIRE_RENDER=1 (as CI sets it).
// QUALITYLAYER_SHOT=<prefix> saves a screenshot of every state.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { openReader } from "../helpers/app-by-selector.ts"
import { findChrome, launchChrome, type Page, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const executable = findChrome({ full: true })
const skip = executable === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1"

let repo: TmpRepo | null = null
let cockpit: Cockpit | null = null
let id = ""

beforeAll(async () => {
  if (skip) return
  await ensureBuilt()
  repo = await tmpRepo()
  const trace = await runAgent(repo, "add a --version flag", { gate: leaveAtPlan })
  cockpit = await startCockpit(repo)
  id =
    ((await cockpit.json("/api/tasks")).tasks as { id: string; slug: string }[]).find(
      (t) => t.slug === trace.taskSlug,
    )?.id ?? ""
}, 120_000)

afterAll(async () => {
  await cockpit?.kill()
  repo?.cleanup()
})

type Seen = {
  viewport: number
  sideways: number
  client: number
  pageRight: number
  rail: string
  outside: string[]
  overlap: boolean
  sidebar: { left: number; right: number; width: number } | null
  button: boolean
}

/** What the page shows now: its width, what pokes out on the right, the header's overlap, the sidebar's box. */
const measure = (page: Page) =>
  page.evaluate<Seen>(`(() => {
    const view = document.querySelector('[data-testid="task-view"]')
    const rail = view?.dataset.rail ?? ''
    const side = document.querySelector('[data-testid="right-sidebar"]')
    const outside = []
    // Inside a box that clips or scrolls within the window, nothing reaches past the window's edge.
    const clipped = (el) => {
      for (let up = el.parentElement; up !== null && up !== document.body; up = up.parentElement) {
        if (getComputedStyle(up).overflowX === 'visible') continue
        if (up.getBoundingClientRect().right <= window.innerWidth + 1) return true
      }
      return false
    }
    for (const el of document.querySelectorAll('body *')) {
      // A closed sidebar sits clipped in its 0 px column; a tooltip lives in its own layer.
      if (rail === 'closed' && side?.contains(el)) continue
      if (el.closest('[data-slot="tooltip-content"]')) continue
      const box = el.getBoundingClientRect()
      if (box.width > 0 && box.right > window.innerWidth + 1 && !clipped(el))
        outside.push(el.tagName + '.' + String(el.className).slice(0, 50) + ' ' + Math.round(box.right))
    }
    const head = document.querySelector('[data-testid=task-head]')
    const left = head?.querySelector('h1')?.getBoundingClientRect()
    const tools = head?.querySelector('[data-testid=task-more]')?.getBoundingClientRect()
    const overlap = left && tools
      ? left.left < tools.right - 0.5 && tools.left < left.right - 0.5 && left.top < tools.bottom - 0.5 && tools.top < left.bottom - 0.5
      : true
    const s = rail === 'open' && side ? side.getBoundingClientRect() : null
    return {
      viewport: window.innerWidth,
      // How far the page scrolls sideways; a classic scrollbar (Linux) narrows the page, not this.
      sideways: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
      // The page's own width: the window less a classic scrollbar.
      client: document.documentElement.clientWidth,
      pageRight: document.documentElement.getBoundingClientRect().right,
      rail,
      outside: outside.slice(0, 12),
      overlap,
      sidebar: s ? { left: s.left, right: s.right, width: s.width } : null,
      button: document.querySelector('[data-testid="sidebar-button"]') !== null,
    }
  })()`)

const settle = () => Bun.sleep(350)

async function shot(page: Page, name: string) {
  if (process.env.QUALITYLAYER_SHOT)
    await Bun.write(`${process.env.QUALITYLAYER_SHOT}-${name}.png`, await page.screenshot())
}

describe("the right sidebar and the header in a real browser", () => {
  test.concurrent.skipIf(skip)(
    "at 1920 px both panes retain a 700 px drag and 520 px of reading room",
    async () => {
      const browser = await chromium.launch({
        executablePath: executable as string,
        headless: true,
      })
      try {
        const page = await browser.newPage({ viewport: { width: 1920, height: 900 } })
        const errors: string[] = []
        page.on("console", (message) => {
          if (message.type() === "error") errors.push(message.text())
        })
        page.on("pageerror", (error) => errors.push(error.message))
        await page.goto(
          await pairedUrl(
            `${(cockpit as Cockpit).base}/?token=${(cockpit as Cockpit).token}#/task/${encodeURIComponent(id)}/01-plan.md`,
          ),
        )
        await page.waitForFunction(() => {
          const list = document.querySelector("[data-testid=sidebar]")
          const expanded =
            document.querySelector<HTMLElement>("[data-testid=shell]")?.dataset.nav === "open" &&
            (list?.getBoundingClientRect().width ?? 0) > 0
          return (
            expanded ||
            [
              ...document.querySelectorAll(
                '[aria-label^="Show the task list"], [aria-label="Expand the task list"]',
              ),
            ].some((button) => button.getBoundingClientRect().width > 0)
          )
        })
        if (
          await page.evaluate(
            () =>
              document.querySelector<HTMLElement>("[data-testid=shell]")?.dataset.nav !== "open",
          )
        )
          await page.click(
            '[aria-label^="Show the task list"], [aria-label="Expand the task list"]',
          )
        if (
          await page.evaluate(() => !document.querySelector('[aria-label="Resize sidebar width"]'))
        )
          await page.click('[data-testid="sidebar-button"]')
        await page.waitForFunction(
          () =>
            document.querySelector('[aria-label="Resize the task list"]') &&
            document.querySelector('[aria-label="Resize sidebar width"]'),
        )
        for (const [label, direction] of [
          ["Resize the task list", 1],
          ["Resize sidebar width", -1],
        ] as const) {
          await page.waitForFunction((label) => {
            const handle = document.querySelector<HTMLElement>(`[aria-label="${label}"]`)
            if (!handle) return false
            for (let node: Element | null = handle; node; node = node.parentElement)
              if (
                node
                  .getAnimations()
                  .some(
                    (animation) =>
                      animation.playState === "running" &&
                      animation.effect?.getComputedTiming().iterations !== Infinity,
                  )
              )
                return false
            const box = handle.getBoundingClientRect()
            const hit = document.elementFromPoint(
              box.left + box.width / 2,
              box.top + box.height / 2,
            )
            return (
              box.width > 0 && box.height > 0 && (hit === handle || (!!hit && handle.contains(hit)))
            )
          }, label)
          const drag = await page.evaluate<{ start: number; end: number; y: number }>(`(() => {
            const handle=document.querySelector('[aria-label="${label}"]')
            const box=handle.getBoundingClientRect()
            const start=box.left+box.width/2
            return {start,end:start+${direction}*(700-Number(handle.getAttribute('aria-valuenow'))),y:box.top+box.height/2}
          })()`)
          await page.mouse.move(drag.start, drag.y)
          await page.mouse.down()
          await page.waitForFunction(() => document.body.style.cursor === "col-resize")
          // As a person drags: the move renders while the handle is held, then the button comes up.
          // A move and release in one task let the release render first and animate the width.
          await page.mouse.move(drag.end, drag.y, { steps: 8 })
          await page.waitForFunction(
            (label) =>
              document.querySelector(`[aria-label="${label}"]`)?.getAttribute("aria-valuenow") ===
              "700",
            label,
          )
          await page.mouse.up()
          await page.waitForFunction(() => document.body.style.cursor !== "col-resize")
        }
        await page.evaluate("document.fonts.ready.then(() => true)")
        await page.waitForFunction(
          async () => {
            const nav = document.querySelector('[data-testid="sidebar"]')
            const side = document.querySelector('[data-testid="right-sidebar"]')
            const main = document.querySelector('[data-testid="task-view"] main')
            const sample = () => {
              if (
                !nav?.isConnected ||
                !side?.isConnected ||
                !main?.isConnected ||
                document.querySelector('[data-testid="sidebar"]') !== nav ||
                document.querySelector('[data-testid="right-sidebar"]') !== side ||
                document.querySelector('[data-testid="task-view"] main') !== main
              )
                return null
              if (
                [nav, side, main].some(
                  (el) =>
                    !el.getBoundingClientRect().width ||
                    !el.getBoundingClientRect().height ||
                    getComputedStyle(el).visibility === "hidden" ||
                    el.closest("[inert],[hidden]"),
                )
              )
                return null
              // A column transition that Chrome has not started yet holds its old width for frames.
              const shell = document.querySelector('[data-testid="shell"]')
              const taskGrid = main.closest('[data-testid="task-view"]')
              const root = document.querySelector("#root")
              const navHandle = document.querySelector('[aria-label="Resize the task list"]')
              const sideHandle = document.querySelector('[aria-label="Resize sidebar width"]')
              if (!shell || !taskGrid || !root || !navHandle || !sideHandle) return null
              if ([shell, taskGrid].some((el) => el.getAnimations().length > 0)) return null
              return {
                geometry: {
                  main: main.getBoundingClientRect().width,
                  nav: nav.getBoundingClientRect().width,
                  side: side.getBoundingClientRect().width,
                  navValue: navHandle.getAttribute("aria-valuenow"),
                  sideValue: sideHandle.getAttribute("aria-valuenow"),
                },
                context: {
                  innerWidth,
                  documentClientWidth: document.documentElement.clientWidth,
                  rootClientWidth: root.clientWidth,
                  shellWidth: shell.getBoundingClientRect().width,
                  taskGridWidth: taskGrid.getBoundingClientRect().width,
                  bodyMarginRight: getComputedStyle(document.body).marginRight,
                  scrollLocked: document.body.getAttribute("data-scroll-locked"),
                },
              }
            }
            const snapshots: NonNullable<ReturnType<typeof sample>>[] = []
            for (let frame = 0; frame < 3; frame++) {
              await new Promise((resolve) => requestAnimationFrame(resolve))
              const snapshot = sample()
              if (!snapshot) return false
              snapshots.push(snapshot)
            }
            if (
              !snapshots.every(
                (snapshot) => JSON.stringify(snapshot) === JSON.stringify(snapshots[2]),
              )
            )
              return false
            ;(window as unknown as { __qlPaneSnapshot: unknown }).__qlPaneSnapshot = snapshots[2]
            return true
          },
          undefined,
          { timeout: 45_000 },
        )
        const { geometry, context } = await page.evaluate<{
          geometry: {
            main: number
            nav: number
            side: number
            navValue: string | null
            sideValue: string | null
          }
          context: {
            innerWidth: number
            documentClientWidth: number
            rootClientWidth: number
            shellWidth: number
            taskGridWidth: number
            bodyMarginRight: string
            scrollLocked: string | null
          }
        }>("window.__qlPaneSnapshot")
        expect(geometry, `Pane width context: ${JSON.stringify(context)}`).toEqual({
          main: 520,
          nav: 700,
          side: 700,
          navValue: "700",
          sideValue: "700",
        })
        expect(errors).toEqual([])
      } finally {
        await browser.close()
      }
    },
  )
  for (const width of [1280, 760])
    for (const theme of ["light", "dark"] as const)
      test.concurrent.skipIf(skip)(
        `at ${width} px in ${theme}: it opens, closes and opens again; nothing scrolls sideways; the header does not overlap`,
        async () => {
          // A column is closed by the header's toggle, the only one; a sheet covers the header and has its own cross.
          const closeRail =
            width <= 820 ? '[data-testid="sidebar-close"]' : '[data-testid="sidebar-button"]'
          const browser = await launchChrome(executable as string, {
            window: { width, height: 900 },
          })
          try {
            await browser.notificationPermission((cockpit as Cockpit).base, "prompt")
            const page = await browser.open(
              `${(cockpit as Cockpit).base}/?token=${(cockpit as Cockpit).token}#/task/${encodeURIComponent(id)}/01-plan.md/summary`,
            )
            await page.waitFor("document.querySelector('[data-testid=\"sidebar-button\"]')")
            expect(await page.evaluate<string>("Notification.permission")).toBe("default")
            expect(
              await page.evaluate<boolean>(
                "!document.querySelector('[data-testid=notification-banner]')",
              ),
            ).toBe(true)
            await openReader(page, "01-plan.md")
            // Reading opens through Files; close that actual pane before measuring the closed state.
            if (
              await page.evaluate<boolean>(
                "document.querySelector('[data-testid=\"task-view\"]')?.dataset.rail === 'open'",
              )
            )
              await page.click(closeRail)
            await page.waitFor(
              "document.querySelector('[data-testid=document-workspace]') && !document.querySelector('[aria-label=\"Document full size · F\"]')",
            )
            await page.waitFor("document.querySelector('[data-testid=\"doc-reader\"]')")
            const readable = `(() => {
              const reader = document.querySelector('[data-testid="doc-reader"]').getBoundingClientRect()
              return !document.querySelector('[data-testid="notification-banner"]') && reader.width > 200 &&
                Math.min(reader.bottom,innerHeight) - Math.max(reader.top,0) > 200
            })()`
            await page.waitFor(readable)
            expect(await page.evaluate<boolean>(readable)).toBe(true)
            await settle()
            await page.evaluate(`(() => {
              const root = document.documentElement
              root.dataset.theme = '${theme}'
              root.classList.toggle('dark', ${theme === "dark"})
            })()`)
            const closed = await measure(page)
            expect(closed.viewport).toBe(width)
            expect(closed.rail).toBe("closed")
            expect(closed.button).toBe(true)
            expect({
              sideways: closed.sideways,
              outside: closed.outside,
              overlap: closed.overlap,
            }).toEqual({ sideways: 0, outside: [], overlap: false })
            await shot(page, `${width}-${theme}-closed`)

            await page.click('[data-testid="sidebar-button"]')
            await settle()
            const open = await measure(page)
            expect(open.rail).toBe("open")
            // The new document header keeps its Comments/Files/Artifacts control in place.
            expect(open.button).toBe(true)
            expect({
              sideways: open.sideways,
              outside: open.outside,
              overlap: open.overlap,
            }).toEqual({
              sideways: 0,
              outside: [],
              overlap: false,
            })
            // The shared task Agent pane is 520 px; a sheet is at most 400 px.
            expect(open.sidebar).not.toBeNull()
            expect(Math.round(open.sidebar?.right ?? 0)).toBe(Math.round(open.pageRight))
            if (width === 1280) expect(Math.round(open.sidebar?.width ?? 0)).toBe(520)
            else expect(open.sidebar?.width ?? 0).toBeLessThanOrEqual(400)
            await shot(page, `${width}-${theme}-open`)
            // Beside the page the sidebar draws no toggle of its own; the sheet does.
            expect(
              await page.evaluate<boolean>(
                "document.querySelector('[data-testid=sidebar-close]') !== null",
              ),
            ).toBe(width <= 820)

            // Artifacts live in Files, with their privacy line and empty state.
            await page.evaluate(`document.querySelector('#rs-tab-files').click()`)
            await settle()
            await page.waitFor("document.querySelector('[data-testid=\"artifacts-tab\"]')")
            const shelf = await measure(page)
            expect({ sideways: shelf.sideways, outside: shelf.outside }).toEqual({
              sideways: 0,
              outside: [],
            })
            await shot(page, `${width}-${theme}-artifacts`)

            await page.click(closeRail)
            await settle()
            const again = await measure(page)
            expect(again.rail).toBe("closed")
            expect(again.button).toBe(true)
            expect(again.sideways).toBe(0)

            await page.click('[data-testid="sidebar-button"]')
            await settle()
            const reopened = await measure(page)
            expect(reopened.rail).toBe("open")
            expect({ sideways: reopened.sideways, outside: reopened.outside }).toEqual({
              sideways: 0,
              outside: [],
            })
            expect(page.errors).toEqual([])
          } finally {
            await browser.close()
          }
        },
      )
})
