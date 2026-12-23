import { expect, openNavigation, test } from "./fixtures.ts"
import { accessibleWithin, openMoment, tooltipsSettled } from "./task-helpers.ts"

for (const navWidth of [232, 320]) {
  for (const theme of ["light", "dark"] as const) {
    test(`sidebar stage and activity fit ${navWidth}px rows in ${theme}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.emulateMedia({ colorScheme: theme })
      await page.addInitScript(
        // A drawn page's frame has no storage: only the App keeps the width.
        (width) => {
          if (window === window.top) localStorage.setItem("qualitylayer-nav-width", String(width))
        },
        navWidth,
      )
      await openMoment(page, "verify")
      await openNavigation(page)
      const sidebar = page.getByTestId("sidebar")
      await expect
        .poll(async () => Math.round((await sidebar.boundingBox())?.width ?? 0))
        .toBe(navWidth)
      const trigger = sidebar.getByRole("button", { name: "View options", exact: true })
      for (const density of ["Detailed", "Two lines", "One line"]) {
        await trigger.click()
        const menu = page.getByTestId("view-menu")
        await menu.getByRole("radio", { name: density, exact: true }).click()
        await page.keyboard.press("Escape")
        await expect(menu).toHaveCount(0)
        const rows = sidebar.getByTestId("task-item")
        await expect(rows.first()).toBeVisible()
        // A detailed row says the step as its step mark; the step word stays on the other densities.
        const stages = rows.getByTestId(
          density === "Detailed" ? "task-item-step" : "task-item-stage",
        )
        await expect(stages.first()).toBeVisible()
        expect(
          // The step mark's turning ring sits one pixel outside its box, so a mark is checked against
          // its row; the step word is checked against its own width.
          await stages.evaluateAll((elements) =>
            elements.every((e) => {
              const row = e.closest('[data-testid="task-item"]')?.getBoundingClientRect()
              const box = e.getBoundingClientRect()
              return e.matches('[data-testid="task-item-step"]')
                ? row !== undefined && box.left >= row.left && box.right <= row.right
                : e.scrollWidth <= e.clientWidth
            }),
          ),
        ).toBe(true)
        await expect(rows.first()).toHaveAccessibleName(/Last changed/)
        if (density === "One line") {
          await rows.first().focus()
          await page.keyboard.press("Tab")
          await tooltipsSettled(page)
          await expect(page.getByRole("tooltip")).toBeVisible()
          await expect(page.getByRole("tooltip")).toContainText("Last changed")
          await page.keyboard.press("Escape")
          await expect(page.getByRole("tooltip")).toHaveCount(0)
        } else {
          await expect(rows.first().getByTestId("task-item-age")).toBeVisible()
        }
        await page.screenshot({
          path: info.outputPath(`sidebar-${navWidth}-${theme}-${density}.png`),
          animations: "disabled",
        })
      }
      await trigger.click()
      const menu = page.getByTestId("view-menu")
      await menu.getByRole("combobox", { name: "Last activity" }).click()
      await page.getByRole("option", { name: "Last 24 hours", exact: true }).click()
      await expect(sidebar.getByTestId("filter-note")).toContainText("Last 24 hours")
      await menu.getByRole("button", { name: "Reset filters", exact: true }).click()
      await expect(menu.getByRole("combobox", { name: "Last activity" })).toContainText("Any time")
      await accessibleWithin(page, '[data-testid="view-menu"]')
      await openMoment(page, "impl-stopped")
      await openNavigation(page)
      const stopped = sidebar.locator('[data-testid="task-item"][data-state="stopped"]')
      await expect(stopped.first()).toBeVisible()
      for (const density of ["Detailed", "Two lines", "One line"]) {
        await trigger.click()
        await page
          .getByTestId("view-menu")
          .getByRole("radio", { name: density, exact: true })
          .click()
        await page.keyboard.press("Escape")
        await expect(stopped.first()).toHaveAccessibleName(/Continue.*Last changed/)
        await stopped.first().scrollIntoViewIfNeeded()
        await expect(stopped.first()).toBeInViewport()
        // The row's line says the step, then the state ("Implement · Stopped · Continue"; a detailed row says it
        // as "Claude Code stopped · Continue"). At 232 px it ends in an ellipsis, as every row's text does: the
        // accessible name asserted above and the tooltip carry the whole state. From 320 px it fits whole.
        if (density !== "One line") {
          const status = stopped.first().locator(".row-status")
          await expect(status).toContainText(/stopped/i)
          if (navWidth >= 320) {
            await expect(status).toContainText("Continue")
            expect(await status.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
          }
        }
        await page.screenshot({
          path: info.outputPath(`stopped-${navWidth}-${theme}-${density}.png`),
          animations: "disabled",
        })
      }
    })
  }
}

for (const width of [1440, 1024]) {
  for (const theme of ["light", "dark"] as const) {
    test(`project view stays beside live results at ${width} in ${theme}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 720 })
      await page.emulateMedia({ colorScheme: theme })
      await openMoment(page, "verify")
      await openNavigation(page)
      // An open task folds a narrow window's list into the task rail; View options is in the list.
      const expand = page.getByRole("button", { name: /^Expand the task list/ })
      if (await expand.isVisible()) await expand.click()
      const sidebar = page.getByTestId("sidebar")
      const trigger = sidebar.getByRole("button", { name: "View options", exact: true })
      await trigger.click()
      const menu = page.getByTestId("view-menu")
      await expect(menu).toBeVisible()
      await expect
        .poll(async () => {
          const list = await sidebar.boundingBox()
          const panel = await menu.boundingBox()
          return (
            list !== null &&
            panel !== null &&
            panel.x >= list.x + list.width + 4 &&
            panel.x + panel.width <= width - 4 &&
            panel.y >= 4 &&
            panel.y + panel.height <= (width === 1440 ? 900 : 720) - 4
          )
        })
        .toBe(true)
      const before = await sidebar.getByTestId("task-item").allTextContents()
      await menu.getByRole("radio", { name: /^What needs you/ }).click()
      await expect(menu).toBeVisible()
      await expect(menu.getByRole("radio", { name: /^What needs you/ })).toHaveAttribute(
        "aria-checked",
        "true",
      )
      await expect
        .poll(() => sidebar.getByTestId("task-item").allTextContents())
        .not.toEqual(before)
      await page.keyboard.down("ArrowDown")
      await expect(menu.getByRole("radio", { name: /^Running/ })).toBeChecked()
      await page.keyboard.up("ArrowDown")
      await menu.getByRole("combobox", { name: "Agent" }).click()
      await page.getByRole("option", { name: "Codex", exact: true }).click()
      await expect(menu).toBeVisible()
      await expect(menu.getByRole("combobox", { name: "Agent" })).toContainText("Codex")
      await menu.getByRole("button", { name: "Reset filters" }).click()
      await expect(menu.getByRole("radio", { name: /^All open/ })).toHaveAttribute(
        "aria-checked",
        "true",
      )
      await expect(
        menu.getByRole("button", { name: "Reset filters", includeHidden: true }),
      ).toBeHidden()
      await menu.getByRole("radio", { name: "Status", exact: true }).click()
      await expect(sidebar.getByTestId("group-you")).toBeVisible()
      await expect(
        menu.getByRole("button", { name: "Fold all projects", exact: true }),
      ).toHaveCount(0)
      await menu.getByRole("radio", { name: "Project", exact: true }).click()
      await menu.getByRole("radio", { name: "One line", exact: true }).click()
      await expect(sidebar.getByTestId("task-item-sub")).toHaveCount(0)
      await menu.getByRole("button", { name: "Fold all projects", exact: true }).click()
      await expect(sidebar.getByTestId("task-item")).toHaveCount(1)
      await expect(sidebar.getByTestId("task-item")).toContainText("Usage-based billing")
      await menu.getByRole("button", { name: "Unfold all projects", exact: true }).click()
      await expect(sidebar.getByTestId("task-item").first()).toBeVisible()
      await menu.getByText("Keyboard shortcuts", { exact: true }).click()
      await expect(menu.locator(".vm-keys .vm-hint")).toBeVisible()
      await expect
        .poll(async () => {
          const panel = await menu.boundingBox()
          return (
            panel !== null &&
            panel.y >= 4 &&
            panel.y + panel.height <= (width === 1440 ? 900 : 720) - 4
          )
        })
        .toBe(true)
      await accessibleWithin(page, '[data-testid="view-menu"]')
      await page.screenshot({ path: info.outputPath(`project-filters-${width}-${theme}.png`) })
      await page.keyboard.press("Escape")
      await expect(menu).toHaveCount(0)
      await expect(trigger).toBeFocused()
      await trigger.click()
      await menu.getByRole("button", { name: "Close view options" }).click()
      await expect(menu).toHaveCount(0)
      await trigger.click()
      await sidebar.getByRole("heading", { name: "Projects", exact: true }).click()
      await expect(menu).toHaveCount(0)
    })
  }
}

test("the View menu's Agent filter scopes Home, and Any brings everything back", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop-light", "one pass is enough")
  await page.goto("/app-demo/")
  const home = page.getByTestId("home")
  await expect(home).toBeVisible()
  const homeRows = () => home.locator(".hf-task .hf-title").allTextContents()
  const chooseAgent = async (name: string) => {
    await page.getByRole("button", { name: "View options", exact: true }).click()
    await page.getByTestId("view-menu").getByRole("combobox", { name: "Agent" }).click()
    await page.getByRole("option", { name, exact: true }).click()
    await page.keyboard.press("Escape")
    await page.keyboard.press("Escape")
  }
  const all = await homeRows()
  expect(all).toContain("Usage-based billing")
  await chooseAgent("Codex")
  const codex = await homeRows()
  expect(codex.length).toBeLessThan(all.length)
  expect(codex).not.toContain("Usage-based billing")
  await chooseAgent("Any")
  expect(await homeRows()).toEqual(all)
})
