import { openFact } from "../helpers/task-facts.ts"
import { expect, test } from "./fixtures.ts"

test("the actual Verify review screen keeps its name, switch and Open in card in the row in a 700px panel", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme })
    await page.goto("/app-demo/?moment=verify#/task/demo")
    await expect
      .poll(() => page.locator("html").evaluate((node) => node.classList.contains("dark")))
      .toBe(theme === "dark")
    const review = page.locator('[data-testid="step-page"][data-step="verify"]')
    await expect(review.getByRole("heading", { name: "Verify", exact: true })).toBeVisible()
    // The second theme keeps the page, and with it the opened fact.
    const screens = page.getByTestId("fact-panel")
    if (!(await screens.isVisible())) await openFact(page, "stop-screens")
    await expect(screens).toBeVisible()
    await screens.evaluate((node) => {
      node.style.width = "700px"
      node.style.maxWidth = "700px"
    })
    const bar = screens.locator(".gal-fig-head").first()
    await expect(bar).toBeVisible()
    // The row for both pictures: the name on one line, every
    // control inside the row, nothing scrolling sideways.
    const layoutOf = () =>
      bar.evaluate((node) => {
        // Several screens are tabs, and the shown one's tab is its name.
        const name =
          node.querySelector(".gal-tab-label") ??
          node
            .closest('[data-testid="gallery-tabs"]')
            ?.querySelector('[role="tab"][aria-selected="true"] .gal-tab-label')
        if (!name) throw new Error("The screen's row has no name")
        const text = document.createRange()
        text.selectNodeContents(name)
        const frame = node.getBoundingClientRect()
        return {
          nameLines: new Set([...text.getClientRects()].map((box) => Math.round(box.top))).size,
          controlsInside: [...node.querySelectorAll("button, [role=radio]")].every((control) => {
            const box = control.getBoundingClientRect()
            return box.width > 0 && box.left >= frame.left && box.right <= frame.right + 1
          }),
          overflow: node.scrollWidth > node.clientWidth + 1,
        }
      })
    const fits = { nameLines: 1, controlsInside: true, overflow: false }
    const panel = screens.getByTestId("screen-compare")
    // What was built shows first; a side chosen on the first pass is kept, so the dark pass chooses After.
    const after = screens.getByRole("radio", { name: "After" })
    if (theme === "dark") await after.click()
    await expect(after).toBeChecked()
    await expect(panel.getByRole("img", { name: /^Built / }).first()).toBeVisible()
    expect(await layoutOf()).toEqual(fits)
    await bar.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath(`review-screen-built-${theme}.png`) })
    await screens.getByRole("radio", { name: "Before" }).click()
    await expect(panel.getByTestId("artifact-preview")).toBeVisible()
    const open = bar.getByRole("button", { name: /in card$/ })
    await expect(open).toBeEnabled()
    expect(await layoutOf()).toEqual(fits)
    await page.screenshot({ path: info.outputPath(`review-screen-designed-${theme}.png`) })
    await open.click()
    // The first Escape closes the card alone: the screens it came from stay open.
    const card = page.getByTestId("artifact-preview-overlay")
    await expect(card).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(card).toHaveCount(0)
    await expect(screens).toBeVisible()
  }
})
