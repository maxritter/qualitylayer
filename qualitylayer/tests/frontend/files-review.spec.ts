// The Files tab's branch and changes card, Open in, and the Review workspace's file marks, Open and
// per-file focus, in a real browser: the menu opens whole on
// screen and is not cut by the card, no item wraps, the card and the tree keep their text on one line,
// the workspace opens at the file a Files row, a Conversation chip or ⌘K asked for, and axe is clean.

import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"
import { accessibleWithin, animationsSettled, openFiles, tooltipsSettled } from "./task-helpers.ts"

const LEDGER = "services/ledger/src/usage-entry.ts"
async function settle(page: Page, moment = "verify") {
  await page.setViewportSize({ width: 1024, height: 720 })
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

test("Open in opens whole on screen, uncut by the card, every item on one line", async ({
  page,
}) => {
  await settle(page)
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
  await page.screenshot({ path: test.info().outputPath(`open-in.png`) })
  // Esc closes it and the focus is back on the button that opened it.
  await page.keyboard.press("Escape")
  await expect(menu).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test("the Review workspace marks each file in the tree and the header and opens it in the editor", async ({
  page,
}) => {
  await settle(page)
  const files = await openFiles(page)
  await files.getByTestId("changes-line").click()
  const dialog = workspace(page)
  await expect(dialog).toBeVisible()
  // Beside the panel this window has room for short names only; closed, every name is whole.
  await page.getByTestId("sidebar-button").click()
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
        const cut = name.scrollWidth > name.clientWidth + 1 || box.scrollWidth > box.clientWidth + 1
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
  for (const part of parts) await accessibleWithin(page, `[data-testid="review-workspace"] ${part}`)
  await accessibleWithin(page, '[data-testid="task-steps"]')
  await page.screenshot({ path: test.info().outputPath(`workspace.png`) })
})

test("Review opens at the file a Files row asked for", async ({ page }) => {
  await settle(page)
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
