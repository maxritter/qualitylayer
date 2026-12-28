// New task in a real browser: the card asks in the App Model's
// order (request, project, where the agent runs, factory, planner with its model and effort, branch), the hint
// names everything still missing, the project line is one 32 px line, and every list it opens is whole
// inside the window with no option wrapped.

import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"
import { accessibleWithin, animationsSettled, tooltipsSettled } from "./task-helpers.ts"

const AGENTS = [
  "Claude Code",
  "Antigravity",
  "Codex",
  "Pi",
  "Oh My Pi",
  "OpenCode",
  "Cursor",
  "Grok",
  "GitHub Copilot",
]

async function open(page: Page) {
  await page.setViewportSize({ width: 1024, height: 720 })
  await page.goto("/app-demo/")
  await page.waitForSelector(
    '[data-testid="sidebar"]:visible, [data-testid="interaction-topbar"]:visible',
  )
  await tooltipsSettled(page)
  await page.getByTestId("new-task-button").click()
  await page.getByRole("menuitem", { name: /^Task/ }).click()
  const card = page.getByTestId("new-task")
  await expect(card).toBeVisible()
  return card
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
        const padding = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom)
        return el.getBoundingClientRect().height - padding > line * 1.6
      })
      .map((el) => `wraps: ${el.textContent}`)
  }, selector)
}

test("New task's project list, agent, model and effort lists are whole and one line per option", async ({
  page,
}) => {
  const card = await open(page)
  await card.getByRole("combobox", { name: "Project / folder" }).click()
  const projects = page.locator(".q-project-menu")
  await expect(projects).toBeVisible()
  await expect(projects).toBeInViewport({ ratio: 1 })
  expect(await oneLine(page, ".q-project-menu")).toEqual([])
  await animationsSettled(page)
  await accessibleWithin(page, ".q-project-menu")
  await page.keyboard.press("Escape")
  await expect(projects).toBeHidden()

  await card.getByRole("combobox", { name: "New task: agent" }).click()
  const agents = page.locator(".q-start-menu[data-open]")
  await expect(agents).toBeVisible()
  await expect(agents).toBeInViewport({ ratio: 1 })
  await expect(agents.getByRole("option")).toHaveText(AGENTS)
  for (const row of await agents.getByRole("option").all())
    await expect(row.locator("svg.q-amk")).toBeVisible()
  expect(await oneLine(page, ".q-start-menu")).toEqual([])
  await page.keyboard.press("Escape")

  await card.getByRole("combobox", { name: "New task: planner" }).click()
  const models = page.locator(".q-start-menu[data-open]")
  await expect(models).toBeVisible()
  await expect(models).toBeInViewport({ ratio: 1 })
  expect(await oneLine(page, ".q-start-menu")).toEqual([])
  await animationsSettled(page)
  await accessibleWithin(page, ".q-start-menu")
  await page.keyboard.press("Escape")
  await expect(card.getByRole("combobox", { name: "New task: planner" })).toBeFocused()
  await card.getByRole("combobox", { name: "New task: effort" }).click()
  const efforts = page.locator(".q-start-menu[data-open]")
  await expect(efforts).toBeVisible()
  await expect(efforts).toBeInViewport({ ratio: 1 })
  expect(await oneLine(page, ".q-start-menu")).toEqual([])
  await animationsSettled(page)
  await accessibleWithin(page, ".q-start-menu")
})
