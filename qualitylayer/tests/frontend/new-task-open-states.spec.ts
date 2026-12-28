// New task in a real browser, at both desktop widths in both themes: the card asks in the App Model's
// order (request, project, where the agent runs, factory, planner with its model and effort, branch), the hint
// names everything still missing, the project line is one 32 px line, and every list it opens is whole
// inside the window with no option wrapped.

import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"
import { accessibleWithin, animationsSettled, tooltipsSettled } from "./task-helpers.ts"

const WIDTHS = [1440, 1024]
const SCHEMES = ["light", "dark"] as const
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

async function open(page: Page, width: number, scheme: (typeof SCHEMES)[number]) {
  test.skip(test.info().project.name !== "desktop-light", "the spec sets its own width and theme")
  await page.setViewportSize({ width, height: width === 1440 ? 900 : 720 })
  await page.emulateMedia({ colorScheme: scheme })
  await page.goto("/app-demo/")
  await page.waitForSelector(
    '[data-testid="sidebar"]:visible, [data-testid="interaction-topbar"]:visible',
  )
  await tooltipsSettled(page)
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme))
    .toBe(scheme)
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

for (const width of WIDTHS) {
  for (const scheme of SCHEMES) {
    const where = `at ${width} px, ${scheme}`

    test(`New task asks in order and the hint names what is missing, ${where}`, async ({
      page,
    }) => {
      const card = await open(page, width, scheme)
      await animationsSettled(page)
      await page.evaluate(() => document.fonts.ready)
      const top = async (locator: ReturnType<typeof card.locator>) =>
        (await locator.first().boundingBox())?.y ?? Number.NaN
      const order = [
        await top(card.getByTestId("new-task-field")),
        await top(card.getByRole("combobox", { name: "Project / folder" })),
        await top(card.getByRole("radio", { name: "In the App" })),
        await top(card.getByRole("combobox", { name: "Choose factory" })),
        await top(card.getByRole("combobox", { name: "New task: agent" })),
        await top(card.getByRole("combobox", { name: "New task: planner" })),
        await top(card.getByRole("combobox", { name: "New task: effort" })),
        await top(card.getByRole("combobox", { name: "New task: branch" })),
        await top(card.getByTestId(/^permissions-/)),
        await top(card.getByRole("button", { name: "Start planning" })),
      ]
      expect(order.every(Number.isFinite)).toBe(true)
      expect([...order].sort((a, b) => a - b)).toEqual(order)
      // One project line at the control height, with Choose folder… beside it at the same height.
      const line = await card.locator(".q-project-trigger").boundingBox()
      const choose = await card.locator(".q-project-choose").boundingBox()
      expect(line?.height).toBe(32)
      expect(choose?.height).toBe(32)
      // Start planning keeps the right edge in every state (SETTINGS-01): it does not move when it is enabled.
      const start = card.getByRole("button", { name: "Start planning" })
      const before = (await start.boundingBox())?.x ?? Number.NaN
      const note = card.getByTestId("new-task-note")
      await expect(note).toHaveText("Describe the feature and choose a project to start.")
      await card.getByTestId("new-task-field").fill("Add rate limits to the public API")
      await expect(note).toHaveText("Choose a project to start.")
      const right = await card.boundingBox()
      expect(right && before > right.x + right.width / 2, "the button is on the right").toBe(true)
      await card.getByRole("radio", { name: "In my own agent" }).click()
      await expect(card.getByTestId("new-task-note")).toHaveCount(0)
      await card.getByTestId("new-task-field").fill("")
      await expect(card.getByTestId("new-task-note")).toHaveText("Describe the feature to start.")
    })

    test(`New task's project list, agent, model and effort lists are whole and one line per option, ${where}`, async ({
      page,
    }) => {
      const card = await open(page, width, scheme)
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

    test(`New task's card keeps its direct planner controls inside the window, ${where}`, async ({
      page,
    }) => {
      const card = await open(page, width, scheme)
      await expect(card.locator(".q-launch-options-fold")).toHaveCount(0)
      await expect(card.getByRole("combobox", { name: "New task: planner" })).toBeVisible()
      await expect(card.getByRole("combobox", { name: "New task: effort" })).toBeVisible()
      await expect(card).toBeInViewport({ ratio: 1 })
      const start = await card.getByRole("button", { name: "Start planning" }).boundingBox()
      expect((start?.y ?? 0) + (start?.height ?? 0)).toBeLessThanOrEqual(
        page.viewportSize()?.height ?? 0,
      )
      const wide = await card.evaluate((el) => el.scrollWidth > el.clientWidth + 1)
      expect(wide).toBe(false)
    })
  }
}

// The permissions and the models link out to Settings. The card must not stay over the page it opens: a click
// closes it first, and the request is kept for the next time the card opens.
for (const [link, route] of [
  ["Change agent permissions", /#\/settings\/agents$/],
  ["Model settings", /#\/settings\/models\/claude-code$/],
] as const) {
  test(`${link} in New task closes the card and opens Settings`, async ({ page }) => {
    const card = await open(page, 1440, "light")
    await card.getByTestId("new-task-field").fill("Add rate limits to the public API")
    const row = await card.getByTestId(/^permissions-/).boundingBox()
    expect(Math.round(row?.height ?? 0), "the permissions stay on one row").toBe(32)
    await card.getByRole("link", { name: link }).click()
    await expect(page.getByTestId("new-task")).toHaveCount(0)
    await expect(page).toHaveURL(route)
    await expect(page.getByTestId("settings")).toBeVisible()
    // The unfinished request is still there when the card opens again.
    await page.goBack()
    await page.getByTestId("new-task-button").click()
    await page.getByRole("menuitem", { name: /^Task/ }).click()
    await expect(page.getByTestId("new-task-field")).toHaveValue(
      "Add rate limits to the public API",
    )
  })
}
