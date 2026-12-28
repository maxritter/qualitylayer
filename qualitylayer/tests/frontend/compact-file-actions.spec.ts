import { expect, geometry, test } from "./fixtures.ts"
import { accessibleWithin, openFiles, openMoment } from "./task-helpers.ts"

for (const [width, label] of [
  [200, "Bug / idea"],
  [259, "Bug / idea"],
  [260, "Report bug / idea"],
] as const)
  test(`report labels match the approved ${width}px sidebar width`, async ({ page }, info) => {
    await page.addInitScript(
      (value) => localStorage.setItem("qualitylayer-nav-width", String(value)),
      width,
    )
    await page.goto("/app-demo/#/home")
    const show = page.getByRole("button", { name: /^(Show|Expand) the task list/ })
    if (await show.isVisible()) await show.click()
    const sidebar = page.getByTestId("sidebar")
    await expect(sidebar).toBeVisible()
    expect(await sidebar.evaluate((element) => element.getBoundingClientRect().width)).toBe(width)
    const report = sidebar.getByTestId("feedback-button")
    await expect(report.getByText(label, { exact: true })).toBeVisible()
    await expect(report.locator("svg")).toBeVisible()
    const bounds = await report.evaluate((button) => {
      const row = button.closest(".q-footrow")?.getBoundingClientRect()
      const control = button.getBoundingClientRect()
      return { right: control.right, rowRight: row?.right ?? 0 }
    })
    expect(bounds.right).toBeLessThanOrEqual(bounds.rowRight)
    await page.screenshot({ path: info.outputPath("report-threshold.png") })
  })

test("compact document actions fit their row and remain keyboard reachable", async ({ page }) => {
  await openMoment(page, "plan-approve", "01-plan.md")
  const files = await openFiles(page)
  const row = files.locator('[data-file="01-plan.md"]')
  const document = row.getByRole("button", { name: /Plan 01-plan.md/ })
  await expect(document).toHaveAttribute("title", /\/01-plan\.md$/)
  await expect(row.locator(".ir-file-path")).toHaveCount(0)
  const copy = row.getByRole("button", { name: "Copy path", exact: true })
  const open = row.getByRole("button", { name: "Open file", exact: true })
  const folder = row.getByRole("button", { name: /Show in (Finder|File Explorer|folder)/ })
  for (const control of [copy, open, folder]) await expect(control).toBeVisible()
  await document.focus()
  for (const control of [copy, open, folder]) {
    await page.keyboard.press("Tab")
    await expect(control).toBeFocused()
  }
  const geometryResult = await row.evaluate((element) => {
    const bounds = element.getBoundingClientRect()
    const children = [...element.children].map((child) => child.getBoundingClientRect())
    const identity = element.querySelector(".ir-doc-step")?.getBoundingClientRect()
    const title = element.querySelector(".ir-doc-step-t")?.getBoundingClientRect()
    const actions = [...element.querySelectorAll(".ir-doc-actions button")].map((button) =>
      button.getBoundingClientRect(),
    )
    return {
      height: bounds.height,
      width: bounds.width,
      readableIdentity:
        identity !== undefined && title !== undefined && title.right <= identity.right,
      contained: children.every(
        (child) => child.left >= bounds.left && child.right <= bounds.right + 1,
      ),
      separate: actions.every(
        (action) =>
          identity !== undefined &&
          (action.top >= identity.bottom || action.left >= identity.right),
      ),
    }
  })
  expect(geometryResult.height).toBeLessThanOrEqual(geometryResult.width <= 260 ? 72 : 40)
  expect(geometryResult.readableIdentity).toBe(true)
  expect(geometryResult.contained).toBe(true)
  expect(geometryResult.separate).toBe(true)
  await open.click()
  const refusal = page.getByText("The demo has no files on your computer.", { exact: true })
  await expect(refusal).toHaveCount(1)
  await folder.click()
  await expect(refusal).toHaveCount(2)
  await geometry(page)
  await accessibleWithin(page, '[data-testid="files-tab"]')
})

test("long written document labels stay within their identity at constrained sidebars", async ({
  page,
}) => {
  for (const navWidth of [200, 232]) {
    await page.addInitScript(
      (width) => localStorage.setItem("qualitylayer-nav-width", String(width)),
      navWidth,
    )
    for (const width of [1440, 1024, 820]) {
      await page.setViewportSize({ width, height: 900 })
      await openMoment(page, "verify", "02-implement.md")
      const files = await openFiles(page)
      const identities = files.locator(".ir-doc-entry > .ir-doc-step")
      // The three step files, and the pages read at Plan and Verify.
      await expect(identities).toHaveCount(5)
      await expect(
        files.getByRole("button", { name: "Implement 02-implement.md", exact: true }),
      ).toBeVisible()
      const escaped = await identities.evaluateAll((buttons) =>
        buttons
          .filter((button) => {
            const bounds = button.getBoundingClientRect()
            return [...button.querySelectorAll(".ir-doc-step-t, .ir-doc-step-l > span")].some(
              (label) => {
                const box = label.getBoundingClientRect()
                return box.width > 0 && (box.left < bounds.left - 1 || box.right > bounds.right + 1)
              },
            )
          })
          .map((button) => button.getAttribute("aria-label")),
      )
      expect(escaped, `document labels at viewport ${width}, navigation ${navWidth}`).toEqual([])
    }
  }
})
