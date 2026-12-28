// The Files tab's branch and changes card, Open in, and the Review workspace's file marks, Open and
// per-file focus, in a real browser at the two desktop widths in both themes: the menu opens whole on
// screen and is not cut by the card, no item wraps, the card and the tree keep their text on one line,
// the workspace opens at the file a Files row, a Conversation chip or ⌘K asked for, and axe is clean.

import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"
import {
  accessibleWithin,
  animationsSettled,
  cardFlaws,
  expectRailWidth,
  openFiles,
  railWidthAt,
  tooltipsSettled,
} from "./task-helpers.ts"

const WIDTHS = [1440, 1024]
const SCHEMES = ["light", "dark"] as const
const LEDGER = "services/ledger/src/usage-entry.ts"
const BILLING = "services/billing/src/pricing.ts"
const WRITE_ONCE = "services/ledger/src/write-once.ts"

async function settle(
  page: Page,
  width: number,
  scheme: (typeof SCHEMES)[number],
  moment = "verify",
) {
  test.skip(test.info().project.name !== "desktop-light", "the spec sets its own width and theme")
  await page.setViewportSize({ width, height: width === 1440 ? 900 : 720 })
  await page.emulateMedia({ colorScheme: scheme })
  await page.goto(`/app-demo/?moment=${moment}&in=app#/task/demo`)
  await expect(page.getByTestId("task-view")).toBeVisible()
  await tooltipsSettled(page)
}

const workspace = (page: Page) => page.getByTestId("review-workspace")

/** The file the workspace is at: the tree row's button marked current, which carries the path as its title. */
const currentFile = (page: Page) =>
  workspace(page).locator('.rw-row [aria-current="true"]').first().getAttribute("title")

/** Each leaf of text in the box is on one line: no taller than 1.6 line-heights. */
async function wrapping(page: Page, selector: string): Promise<string[]> {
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

for (const width of WIDTHS) {
  for (const scheme of SCHEMES) {
    const where = `at ${width} px, ${scheme}`

    test(`the Files card names the branch and the changes and keeps its text on one line, ${where}`, async ({
      page,
    }) => {
      await settle(page, width, scheme)
      const files = await openFiles(page)
      const card = files.getByTestId("changes-card")
      await expect(card).toBeVisible()
      await expect(card).toBeInViewport()
      await expect(card.getByTestId("card-branch")).toHaveText("feat/usage-billing")
      await expect(card.getByTestId("card-pull-request-page")).toContainText("not sent yet")
      await expect(card.getByTestId("changes-line")).toContainText("61 changed files")
      await expect(card.getByTestId("changes-line")).toContainText("+975")
      await expect(card.getByTestId("changes-line")).toContainText("−65")
      await expect(card.locator(".chg-files button")).toHaveCount(3)
      // View changes stands on the branch row directly left of Open, the same height, whole inside the
      // card, and the card has no Details fold.
      const view = card.getByTestId("card-view-changes")
      await expect(view).toBeVisible()
      const pair = await card.evaluate((root) => {
        const own = root.querySelector('[data-testid="card-view-changes"]') as Element
        const open = root.querySelector('[data-testid="open-in"]') as Element
        const a = own.getBoundingClientRect()
        const b = open.getBoundingClientRect()
        const box = root.getBoundingClientRect()
        return {
          sameRow: own.parentElement === open.parentElement,
          adjacent: own.nextElementSibling === open && b.left - a.right < 16,
          height: [a.height, b.height],
          inside: a.left >= box.left && a.right <= open.getBoundingClientRect().left + 1,
        }
      })
      expect(pair.sameRow && pair.adjacent && pair.inside).toBe(true)
      expect(pair.height[0]).toBe(pair.height[1])
      await expect(card.getByText("Details", { exact: true })).toHaveCount(0)
      // The first row's mark is the TS badge, its counts read +N muted and −N red.
      const first = card.locator(".chg-files button").first()
      await expect(first.locator(".q-fic")).toHaveAttribute("data-kind", "ts")
      const colours = await first.evaluate((row) => ({
        add: getComputedStyle(row.querySelector(".chg-add") as Element).color,
        del: getComputedStyle(row.querySelector(".chg-del") as Element).color,
      }))
      expect(colours.add).not.toBe(colours.del)
      expect(await wrapping(page, '[data-testid="changes-card"]')).toEqual([])
      // Names stay whole: the folder gives way first.
      const clipped = await card
        .locator(".chg-name")
        .evaluateAll((names) =>
          names.filter((name) => name.scrollWidth > name.clientWidth + 1).map((n) => n.textContent),
        )
      expect(clipped).toEqual([])
      await card.getByRole("button", { name: /^Show all/ }).click()
      await expect(card.getByRole("button", { name: "Show fewer" })).toBeVisible()
      expect(await wrapping(page, '[data-testid="changes-card"]')).toEqual([])
      // 61 files do not stretch the card: about ten rows show and the rest scrolls inside the list.
      await expect(card.locator(".chg-files button")).toHaveCount(61)
      const list = card.locator(".chg-files")
      const room = await list.evaluate((el) => ({ shown: el.clientHeight, all: el.scrollHeight }))
      expect(room.shown).toBeLessThanOrEqual(300)
      expect(room.shown).toBeGreaterThan(200)
      expect(room.all).toBeGreaterThan(room.shown * 3)
      // The rows are reachable by keyboard: Tab walks past the tenth, the list scrolls to keep the
      // focused row whole in view, and its focus ring shows.
      await card.locator(".chg-files button").first().focus()
      for (let step = 0; step < 14; step++) await page.keyboard.press("Tab")
      const focused = await list.evaluate((el) => {
        const row = document.activeElement
        if (row === null || !el.contains(row)) return null
        const inner = el.getBoundingClientRect()
        const box = row.getBoundingClientRect()
        const ring = getComputedStyle(row)
        return {
          scrolled: el.scrollTop,
          inView: box.top >= inner.top - 0.5 && box.bottom <= inner.bottom + 0.5,
          ring: ring.outlineStyle !== "none" && Number.parseFloat(ring.outlineWidth) >= 2,
        }
      })
      expect(focused).toEqual({ scrolled: expect.any(Number), inView: true, ring: true })
      expect(focused?.scrolled).toBeGreaterThan(0)
      await card.screenshot({
        path: test.info().outputPath(`card-expanded-${width}-${scheme}.png`),
      })
      await animationsSettled(page)
      await accessibleWithin(page, '[data-testid="changes-card"]')
    })

    test(`Open in opens whole on screen, uncut by the card, every item on one line, ${where}`, async ({
      page,
    }) => {
      await settle(page, width, scheme)
      const files = await openFiles(page)
      const card = files.getByTestId("changes-card")
      const trigger = card.getByRole("button", { name: "Open in…" })
      await trigger.click()
      const menu = page.getByRole("menu")
      await expect(menu).toBeVisible()
      await expect(menu).toBeInViewport({ ratio: 1 })
      const items = menu.getByRole("menuitem")
      await expect(items).toHaveText([
        "VS Code",
        "Cursor",
        "Zed",
        "Finder",
        "Terminal",
        "Custom editor",
      ])
      expect(await wrapping(page, '[role="menu"]')).toEqual([])
      const cut = await menu.evaluate((popup) => {
        const frame = popup.getBoundingClientRect()
        const overflow = popup.scrollWidth > popup.clientWidth + 1
        // Every item's centre, and the menu's corners, hit the menu itself: no card or neighbour covers it.
        const probes = [
          ...[...popup.querySelectorAll('[role="menuitem"]')].map((item) => {
            const box = item.getBoundingClientRect()
            return [box.left + box.width / 2, box.top + box.height / 2]
          }),
          [frame.left + 3, frame.top + 3],
          [frame.right - 3, frame.bottom - 3],
        ]
        const covered = probes.filter(([x, y]) => {
          const at = document.elementFromPoint(x as number, y as number)
          return at === null || !popup.contains(at)
        })
        return { overflow, covered: covered.length }
      })
      expect(cut).toEqual({ overflow: false, covered: 0 })
      await accessibleWithin(page, '[role="menu"]')
      await page.screenshot({ path: test.info().outputPath(`open-in-${width}-${scheme}.png`) })
      // Esc closes it and the focus is back on the button that opened it.
      await page.keyboard.press("Escape")
      await expect(menu).toHaveCount(0)
      await expect(trigger).toBeFocused()
    })

    test(`choosing a place opens there and keeps it as the choice, ${where}`, async ({ page }) => {
      await settle(page, width, scheme)
      const files = await openFiles(page)
      const card = files.getByTestId("changes-card")
      await card.getByRole("button", { name: "Open in…" }).click()
      await page.getByRole("menuitem", { name: "Finder" }).click()
      // The demo has no files of the person's to open: it says so, and the choice is kept.
      await expect(page.getByText("The demo has no files on your computer.").first()).toBeVisible()
      await expect(card.getByRole("button", { name: "Open in Finder" })).toBeVisible()
      await card.getByRole("button", { name: "Open in…" }).click()
      await expect(page.getByRole("menuitem", { name: "Finder" }).locator("svg")).toHaveCount(2)
    })

    test(`a pull request shows with its checks and the card still fits, ${where}`, async ({
      page,
    }) => {
      await settle(page, width, scheme, "pr-open")
      const files = await openFiles(page)
      const card = files.getByTestId("changes-card")
      const pull = card.getByTestId("card-pull-request-page")
      await expect(pull).toBeVisible()
      await expect(pull).toContainText("#")
      await expect(card).toContainText(/checks/)
      await expect(card).not.toContainText("not sent yet")
      await expect(card).toBeInViewport({ ratio: 1 })
      const row = await card.locator(".chg-row").evaluate((el) => ({
        over: el.scrollWidth > el.clientWidth + 1,
        height: el.getBoundingClientRect().height,
      }))
      expect(row.over).toBe(false)
      expect(row.height).toBeLessThan(48)
      await accessibleWithin(page, '[data-testid="changes-card"]')
    })

    test(`the Review workspace marks each file in the tree and the header and opens it in the editor, ${where}`, async ({
      page,
    }) => {
      await settle(page, width, scheme)
      const files = await openFiles(page)
      await files.getByTestId("changes-line").click()
      const dialog = workspace(page)
      await expect(dialog).toBeVisible()
      // Beside the panel a small window has room for short names only; closed, every name is whole.
      if (width === 1024) await page.getByTestId("sidebar-button").click()
      const tree = dialog.getByRole("navigation", { name: "Changed files" })
      const rows = tree.locator(".rw-row")
      // The tree stays at every width (a 260 px column below 1100 px, App Model review-files), and Next and
      // Previous step through the files from the toolbar.
      await expect(tree).toBeVisible()
      const before = await currentFile(page)
      await page.getByRole("button", { name: "Next file" }).click()
      await expect.poll(() => currentFile(page)).not.toBe(before)
      await page.getByRole("button", { name: "Previous file" }).click()
      await expect.poll(() => currentFile(page)).toBe(before)
      {
        await expect(rows.first()).toBeVisible()
        await expect(rows.first().locator(".q-fic")).toHaveAttribute("data-kind", "ts")
        // Rows are tight, the name never runs under the counts, and the mark leads each row.
        const geometry = await rows.evaluateAll((all) =>
          all.slice(0, 40).map((row) => {
            const box = row.getBoundingClientRect()
            const name = row.querySelector(".rw-nm")?.getBoundingClientRect()
            const counts = row.querySelector(".rw-ct")?.getBoundingClientRect()
            return {
              tall: box.height > 30,
              overlap: name !== undefined && counts !== undefined && name.right > counts.left + 0.5,
              noMark: row.querySelector(".q-fic, .q-fic-plain") === null,
            }
          }),
        )
        expect(geometry.filter((row) => row.tall || row.overlap || row.noMark)).toEqual([])
        // The file's name is whole in every row: the folder shortens or goes first, so rows that
        // differ in their last characters stay told apart.
        const clipped = await rows.evaluateAll((all) =>
          all.flatMap((row) => {
            const name = row.querySelector<HTMLElement>(".rw-base")
            const box = row.querySelector<HTMLElement>(".rw-nm")
            if (name === null || box === null) return []
            const cut =
              name.scrollWidth > name.clientWidth + 1 || box.scrollWidth > box.clientWidth + 1
            return cut ? [name.textContent] : []
          }),
        )
        expect(clipped).toEqual([])
        const names = await rows.locator(".rw-base").allTextContents()
        expect(names).toContain("usage-entry.ts")
        expect(names).toContain("usage-entry.test.ts")
      }
      // Each header has the file's mark and Open, with the chosen editor's mark.
      const open = dialog.getByRole("button", { name: /^Open services\/.* in VS Code$/ }).first()
      await expect(open).toBeVisible()
      await expect(open.locator('[data-editor-mark="vscode"]')).toBeVisible()
      // The mark sits on the header's centre line, level with the path and Open, not on the text's baseline.
      const mark = dialog.locator(".rw-fh-line .q-fic").first()
      const levels = await mark.evaluate(
        (el, openBox) => {
          const own = el.getBoundingClientRect()
          return {
            off: Math.abs(own.top + own.height / 2 - (openBox.top + openBox.height / 2)),
          }
        },
        await open.boundingBox().then((box) => ({ top: box?.y ?? 0, height: box?.height ?? 0 })),
      )
      expect(levels.off).toBeLessThanOrEqual(1)
      await animationsSettled(page)
      // The workspace's own parts; the diff viewer's syntax colours are the library's.
      const parts = [".rw-tree"]
      for (const part of parts)
        await accessibleWithin(page, `[data-testid="review-workspace"] ${part}`)
      await accessibleWithin(page, '[data-testid="task-steps"]')
      await page.screenshot({ path: test.info().outputPath(`workspace-${width}-${scheme}.png`) })
    })

    test(`Review opens at the file a Files row asked for, ${where}`, async ({ page }) => {
      await settle(page, width, scheme)
      const files = await openFiles(page)
      await files.getByRole("button", { name: /^Show all/ }).click()
      await files.getByRole("button", { name: `Review ${LEDGER}` }).click()
      await expect(workspace(page)).toBeVisible()
      await expect.poll(() => currentFile(page)).toBe(LEDGER)
      // The file's own header is scrolled into view.
      await expect(
        workspace(page).getByRole("button", { name: `Open ${LEDGER} in VS Code` }),
      ).toBeInViewport()
      await page.keyboard.press("Escape")
      await expect(workspace(page)).toHaveCount(0)
    })
  }
}

// The sidebar's own widths: 320 px is the narrowest the gallery shows, 520 and 560 are the designed ones.
for (const rail of [320, 520, 560]) {
  for (const scheme of SCHEMES) {
    for (const moment of ["verify", "pr-open"]) {
      test(`the branch card keeps its branch, its words and its counts whole in a ${rail} px sidebar, ${scheme}, ${moment}`, async ({
        page,
      }) => {
        await railWidthAt(page, rail)
        await settle(page, 1440, scheme, moment)
        const files = await openFiles(page)
        await expectRailWidth(page, rail)
        const card = files.getByTestId("changes-card")
        await expect(card.locator(".chg-files button")).toHaveCount(3)
        await tooltipsSettled(page)
        const flaws = await cardFlaws(page, '[data-testid="changes-card"]')
        expect(flaws, "the card keeps every label on one line and inside its box").toEqual({
          wrapped: [],
          outside: [],
          scrolls: false,
        })

        const layout = await card.evaluate((root) => {
          const rect = (selector: string) => root.querySelector(selector)?.getBoundingClientRect()
          const branch = root.querySelector<HTMLElement>('[data-testid="card-branch"]')
          const probe = document.createElement("span")
          probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${getComputedStyle(branch as Element).font}`
          probe.textContent = "0".repeat(12)
          document.body.append(probe)
          const twelve = probe.getBoundingClientRect().width
          probe.remove()
          const link = rect(".chg-lnk")
          const counts = [...root.querySelectorAll(".chg-files button")].map((row) => {
            const name = row.querySelector(".chg-path")?.getBoundingClientRect()
            const add = row.querySelector(".chg-add")?.getBoundingClientRect()
            const del = row.querySelector(".chg-del")?.getBoundingClientRect()
            return {
              apart: name !== undefined && add !== undefined && name.right + 4 <= add.left + 0.5,
              addRight: add?.right ?? 0,
              delRight: del?.right ?? 0,
            }
          })
          return {
            room: (branch?.clientWidth ?? 0) - twelve,
            branchText: branch?.textContent ?? "",
            linkLines: link === undefined ? 0 : Math.round(link.height / 15),
            apart: counts.every((row) => row.apart),
            addColumn: new Set(counts.map((row) => Math.round(row.addRight))).size,
            delColumn: new Set(counts.map((row) => Math.round(row.delRight))).size,
          }
        })
        expect(layout.room, "the branch keeps at least twelve characters").toBeGreaterThanOrEqual(
          -1,
        )
        expect(layout.branchText).toBe("feat/usage-billing")
        await expect(card.getByTestId("card-branch")).toHaveAttribute(
          "title",
          "Branch feat/usage-billing",
        )
        expect(layout.linkLines, "Review the code is one line").toBe(1)
        expect(layout.apart, "no file name runs into its counts").toBe(true)
        expect(layout.addColumn, "the added counts share one column").toBe(1)
        expect(layout.delColumn, "the removed counts share one column").toBe(1)
        // View changes stands left of Open on the branch row: its words give way in a narrow card and
        // its mark stays, so the row never wraps; a very long branch name changes nothing about that.
        const view = card.getByTestId("card-view-changes")
        await expect(view).toBeVisible()
        const label = view.locator(".chg-view-label")
        if (rail >= 520) await expect(label).toBeVisible()
        else await expect(label).toBeHidden()
        await card.getByTestId("card-branch").evaluate((el) => {
          el.textContent = "feature/billing-rework-with-a-very-long-branch-name-2026-11-09"
        })
        const row = await card.locator(".chg-row").evaluate((el) => {
          const own = (
            el.querySelector('[data-testid="card-view-changes"]') as Element
          ).getBoundingClientRect()
          const open = (
            el.querySelector('[data-testid="open-in"]') as Element
          ).getBoundingClientRect()
          const edge = el.getBoundingClientRect()
          return {
            height: edge.height,
            over: el.scrollWidth > el.clientWidth + 1,
            sameHeight: Math.abs(own.height - open.height) < 0.5,
            whole:
              own.left >= edge.left && open.right <= edge.right + 0.5 && own.right <= open.left,
          }
        })
        expect(row.over, "the row does not scroll sideways").toBe(false)
        expect(row.height, "the row stays on one line").toBeLessThan(48)
        expect(row.sameHeight, "View changes is as high as Open").toBe(true)
        expect(row.whole, "both buttons sit whole inside the row, View changes left of Open").toBe(
          true,
        )
        expect(await cardFlaws(page, '[data-testid="changes-card"]')).toEqual({
          wrapped: [],
          outside: [],
          scrolls: false,
        })
        await card.getByTestId("card-branch").evaluate((el) => {
          el.textContent = "feat/usage-billing"
        })
        if (rail >= 520) {
          const full = await card.getByTestId("card-branch").evaluate((el) => ({
            // No tolerance: a branch a pixel short shows an ellipsis and loses its last letters.
            cut: el.scrollWidth > el.clientWidth,
          }))
          expect(full.cut, "a designed width shows the whole branch").toBe(false)
        }
        await page.screenshot({
          path: test.info().outputPath(`card-${rail}-${scheme}-${moment}.png`),
        })
      })
    }
  }
}

test("⌘K lists the changed files and opens the one chosen in the Review workspace", async ({
  page,
}) => {
  await settle(page, 1440, "light")
  await page.keyboard.press("ControlOrMeta+k")
  const box = page.getByTestId("command-box")
  await expect(box).toBeVisible()
  await page.keyboard.type("/billing/src/pricing")
  const option = page.getByRole("option", { name: /^pricing\.ts services\/billing\/src$/ })
  await expect(option).toBeVisible()
  await page.keyboard.press("Enter")
  await expect(workspace(page)).toBeVisible()
  await expect.poll(() => currentFile(page)).toBe(BILLING)
  await expect(box).toHaveCount(0)
})

test("a file chip in the Conversation opens the workspace at that file, View changes at the first", async ({
  page,
}) => {
  test.skip(test.info().project.name !== "desktop-light", "one pass is enough")
  await page.goto("/app-demo/?moment=now&run=plan-ready#/task/demo")
  const log = page.getByRole("log", { name: "Claude Code conversation" })
  await expect(log).toBeVisible()
  await page.getByRole("textbox", { name: "Message Claude Code" }).fill("Thanks")
  await page.keyboard.press("Enter")
  await expect(log.getByText("This demonstration runs no agent").last()).toBeVisible()
  await log
    .getByRole("button", { name: `Open ${WRITE_ONCE}` })
    .first()
    .click()
  await expect(workspace(page)).toBeVisible()
  await expect.poll(() => currentFile(page)).toBe(WRITE_ONCE)
  await page.keyboard.press("Escape")
  await expect(workspace(page)).toHaveCount(0)
  // A task document is the Reader's, not the workspace's.
  await log.getByRole("button", { name: "Open 01-plan.md" }).first().click()
  await expect(page).toHaveURL(/#\/task\/platform~demo\/01-plan\.md$/)
  await expect(workspace(page)).toHaveCount(0)
})
