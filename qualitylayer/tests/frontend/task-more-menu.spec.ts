// The task header's More menu and the agent chip's mark, in a real browser at the two desktop widths:
// available-space folding, decision placement, keyboard use, and everything inside the bar.

import type { Page } from "@playwright/test"
import { expect, openNavigation, test } from "./fixtures.ts"
import {
  accessibleWithin,
  animationsSettled,
  openFiles,
  openMoment,
  openTaskAction,
  taskMore,
  tooltipsSettled,
} from "./task-helpers.ts"

const WIDTHS = [1440, 1024]
// Copy branch name, Show task folder, Archive and Delete always wait in More (the header keeps no
// direct button for them); Cost is the one direct button, and it folds into More when room is short.
const more = taskMore

/** Every tool stays reachable once: Cost directly or in More, the rest in More. */
async function expectToolPlacement(page: Page): Promise<string[]> {
  const actions = page.getByTestId("task-header-actions")
  const shown: string[] = []
  if (await actions.getByRole("button", { name: "Cost", exact: true }).isVisible())
    shown.push("Cost")
  for (const name of ["Copy branch name", "Show task folder", "Archive", "Delete…", "Share"])
    await expect(actions.getByRole("button", { name, exact: true })).toHaveCount(0)
  await expect(more(page)).toBeVisible()
  await more(page).click()
  await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText([
    "Copy branch name",
    "Show task folder",
    ...(shown.includes("Cost") ? [] : ["What it cost"]),
    "Archive",
    "Delete…",
  ])
  await page.keyboard.press("Escape")
  await expect(more(page)).toBeFocused()
  return shown
}

for (const width of WIDTHS) {
  test(`at ${width} px task tools fold by available space and all header controls stay in the bar`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await openMoment(page, "plan-approve")
    await animationsSettled(page)
    const actions = page.getByTestId("task-header-actions")
    const initial = await expectToolPlacement(page)
    if (width === 1440) expect(initial).toEqual(["Cost"])
    await expect(actions.getByRole("button", { name: "Restore", exact: true })).toHaveCount(0)
    const chip = page.locator(".ir-agent-chip").first()
    await expect(chip.locator("svg.q-amk")).toBeVisible()
    const fit = await page.evaluate(() => {
      const drawn = [
        ...document.querySelectorAll<HTMLElement>(
          '[data-testid="task-header-actions"] button, .ir-agent-chip, [data-testid="task-gate-row"] button',
        ),
      ].filter((el) => el.getClientRects().length > 0)
      const boxes = drawn.map((el) => ({
        name: el.getAttribute("aria-label") ?? el.textContent ?? "",
        ...el.getBoundingClientRect().toJSON(),
      }))
      const outside = boxes
        .filter((box) => box.left < 0 || box.right > innerWidth)
        .map((b) => b.name)
      const overlap = boxes
        .flatMap((a, i) => boxes.slice(i + 1).map((b) => [a, b] as const))
        .filter(([a, b]) => a.left < b.right - 0.5 && b.left < a.right - 0.5)
        .filter(([a, b]) => a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5)
        .map(([a, b]) => `${a.name} / ${b.name}`)
      return { outside, overlap, overflow: document.documentElement.scrollWidth - innerWidth }
    })
    expect(fit).toEqual({ outside: [], overlap: [], overflow: 0 })
    const title = page.locator('[data-testid="task-head"] .q-title')
    expect((await title.boundingBox())?.width).toBeGreaterThanOrEqual(80)
    await expect(page.getByRole("combobox", { name: "Level", exact: true })).toHaveCount(0)
    await expect(page.getByTestId("task-branch")).toHaveCount(0)
    await expect(page.getByTestId("task-head").getByTestId("task-gate-row")).toBeVisible()
    await page.screenshot({ path: test.info().outputPath(`header-${width}.png`) })
    await openNavigation(page)
    // An open task folds a narrow window's list into the task rail; its rows are in the expanded list.
    const expand = page.getByRole("button", { name: /^Expand the task list/ })
    if (await expand.isVisible()) await expand.click()
    const row = page.getByTestId("task-item").and(page.locator('[aria-current="page"]'))
    await expect(row).toHaveCount(1)
    await expect(row).toContainText("Usage-based billing")
    await row.click({ button: "right" })
    await page.getByRole("menuitem", { name: "Rename…", exact: true }).click()
    const rename = page.getByRole("dialog", { name: "Rename this task", exact: true })
    const longTitle =
      "Move billing webhooks onto the job queue so retries survive deploys and never charge a customer twice"
    await rename.getByRole("textbox", { name: "Name", exact: true }).fill(longTitle)
    await rename.getByRole("button", { name: "Save", exact: true }).click()
    await expect(rename).toHaveCount(0)
    await animationsSettled(page)
    const diagnostic = await actions.evaluate((root) => {
      const ancestors = (node: Element) => {
        const rows = []
        for (let at: Element | null = node; at && rows.length < 7; at = at.parentElement)
          rows.push({
            tag: at.tagName,
            classes: at.getAttribute("class"),
            testId: at.getAttribute("data-testid"),
            ariaCurrent: at.getAttribute("aria-current"),
            ariaHidden: at.getAttribute("aria-hidden"),
          })
        return rows
      }
      return {
        route: location.href,
        taskActionsInsideFrame: root.closest(".ir-task-frame") !== null,
        actionAncestors: ancestors(root),
        controls: [...root.querySelectorAll<HTMLElement>("button")]
          .filter((button) => button.getClientRects().length > 0)
          .map((button) => ({
            name: button.getAttribute("aria-label") ?? button.textContent?.trim(),
            height: button.getBoundingClientRect().height,
            computedHeight: getComputedStyle(button).height,
            computedMinHeight: getComputedStyle(button).minHeight,
            matchesWorkflowSizeRule: button.matches(".ir-task-frame .ir-task-actions button.q-btn"),
            ancestors: ancestors(button),
          })),
      }
    })
    await test.info().attach("header-after-rename-diagnostic.json", {
      body: JSON.stringify(diagnostic, null, 2),
      contentType: "application/json",
    })
    await expect(page).toHaveURL(/#\/task\/platform~demo(?:\/|$)/)
    await expect(page.getByTestId("task-view")).toHaveClass(/ir-task-frame/)
    await expect(title).toHaveAttribute("title", longTitle)
    await animationsSettled(page)
    const shown = await expectToolPlacement(page)
    const titleBox = await title.boundingBox()
    const agentBox = await chip.boundingBox()
    expect(
      titleBox &&
        agentBox &&
        Math.abs(titleBox.y + titleBox.height / 2 - agentBox.y - agentBox.height / 2) < 2,
    ).toBeTruthy()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    for (const name of [...shown, ...((await more(page).isVisible()) ? ["More"] : [])]) {
      const box = await actions.getByRole("button", { name, exact: true }).boundingBox()
      if (name === "Cost" || name === "Share") expect(box?.width).toBeGreaterThanOrEqual(28)
      else expect(box?.width).toBe(28)
      expect(box?.height, `${name} in ${page.url()}`).toBe(28)
      expect(box && box.x >= 0 && box.x + box.width <= width).toBeTruthy()
    }
    const files = await openFiles(page)
    await expect(files.getByTestId("card-branch")).toHaveText("feat/usage-billing")
    await expect(files.getByTestId("changes-card")).toBeVisible()
    await page.screenshot({ path: test.info().outputPath(`header-${width}-long-sidebar.png`) })
  })
}

test("Verify asks nothing in the header, Delete asks first, and More uses an icon", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openMoment(page, "verify-checking")
  // Verify is the agents' step: 13.0 retired Stop checking (Max, 7 November 2026), so the header
  // holds only task tools.
  await expect(page.getByTestId("task-head")).toBeVisible()
  await expect(page.getByTestId("stop-checking")).toHaveCount(0)
  await tooltipsSettled(page)
  await accessibleWithin(page, '[data-testid="task-head"]')
  await page.screenshot({ path: test.info().outputPath("verify-header.png") })
  const deleteButton = await openTaskAction(page, "Delete…")
  const dialog = page.getByRole("dialog", { name: /Delete “Usage-based billing”/ })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused()
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(dialog).toHaveCount(0)
  await expect(deleteButton).toBeFocused()
  // At less available space, the same tools move to More in their priority groups.
  // The header folds by its own measured room, which differs with the stage's decision beside the
  // tools (and no longer holds a Copy branch name icon): narrow until it folds.
  const actions = page.getByTestId("task-header-actions")
  let folded = 0
  for (let width = 1024; width >= 900 && folded === 0; width -= 25) {
    await page.setViewportSize({ width, height: 900 })
    await openNavigation(page)
    await animationsSettled(page)
    folded = Number(await actions.getAttribute("data-fold"))
  }
  expect(folded).toBeGreaterThan(0)
  await expectToolPlacement(page)
  await more(page).click()
  const menu = page.getByRole("menu")
  await expect(menu).toBeVisible()
  await expect(more(page).locator("svg")).toBeVisible()
  // Read the folded tools once the menu has finished fading in, not mid-fade.
  await animationsSettled(page)
  await accessibleWithin(page, '[role="menu"]')
  await page.keyboard.press("Escape")
  await expect(more(page)).toBeFocused()
})

test("phone More retains keyboard movement and Escape returns focus", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openMoment(page, "plan-approve")
  const touch = await more(page).boundingBox()
  expect(touch?.width).toBe(44)
  expect(touch?.height).toBe(44)
  for (const key of ["Enter", "Space"]) {
    await more(page).focus()
    await page.keyboard.press(key)
    await expect(page.getByRole("menu")).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(page.getByRole("menu")).toHaveCount(0)
    await expect(more(page)).toBeFocused()
  }
  await more(page).focus()
  await page.keyboard.press("ArrowDown")
  const items = page.getByRole("menu").getByRole("menuitem")
  await expect(items.first()).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(items.nth(1)).toBeFocused()
  await page.keyboard.press("ArrowUp")
  await expect(items.first()).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(more(page)).toBeFocused()
})

test("Copy branch name copies the branch Files shows", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await page.setViewportSize({ width: 1440, height: 900 })
  await openMoment(page, "plan-approve")
  const files = await openFiles(page)
  const shown = (await files.getByTestId("card-branch").textContent())?.trim()
  expect(shown).toBeTruthy()
  // The header has no direct Copy branch name; the document's Copy menu carries it with the branch.
  await page.getByTestId("copy-menu").click()
  await page.getByRole("menuitem", { name: /^Copy branch name/ }).click()
  await expect(page.getByText("Copied the branch name")).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(shown as string)
})
