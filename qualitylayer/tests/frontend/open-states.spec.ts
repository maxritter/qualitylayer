// The kit's open states in a real browser, at the two desktop widths in both themes: a menu or list is
// whole inside the window and as wide as its words; no item wraps; the task header has no Level select, the model lists
// and the agent lists agree on order, marks, the Default note and the check; task tools are compact,
// while the sidebar header and New task retain their control height; focus returns to Report and cycles inside
// a dialog with no invisible stop; text a card cuts names itself.

import type { Page } from "@playwright/test"
import { expect, openNavigation, test } from "./fixtures.ts"
import { accessibleWithin, animationsSettled, taskMore, tooltipsSettled } from "./task-helpers.ts"

const WIDTHS = [1440, 1024]
const SCHEMES = ["light", "dark"] as const

async function settle(page: Page, width: number, scheme: (typeof SCHEMES)[number], route: string) {
  test.skip(test.info().project.name !== "desktop-light", "the spec sets its own width and theme")
  await page.setViewportSize({ width, height: width === 1440 ? 900 : 720 })
  await page.emulateMedia({ colorScheme: scheme })
  await page.goto(`/app-demo/${route}`)
  await page.waitForSelector('[data-testid="sidebar"]:visible, .ir-topbar:visible')
  await tooltipsSettled(page)
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme))
    .toBe(scheme)
}

/** Each leaf of text in the box is on one line: no taller than 1.6 line-heights. */
async function oneLine(page: Page, selector: string): Promise<string[]> {
  return page.evaluate((sel) => {
    const root = document.querySelector(sel)
    if (root === null) return ["missing"]
    return [...root.querySelectorAll<HTMLElement>("*")]
      .filter((el) => el.children.length === 0 && (el.textContent ?? "").trim() !== "")
      .filter((el) => {
        const style = getComputedStyle(el)
        const line = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.3
        return el.getBoundingClientRect().height > line * 1.6
      })
      .map((el) => `wraps: ${el.textContent}`)
  }, selector)
}

/** The height of each drawn control, with its name so a mismatch says which. */
const heights = (page: Page, selector: string) =>
  page.evaluate(
    (sel) =>
      [...document.querySelectorAll<HTMLElement>(sel)]
        .filter((el) => el.getClientRects().length > 0)
        .map(
          (el) =>
            `${el.getAttribute("aria-label") ?? el.className} ${Math.round(el.getBoundingClientRect().height * 10) / 10}`,
        ),
    selector,
  )

const only = (list: string[], height: number) => list.filter((line) => !line.endsWith(` ${height}`))

for (const width of WIDTHS) {
  for (const scheme of SCHEMES) {
    const where = `at ${width} px, ${scheme}`

    test(`the task header has no Level select, only the model and agent lists, ${where}`, async ({
      page,
    }) => {
      await settle(page, width, scheme, "#/task/invoice")
      await expect(page.locator(".ir-topbar")).toBeVisible()
      await expect(page.getByRole("combobox", { name: "Level" })).toHaveCount(0)
    })

    test(`the header's controls share one height, ${where}`, async ({ page }) => {
      for (const route of ["#/task/invoice", "?moment=plan-approve#/task/demo"]) {
        await settle(page, width, scheme, route)
        await expect(page.getByTestId("task-view")).toHaveClass(/ir-task-frame/)
        const header = '.ir-task-frame [data-testid="task-head"]'
        const bar = [
          ...(await heights(page, `${header} .ir-agent-chip`)),
          ...(await heights(page, `${header} [data-testid="task-header-actions"] button`)),
          ...(await heights(page, `${header} .rs-hb`)),
          ...(await heights(page, `${header} [data-testid="task-gate-row"] button`)),
        ]
        expect(bar.length, route).toBeGreaterThanOrEqual(4)
        expect(only(bar, 28), route).toEqual([])
      }
      // A bare #/ restores the last task; name Home before checking its sidebar hosts.
      await page.goto("/app-demo/#/home")
      await expect(page.getByTestId("home")).toBeVisible()
      await openNavigation(page)
      const side = [
        ...(await heights(page, ".q-side .q-brand")),
        ...(await heights(page, ".q-side .q-newbtn")),
      ]
      expect(side.length).toBe(2)
      expect(only(side, 32)).toEqual([])
      const brand = page.locator(".q-side .q-brand .truncate")
      expect(
        await brand.evaluate((el) => el.scrollWidth <= el.clientWidth),
        "the wordmark is whole",
      ).toBe(true)
    })

    test(`the Copy and library menus are whole, wide enough and one line per item, ${where}`, async ({
      page,
    }) => {
      const copied: string[] = []
      await page.exposeFunction("captureDocumentCopy", (text: string) => copied.push(text))
      await page.addInitScript(() => {
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: (text: string) =>
              (
                window as unknown as { captureDocumentCopy: (text: string) => Promise<void> }
              ).captureDocumentCopy(text),
          },
        })
      })
      await settle(page, width, scheme, "?moment=plan-approve#/task/demo")
      const trigger = page.getByRole("button", { name: "Copy document" })
      await trigger.click()
      const copy = page.getByRole("menu")
      await expect(copy).toBeInViewport({ ratio: 1 })
      expect(await oneLine(page, '[role="menu"]')).toEqual([])
      await animationsSettled(page)
      await accessibleWithin(page, '[role="menu"]')
      await page.keyboard.press("Escape")
      await expect(copy).toBeHidden()
      await expect(trigger).toBeFocused()
      await trigger.press("Enter")
      await copy.getByRole("menuitem", { name: /^Copy as Markdown/ }).click()
      // The words of the drawn page, with the results under it: nothing of its HTML.
      await expect.poll(() => copied.length).toBe(1)
      expect(copied[0]).toContain("# Bill API customers for what they use")
      expect(copied[0]).toContain("## How we prove it")
      expect(copied[0]).toContain("The same request sent five times is billed once")
      expect(copied[0]).not.toMatch(/<\/?(?:div|section|style|script|svg)\b/)
      await expect(copy).toBeHidden()
      await page.goto("/app-demo/#/artifacts")
      const more = page.locator("button.lib-more").first()
      await more.click()
      const actions = page.getByRole("menu")
      await expect(actions).toBeInViewport({ ratio: 1 })
      await animationsSettled(page)
      const [button, menu] = [await more.boundingBox(), await actions.boundingBox()]
      if (button === null || menu === null) throw new Error("library menu or its button has no box")
      const covers =
        menu.x < button.x + button.width &&
        button.x < menu.x + menu.width &&
        menu.y < button.y + button.height &&
        button.y < menu.y + menu.height
      expect(covers).toBe(false)
      await expect(
        actions.getByRole("menuitem", { name: /^Copy or show in another project/ }),
      ).toBeVisible()
      expect(await oneLine(page, '[role="menu"]')).toEqual([])
      await animationsSettled(page)
      await accessibleWithin(page, '[role="menu"]')
    })

    test(`New task's fields share one height and its lists agree, ${where}`, async ({ page }) => {
      await settle(page, width, scheme, "")
      await page.getByTestId("new-task-button").click()
      await page.getByRole("menuitem", { name: /^Task/ }).click()
      const card = page.locator(".q-nt")
      await expect(card).toBeVisible()
      await expect(card.locator(".q-launch-options-fold")).toHaveCount(0)
      await expect(card.getByRole("combobox", { name: "New task: planner" })).toBeVisible()
      await expect(card.getByRole("combobox", { name: "New task: effort" })).toBeVisible()
      await animationsSettled(page)
      await page.evaluate(() => document.fonts.ready)
      const fields = [
        ...(await heights(page, '.q-nt [aria-label="New task: agent"]')),
        ...(await heights(page, '.q-nt [aria-label="New task: planner"]')),
        ...(await heights(page, '.q-nt [aria-label="New task: effort"]')),
        ...(await heights(page, ".q-nt .q-project-trigger")),
        ...(await heights(page, ".q-nt .q-project-choose")),
      ]
      expect(fields).toHaveLength(5)
      expect(only(fields, 32)).toEqual([])
      const agent = page.getByRole("combobox", { name: "New task: agent" })
      await expect(agent.locator("svg.q-amk")).toBeVisible()
      await agent.click()
      const names = page.locator(".q-start-mi-name")
      await expect(names.first()).toBeVisible()
      await expect(page.locator(".q-start-menu[data-open]")).toBeInViewport({ ratio: 1 })
      // Only the open menu's rows: the Factory row's native project select has options of its own.
      const options = page.locator(".q-start-menu[data-open]").getByRole("option")
      for (const row of await options.all()) await expect(row.locator("svg.q-amk")).toBeVisible()
      await page.keyboard.press("Escape")
      await page.getByRole("combobox", { name: "New task: planner" }).click()
      await expect(options).toContainText(["Opus 5.6", "Sonnet 5.6", "Fable 5.2"])
      await expect(options.first().locator(".q-start-mi-note")).toHaveText("Default")
      const words = await page.locator(".q-start-menu[data-open]").innerText()
      expect(words).not.toMatch(/recommended|\(default\)/)
      expect(await oneLine(page, ".q-start-menu")).toEqual([])
      await animationsSettled(page)
      await accessibleWithin(page, ".q-start-menu")
    })

    test(`Escape in the cost details returns the focus to Cost though the click focused nothing, ${where}`, async ({
      page,
    }) => {
      await settle(page, width, scheme, "#/task/invoice")
      // The header folds by its measured room (the task rail leaves 1024 px room for every tool): read
      // where Cost stands once the header is drawn, not while the task opens.
      await expect(page.getByTestId("task-header-actions")).toBeVisible()
      await animationsSettled(page)
      const cost = page
        .getByTestId("task-header-actions")
        .getByRole("button", { name: "Cost", exact: true })
      const direct = await cost.isVisible()
      const opener = direct ? cost : taskMore(page)
      if (!direct) await opener.click()
      const control = direct
        ? cost
        : page.getByRole("menu").getByRole("menuitem", { name: "What it cost", exact: true })
      // A programmatic click focuses nothing, as a click in the App's own browser engine can.
      await control.evaluate((el: HTMLElement) => el.click())
      const dialog = page.getByRole("dialog")
      await expect(dialog).toBeVisible()
      await page.keyboard.press("Escape")
      await expect(dialog).toBeHidden()
      await expect(opener).toBeFocused()
    })

    test(`Report takes the focus back on Escape and the sheet cycles its own controls, ${where}`, async ({
      page,
    }) => {
      await settle(page, width, scheme, "")
      const report = page.getByTestId("feedback-button")
      await report.click()
      const sheet = page.getByTestId("feedback-sheet")
      await expect(sheet).toBeVisible()
      await expect(sheet).toBeInViewport({ ratio: 1 })
      const stops = await sheet.evaluate((root) =>
        [...root.querySelectorAll<HTMLElement>("button, textarea, input, [tabindex='0']")]
          .filter((el) => !el.hasAttribute("disabled") && el.getClientRects().length > 0)
          .map((el) => el),
      )
      expect(stops.length).toBeGreaterThan(1)
      // Tab through the whole sheet and once more: the focus never rests outside it.
      const seen: boolean[] = []
      for (let i = 0; i < 14; i += 1) {
        await page.keyboard.press("Tab")
        seen.push(
          await page.evaluate(() => {
            const active = document.activeElement
            const inside = document
              .querySelector('[data-testid="feedback-sheet"]')
              ?.contains(active)
            return inside === true && !active?.hasAttribute("data-base-ui-focus-guard")
          }),
        )
      }
      expect(seen.every(Boolean)).toBe(true)
      await page.keyboard.press("Escape")
      await expect(sheet).toBeHidden()
      await expect(report).toBeFocused()
    })

    test(`a dialog whose last control is a summary cycles to its first control, ${where}`, async ({
      page,
    }) => {
      await settle(page, width, scheme, "")
      await page.getByTestId("feedback-button").click()
      const sheet = page.getByTestId("feedback-sheet")
      await expect(sheet).toBeVisible()
      await sheet.evaluate((root) => {
        const disabledGroup = document.createElement("fieldset")
        disabledGroup.disabled = true
        disabledGroup.innerHTML = '<button tabindex="0">Unavailable first action</button>'
        root.prepend(disabledGroup)
        const details = document.createElement("details")
        details.innerHTML = '<summary data-testid="last-summary">More</summary><p>Hidden</p>'
        root.appendChild(details)
        const disabled = document.createElement("button")
        disabled.disabled = true
        disabled.tabIndex = 0
        disabled.textContent = "Unavailable last action"
        root.appendChild(disabled)
      })
      const first = await sheet.evaluate((root) => {
        const el = [
          ...root.querySelectorAll<HTMLElement>(
            "a[href], button, textarea, input, select, summary, [tabindex]",
          ),
        ].find(
          (candidate) =>
            candidate.tabIndex >= 0 &&
            !candidate.matches(":disabled") &&
            candidate.getClientRects().length > 0,
        )
        el?.setAttribute("data-first-stop", "")
        return el !== undefined
      })
      expect(first).toBe(true)
      await page.getByTestId("last-summary").focus()
      await page.keyboard.press("Tab")
      await expect(sheet.locator("[data-first-stop]")).toBeFocused()
      await page.keyboard.press("Shift+Tab")
      await expect(page.getByTestId("last-summary")).toBeFocused()
    })

    test(`every row in the command box leads with a glyph of one size, ${where}`, async ({
      page,
    }) => {
      await settle(page, width, scheme, "")
      await page.getByRole("button", { name: /Search tasks, projects, files and actions/ }).click()
      const box = page.getByTestId("command-box")
      await expect(box).toBeVisible()
      await animationsSettled(page)
      const sizes = await box.evaluate((root) =>
        [...root.querySelectorAll<HTMLElement>('[role="option"]')].map((row) => {
          const glyph = [
            ...row.querySelectorAll<SVGElement | HTMLElement>("svg, img, .pj-tile"),
          ].find((el) => el.getClientRects().length > 0)
          return glyph === undefined ? 0 : Math.round(glyph.getBoundingClientRect().width)
        }),
      )
      expect(sizes.length).toBeGreaterThan(3)
      expect(new Set(sizes.filter((size) => size > 0)).size, `sizes: ${sizes}`).toBe(1)
    })

    test(`the personal task's three steps keep the current step visible and every step keyboard reachable, ${where}`, async ({
      page,
    }) => {
      await settle(page, width, scheme, "?moment=plan-approve#/task/demo")
      const steps = page.locator("nav.ir-inline-steps")
      await expect(steps).toBeVisible()
      await animationsSettled(page)
      await page.evaluate(() => document.fonts.ready)
      const current = steps.locator('[aria-current="step"]')
      await expect(current).toHaveCount(1)
      await expect(current).toBeInViewport({ ratio: 1 })
      const buttons = steps.getByRole("button")
      await expect(buttons).toHaveCount(3)
      for (const name of ["Plan", "Implement", "Verify"])
        await expect(steps.getByRole("button", { name: new RegExp(`^${name}`) })).toBeVisible()
      await expect(page.getByRole("combobox", { name: "Share with" })).toHaveCount(0)
      await expect(page.getByRole("link", { name: "Team", exact: true })).toHaveCount(0)
      await buttons.first().focus()
      for (let index = 0; index < 3; index++) {
        await expect(buttons.nth(index)).toBeFocused()
        await expect(buttons.nth(index)).toBeInViewport({ ratio: 1 })
        if (index < 2) await page.keyboard.press("ArrowRight")
      }
      for (let index = 2; index >= 0; index--) {
        await expect(buttons.nth(index)).toBeFocused()
        if (index > 0) await page.keyboard.press("ArrowLeft")
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
    })

    test(`text a library row cuts names itself, ${where}`, async ({ page }) => {
      await settle(page, width, scheme, "#/artifacts")
      const unnamed = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>(".lib-title, .lib-purpose, .lib-chg span")]
          .filter((el) => el.getClientRects().length > 0 && el.scrollWidth > el.clientWidth + 1)
          .filter((el) => el.closest("[title]") === null)
          .map((el) => el.textContent),
      )
      expect(unnamed).toEqual([])
    })
  }
}
