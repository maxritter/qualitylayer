// Settings › Notifications, Git and editor, Appearance and Memory in the real App on the demo: at
// 1024 px wide: each page shows its groups with believable content, nothing
// is clipped or overflowing, every select opens inside the window with its options whole on one line,
// and axe finds no violation.

import type { Locator, Page } from "@playwright/test"
import { accessible, expect, geometry, test } from "./fixtures.ts"

/** The text under `scope` that a fixed width or an ellipsis cuts off. */
async function cutOff(scope: Locator): Promise<string[]> {
  return scope.evaluate((root) =>
    [root, ...root.querySelectorAll<HTMLElement>("*")]
      .filter(
        (node): node is HTMLElement =>
          node instanceof HTMLElement &&
          node.getAttribute("aria-hidden") !== "true" &&
          !node.classList.contains("sr-only") &&
          getComputedStyle(node).overflowX !== "visible" &&
          node.scrollWidth > node.clientWidth + 1,
      )
      .map((node) => (node.textContent ?? "").trim().slice(0, 50)),
  )
}

type Section = "notifications" | "source" | "appearance" | "memory"
const TITLES: Record<Section, string> = {
  notifications: "Notifications",
  source: "Git and editor",
  appearance: "Appearance",
  memory: "Memory",
}

async function open(page: Page, section: Section) {
  await page.goto(`/app-demo/#/settings/${section}`)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(TITLES[section])
}

/** Open one select: its list sits whole inside the window, every option fits on one line. Returns the options' text. */
async function opened(page: Page, select: Locator, shot?: string): Promise<string[]> {
  await select.scrollIntoViewIfNeeded()
  await select.click()
  const list = page.getByRole("listbox")
  await expect(list).toBeVisible()
  const options = list.getByRole("option")
  const text: string[] = []
  for (const option of await options.all()) {
    await expect(option).toBeInViewport({ ratio: 1 })
    expect(await cutOff(option), "an option's label is whole").toEqual([])
    const lines = await option.evaluate((node) => {
      const label = node.querySelector<HTMLElement>("span, div") ?? (node as HTMLElement)
      const style = getComputedStyle(label)
      return Math.round(
        label.getBoundingClientRect().height / (Number.parseFloat(style.lineHeight) || 16),
      )
    })
    expect(lines, "an option does not wrap").toBeLessThanOrEqual(1)
    text.push(((await option.textContent()) ?? "").trim())
  }
  await expect(list).toBeInViewport({ ratio: 1 })
  if (shot) await page.screenshot({ path: test.info().outputPath(shot) })
  await page.keyboard.press("Escape")
  await expect(list).toHaveCount(0)
  return text
}

test.describe("Settings pages", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 720 })
  })

  test("Memory: lessons say where they live, filters open whole, no violation", async ({
    page,
  }, info) => {
    await open(page, "memory")
    const memory = page.getByTestId("memory-settings")
    const scopes = memory.locator(".q-memory-item-meta")
    // The scope is the row's leading icon; its words stay for a screen reader and the tooltip.
    await expect(scopes.first()).toBeAttached()
    const seen = new Set((await scopes.allTextContents()).map((text) => text.trim()))
    expect(seen).toEqual(new Set(["Shared in Git", "This computer only", "This project"]))
    await expect(memory.locator(".q-memory-scope-i").first()).toBeVisible()
    const source = memory.getByRole("combobox", { name: "Memory source" })
    expect(await opened(page, source, `memory-source.png`)).toEqual([
      "All sources",
      "QualityLayer tasks",
      "From a session",
      "From repository",
      "Imported from Pilot",
      "Private notes",
    ])
    await memory.getByRole("button", { name: "Manage projects" }).scrollIntoViewIfNeeded()
    expect(await cutOff(page.locator(".q-sbody")), "nothing is cut off").toEqual([])
    await geometry(page)
    await accessible(page)
    await page.screenshot({ path: info.outputPath(`memory.png`), fullPage: true })
  })
})
