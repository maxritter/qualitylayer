// Helpers the three-step browser specs share. A slice's own spec imports what it needs from here
// and never edits `fixtures.ts`; a new helper that more than one spec needs is added here.

import type { Locator, Page } from "@playwright/test"
import { axe, expect } from "./fixtures.ts"

/** Axe over one part of the page, for a check about that part and not about the page around it. */
export async function accessibleWithin(page: Page, selector: string): Promise<void> {
  const results = await axe(page).include(selector).analyze()
  expect(results.violations).toEqual([])
}

/** A tooltip that has closed may still fade out; axe reads its colours mid-fade, so wait for it to go. */
export async function tooltipsSettled(page: Page): Promise<void> {
  await page.mouse.move(0, 0)
  await page.waitForFunction(
    () => document.querySelectorAll('[data-slot="tooltip-content"][data-closed]').length === 0,
  )
}

/** The demo task's id on the demo address (`#/task/demo`). */
export const TASK_DEMO = "demo"

/** The three steps in order, as the track names them. */
export const TASK_STEP_NAMES = ["Plan", "Implement", "Verify"]

/** Open the demo task at one of the App Model's moments (`?moment=<id>`). */
export async function openMoment(
  page: Page,
  moment: string,
  file?: string,
  /** More of the address's query, e.g. `tasks=all`. */
  query?: string,
): Promise<void> {
  await page.goto(
    `/app-demo/?moment=${moment}${query === undefined ? "" : `&${query}`}#/task/${TASK_DEMO}${file === undefined ? "" : `/${encodeURIComponent(file)}`}`,
  )
  await expect(page.getByTestId("task-view")).toBeVisible()
}

/**
 * Open the demo task at a moment where the approved Plan waits for its build, and press the Agent tab's
 * Start the build: the choice of how to build opens, as it does for the person.
 */
export async function openStartChoice(page: Page, moment: string): Promise<void> {
  await openMoment(page, moment)
  await page.getByRole("button", { name: "Start the build", exact: true }).click()
  await expect(page.getByTestId("implement-start")).toBeVisible()
}

/** The task's steps as the shell draws them: a navigation row whose current step carries `aria-current="step"`. */
export const stepTrack = (page: Page): Locator =>
  page.getByRole("navigation", { name: /task.s steps/i })

/** One step's control in the track. */
export const stepTab = (page: Page, name: RegExp | string): Locator =>
  stepTrack(page).getByRole("button", { name })

/** Whether the step is the one in view. */
export async function stepIsCurrent(tab: Locator): Promise<boolean> {
  return (await tab.getAttribute("aria-current")) === "step"
}

/** Open a step from the track; on a phone the page's sticky head can cover it, so it is pressed by key. */
export async function goToStep(page: Page, name: RegExp): Promise<void> {
  const tab = stepTab(page, name)
  if (!(await stepIsCurrent(tab))) {
    await tab.focus()
    await page.keyboard.press("Enter")
    await expect.poll(() => stepIsCurrent(tab)).toBe(true)
  }
}

/** The steps' names in order, without the marks and counts that sit in their buttons. */
export async function trackNames(page: Page): Promise<string[]> {
  return stepTrack(page).locator(".tb-step-name").allInnerTexts()
}

/** The task's first row: its name, what it asks, what is known, the decision and the More menu. */
export const taskRow = (page: Page): Locator => page.getByTestId("task-head")

/** What the task asks of the person, beside its name. */
export const taskAsk = (page: Page): Locator => page.getByTestId("task-ask")

/** Task overflow is distinct from the active agent's More menu. */
export const taskMore = (page: Page): Locator => page.getByTestId("task-more")

/** Pick a row of the task's More menu; return the button that takes the focus back. */
export async function openTaskAction(page: Page, name: string | RegExp): Promise<Locator> {
  const more = taskMore(page)
  await more.click()
  await page.getByRole("menu").getByRole("menuitem", { name }).click()
  return more
}

/** Open what the task cost. */
export async function openCost(page: Page): Promise<void> {
  await openTaskAction(page, /^What it cost/)
}

/** One way to copy the page that is open, from Copy as in the More menu. */
export async function copyAs(page: Page, name: string | RegExp): Promise<void> {
  await taskMore(page).click()
  await page.getByTestId("copy-menu").click()
  await page.getByRole("menuitem", { name }).click()
}

/** One choice of the open code's View menu. */
export async function pickCodeView(page: Page, name: string | RegExp): Promise<void> {
  await page.getByTestId("code-view").click()
  await page.locator(".rw-view-menu [role^=menuitem]").filter({ hasText: name }).click()
}

/** Open the right sidebar on its Files tab, in the phone sheet or beside the page. */
export async function openFiles(page: Page): Promise<Locator> {
  const sidebar = page.getByTestId("right-sidebar")
  if (!(await sidebar.isVisible())) {
    await page.getByTestId("sidebar-button").click()
  }
  await expect(sidebar).toBeVisible()
  const files = sidebar.getByRole("tab", { name: /^Files/ })
  if ((await files.getAttribute("aria-selected")) !== "true") await files.click()
  return sidebar.getByTestId("files-tab")
}

/** The width the right sidebar opens at (320 to 760), set before the page loads as the App stores it. */
export async function railWidthAt(page: Page, width: number): Promise<void> {
  await page.addInitScript((value) => {
    if (window === window.top)
      localStorage.setItem("qualitylayer-terminal-layout", JSON.stringify({ width: value }))
  }, width)
}

/** The sidebar is as wide as asked, so a check at a width is not a check at the default. */
export async function expectRailWidth(page: Page, width: number): Promise<void> {
  await expect
    .poll(async () => (await page.getByTestId("right-sidebar").boundingBox())?.width ?? 0)
    .toBeGreaterThanOrEqual(width - 2)
  const box = await page.getByTestId("right-sidebar").boundingBox()
  expect(box?.width ?? 0).toBeLessThanOrEqual(width + 2)
}

/**
 * What a card in the sidebar gets wrong at its width: a label that wraps (a leaf of text taller than
 * one line, so a word broke), an element outside the card's box, and a card that scrolls sideways.
 */
export async function cardFlaws(
  page: Page,
  selector: string,
): Promise<{ wrapped: string[]; outside: string[]; scrolls: boolean }> {
  return page.evaluate((sel) => {
    const card = document.querySelector(sel)
    if (card === null) return { wrapped: ["missing"], outside: [], scrolls: false }
    const frame = card.getBoundingClientRect()
    const all = [...card.querySelectorAll<HTMLElement>("*")].filter(
      (el) => el.getBoundingClientRect().width > 0,
    )
    const wrapped = all
      .filter((el) => el.children.length === 0 && (el.textContent ?? "").trim() !== "")
      .filter((el) => {
        const style = getComputedStyle(el)
        const line = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.3
        return el.getBoundingClientRect().height > line * 1.4
      })
      .map((el) => `wraps: ${el.textContent}`)
    const outside = all
      .filter((el) => {
        const box = el.getBoundingClientRect()
        return box.left < frame.left - 1 || box.right > frame.right + 1
      })
      .map((el) => `outside: ${el.className || el.tagName}`)
    return { wrapped, outside, scrolls: card.scrollWidth > card.clientWidth + 1 }
  }, selector)
}

/** A jump marks its section and fades the mark; axe reads the colours mid-fade, so wait for it to end. */
export async function animationsSettled(page: Page): Promise<void> {
  // A moment for the marks a jump or a mounting bar starts, then until none that ends is running.
  await page.waitForTimeout(300)
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (animation) =>
          animation.playState !== "running" ||
          animation.effect?.getComputedTiming().iterations === Infinity,
      ),
  )
}
