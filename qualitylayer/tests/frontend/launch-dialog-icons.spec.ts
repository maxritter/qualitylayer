// New task is a dialog centred over a dimmed page, as the App Model draws it, with an icon on each
// kind of task; Setup's cards and the right sidebar's tabs carry their icons too. Each runs in
// whatever window and theme the project gives it (desktop light, desktop dark, 1024 × 720).

import type { Page } from "@playwright/test"
import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"
import { expect, test } from "./fixtures.ts"
import { animationsSettled, openMoment } from "./task-helpers.ts"

async function openNewTask(page: Page) {
  await page.goto("/app-demo/")
  await page.waitForSelector(
    '[data-testid="sidebar"]:visible, [data-testid="interaction-topbar"]:visible',
  )
  const button = page.getByTestId("new-task-button")
  await button.click()
  await page.getByRole("menuitem", { name: /^Task/ }).click()
  const dialog = page.getByTestId("new-task")
  await expect(dialog).toBeVisible()
  return { dialog, button }
}

test("New task opens as a centred dialog over a dimmed page, with an icon on Feature and Bugfix", async ({
  page,
}, info) => {
  const { dialog } = await openNewTask(page)
  await expect(dialog).toHaveAttribute("role", "dialog")
  await animationsSettled(page)
  const window = page.viewportSize() as { width: number; height: number }
  const box = await dialog.boundingBox()
  if (box === null) throw new Error("New task has no box")
  // Centred across the window, whole inside it, 720 px wide.
  expect(Math.abs(box.x + box.width / 2 - window.width / 2)).toBeLessThanOrEqual(2)
  expect(Math.round(box.width)).toBe(720)
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(window.height)
  // The page behind is dimmed by one layer over the whole window.
  const overlay = page.locator('[data-slot="dialog-overlay"]')
  await expect(overlay).toBeVisible()
  const dim = await overlay.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return {
      rect: [rect.left, rect.top, rect.width, rect.height],
      background: getComputedStyle(el).backgroundColor,
    }
  })
  expect(dim.rect).toEqual([0, 0, window.width, window.height])
  // 35 % black, whichever colour space the browser writes it in.
  expect(dim.background).toMatch(/0\.35/)
  // The kinds carry their icons, drawn at the segment's icon size.
  for (const [name, icon] of [
    ["Feature", "lucide-lightbulb"],
    ["Bugfix", "lucide-bug"],
  ] as const) {
    const svg = dialog.getByRole("radio", { name }).locator(`svg.${icon}`)
    await expect(svg).toBeVisible()
    const size = await svg.boundingBox()
    expect(Math.round(size?.width ?? 0)).toBeGreaterThanOrEqual(13)
    expect(Math.round(size?.width ?? 0)).toBeLessThanOrEqual(16)
  }
  await page.screenshot({ path: info.outputPath("new-task-dialog.png") })
})

test("New task keeps the focus inside, closes a menu before itself, and gives the focus back to + New", async ({
  page,
}) => {
  const { dialog, button } = await openNewTask(page)
  // The request takes the focus as it opens.
  await expect(dialog.getByTestId("new-task-field")).toBeFocused()
  const inside = () =>
    page.evaluate(
      () =>
        document.querySelector('[data-testid="new-task"]')?.contains(document.activeElement) ??
        false,
    )
  for (let step = 0; step < 40; step++) {
    await page.keyboard.press("Tab")
    expect(await inside(), `Tab ${step + 1}`).toBe(true)
  }
  for (let step = 0; step < 40; step++) {
    await page.keyboard.press("Shift+Tab")
    expect(await inside(), `Shift+Tab ${step + 1}`).toBe(true)
  }
  // Escape closes the open menu first, and the dialog on the next press.
  await dialog.getByRole("combobox", { name: "New task: agent" }).click()
  await expect(page.getByRole("listbox")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("listbox")).toBeHidden()
  await expect(dialog).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
  await expect(button).toBeFocused()
  // A press on the dimmed page closes it too.
  // The + opens a Task or Chat menu; its Task item opens the dialog.
  await button.click()
  await page.getByRole("menuitem", { name: /^Task/ }).click()
  await expect(dialog).toBeVisible()
  await page.mouse.click(4, 4)
  await expect(dialog).toBeHidden()
})

test("the right sidebar's Conversation, Terminal and Files tabs carry their icons", async ({
  page,
}, info) => {
  await openMoment(page, "plan-approve")
  const tabs = page.getByTestId("right-sidebar").getByRole("tab")
  await expect(tabs).toHaveCount(3)
  await expect(
    page.getByTestId("right-sidebar").locator('[role="tab"][aria-selected="true"]'),
  ).toHaveCount(1)
  for (const [at, name, icon] of [
    // The first tab wears the mark of the agent it talks to.
    [0, CONVERSATION_TAB, "q-amk"],
    [1, "Terminal", "lucide-square-terminal"],
    [2, "Files", "lucide-folder"],
  ] as const) {
    await expect(tabs.nth(at)).toHaveAccessibleName(name)
    const svg = tabs.nth(at).locator(`svg.${icon}`)
    await expect(svg).toBeVisible()
    const size = await svg.boundingBox()
    expect(Math.round(size?.width ?? 0)).toBeGreaterThanOrEqual(13)
    expect(Math.round(size?.width ?? 0)).toBeLessThanOrEqual(16)
    // The tab still fits its name beside the icon.
    const tab = await tabs.nth(at).boundingBox()
    const label = await tabs.nth(at).evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
    expect(label, `tab ${at} is cut`).toBe(true)
    expect(tab?.height).toBeLessThanOrEqual(34)
  }
  await page.screenshot({ path: info.outputPath("sidebar-tabs.png") })
})
