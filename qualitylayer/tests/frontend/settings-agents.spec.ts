// Settings › Workflow and Agents in the real App on the demo, at 1440 and 1024 px wide in both
// themes: nothing clips, every menu, list and sheet opens fully on screen (the menus of the bottom
// rows open upward), keyboard works, and axe finds nothing in the page or with a menu open.

import type { Locator, Page } from "@playwright/test"
import { accessible, expect, geometry, test } from "./fixtures.ts"

async function open(page: Page, route: string) {
  await page.setViewportSize({ width: 1024, height: 720 })
  await page.goto(`/app-demo/#/settings/${route}`)
  await expect(page.getByTestId("settings")).toBeVisible()
}

/** No label inside the scope is cut off by its box or runs past the scope's edge. */
async function nothingClips(scope: Locator) {
  const clipped = await scope.evaluate((root) => {
    const edge = root.getBoundingClientRect()
    const found: string[] = []
    for (const el of root.querySelectorAll<HTMLElement>("*")) {
      if (el.closest(".sr-only") || el.children.length > 0) continue
      const text = el.textContent?.trim() ?? ""
      const box = el.getBoundingClientRect()
      if (text === "" || box.width === 0) continue
      const own = getComputedStyle(el)
      const cut = own.overflow !== "visible" && el.scrollWidth > el.clientWidth + 1
      const outside = box.right > edge.right + 1 || box.left < edge.left - 1
      if (cut || outside) found.push(text)
    }
    return found
  })
  expect(clipped, "labels that are cut off or run outside their group").toEqual([])
}

/** The open menu or list sits wholly inside the window. */
async function onScreen(popup: Locator) {
  await expect(popup).toBeVisible()
  await expect(popup).toBeInViewport({ ratio: 1 })
}

test.describe("Settings, Agents and Models", () => {
  test("Agents: in a short window the menus of the bottom rows still open whole, upward when the room below is short", async ({
    page,
  }) => {
    await open(page, "agents")
    await page.setViewportSize({ width: 1024, height: 460 })
    for (const name of ["Grok", "Antigravity", "GitHub Copilot"]) {
      const button = page.getByRole("button", { name: `More for ${name}`, exact: true })
      await button.scrollIntoViewIfNeeded()
      await button.click()
      const menu = page.getByRole("menu")
      await onScreen(menu)
      await expect(menu.getByRole("menuitem", { name: "Repair skill and hooks" })).toBeInViewport()
      await page.keyboard.press("Escape")
      await expect(menu).toHaveCount(0)
    }
  })

  test("Agents: Edit launch opens on screen, its mode list too, and Save keeps what changed", async ({
    page,
  }) => {
    await open(page, "agents")
    const more = page.getByRole("button", { name: "More for Codex", exact: true })
    await more.scrollIntoViewIfNeeded()
    await more.click()
    await page.getByRole("menuitem", { name: "Edit launch…" }).click()
    const sheet = page.getByRole("dialog", { name: "Codex launch settings" })
    await onScreen(sheet)
    await nothingClips(sheet)
    await expect(sheet.getByLabel("Command")).toBeFocused()
    await sheet.getByLabel("Command").fill("/opt/tools/codex")
    await sheet.getByLabel("Extra arguments").fill('--add-dir "~/my code"')
    const mode = sheet.getByRole("combobox", { name: "Default permission mode for Codex" })
    await mode.click()
    const list = page.getByRole("listbox")
    await onScreen(list)
    await expect(list.getByRole("option")).toHaveText([
      "Agent settings",
      "On request",
      "Ask first",
      "Auto review",
      // A saved Full access is a default since 3 November (tests/ui/settings-agents.test.tsx).
      "Full access",
    ])
    await list.getByRole("option", { name: "Ask first" }).click()
    await accessible(page)
    await sheet.getByRole("button", { name: "Save" }).click()
    await expect(sheet).toHaveCount(0)
    await page.reload()
    await page.getByRole("button", { name: "More for Codex", exact: true }).click()
    await page.getByRole("menuitem", { name: "Edit launch…" }).click()
    const again = page.getByRole("dialog", { name: "Codex launch settings" })
    await expect(again.getByLabel("Command")).toHaveValue("/opt/tools/codex")
    await expect(again.getByLabel("Extra arguments")).toHaveValue('--add-dir "~/my code"')
    await expect(
      again.getByRole("combobox", { name: "Default permission mode for Codex" }),
    ).toContainText("Ask first")
    await page.keyboard.press("Escape")
    await expect(again).toHaveCount(0)
  })

  test("Models: the agent row opens Models, whose list shows the marks, adds one through the field, and removes it", async ({
    page,
  }) => {
    await open(page, "agents")
    const more = page.getByRole("button", { name: "More for OpenCode", exact: true })
    await more.scrollIntoViewIfNeeded()
    await more.click()
    // Models is the row's own button, not an item of its ⋯ menu.
    const menu = page.getByRole("menu")
    await onScreen(menu)
    await expect(menu.getByRole("menuitem", { name: "Models", exact: true })).toHaveCount(0)
    await page.keyboard.press("Escape")
    await expect(menu).toHaveCount(0)
    await page.getByRole("button", { name: "Models for OpenCode", exact: true }).click()
    await expect(page).toHaveURL(/#\/settings\/models\/opencode$/)
    const sheet = page.getByTestId("models-list")
    const catalog = sheet.getByRole("button", { name: /^OpenCode models/ })
    await expect(catalog).toHaveAttribute("aria-expanded", "false")
    const search = sheet.getByRole("searchbox", { name: "Search OpenCode models" })
    await expect(search).toBeHidden()
    await catalog.press("Enter")
    await expect(catalog).toHaveAttribute("aria-expanded", "true")
    await search.fill("no-matching-model-id")
    await expect(sheet.getByText("No model matches “no-matching-model-id”.")).toBeVisible()
    await search.clear()
    await sheet.getByRole("button", { name: /Show all .* models/ }).click()
    await sheet.scrollIntoViewIfNeeded()
    await nothingClips(page.getByTestId("models"))
    const list = sheet.getByRole("list", { name: "OpenCode models" })
    // Six built-in models and two models reported by the connected providers.
    await expect(list.getByRole("listitem")).toHaveCount(8)
    await expect(list.getByRole("img", { name: "Built in" })).toHaveCount(6)
    await expect(list.getByRole("img", { name: "Reported by OpenCode" })).toHaveCount(2)
    await expect(list).not.toContainText("Agent’s settings")
    await sheet.getByRole("button", { name: "Add a model…" }).click()
    const form = sheet.getByRole("form", { name: "Add a model" })
    await form.getByLabel("Model id").fill("my-gateway/custom-model-1")
    await accessible(page)
    await form.getByRole("button", { name: "Add model" }).click()
    await expect(list.getByRole("img", { name: "Added by you" })).toHaveCount(1)
    await expect(list).toContainText("my-gateway/custom-model-1")
    await onScreen(sheet)
    await list.getByRole("button", { name: "Remove my-gateway/custom-model-1" }).click()
    await expect(list).not.toContainText("my-gateway/custom-model-1")
    await expect(list.getByRole("listitem")).toHaveCount(8)
    await geometry(page)
  })
})
