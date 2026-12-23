import { expect, test } from "./fixtures.ts"
import { openMoment, stepTab, TASK_STEP_NAMES, tooltipsSettled } from "./task-helpers.ts"

test("Verify's separate Pull request and Approve remain reachable when the header wraps", async ({
  page,
}, info) => {
  await openMoment(page, "verify")
  const actions = page.getByTestId("review-approval-actions")
  // The pull request control reads "Request review on GitHub…" since v16; its test id stays.
  const pullRequest = actions.getByTestId("pull-request")
  const changes = actions.getByTestId("stage-gate-changes")
  const approve = actions.getByRole("button", { name: "Approve", exact: true })
  await expect(actions.getByRole("button", { name: "Approval options", exact: true })).toHaveCount(
    0,
  )
  for (const width of [1920, 1440, 1280, 1100, 1024, 900, 820, 760]) {
    await page.setViewportSize({ width, height: 900 })
    for (const [name, control] of [
      ["Pull request", pullRequest],
      ["Request changes", changes],
      ["Approve", approve],
    ] as const) {
      await expect(control).toBeVisible()
      const visible = await control.evaluate((button) => {
        const box = button.getBoundingClientRect()
        const inside = (x: number, y: number) => button.contains(document.elementFromPoint(x, y))
        return (
          box.left >= 0 &&
          box.right <= innerWidth &&
          inside(box.left + 3, box.top + box.height / 2) &&
          inside(box.right - 3, box.top + box.height / 2)
        )
      })
      expect(visible, `${name}, ${width}px: both edges must be inside the clickable area`).toBe(
        true,
      )
    }
    await pullRequest.focus()
    await page.keyboard.press("Tab")
    await expect(changes).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(approve).toBeFocused()
    await page.keyboard.press("Shift+Tab")
    await page.keyboard.press("Shift+Tab")
    await expect(pullRequest).toBeFocused()
    await tooltipsSettled(page)
    if (width === 1024 || width === 1440)
      await page.screenshot({ path: info.outputPath(`review-approval-${width}.png`) })
  }
})

test("every step stays in reach of a click at Verify, the header's fullest state", async ({
  page,
}) => {
  await page.goto("/app-demo/#/task/export")
  for (const width of [1440, 1280, 1180, 1100, 1024]) {
    await page.setViewportSize({ width, height: 720 })
    for (const name of TASK_STEP_NAMES) {
      const tab = stepTab(page, new RegExp(`^${name}`))
      await tab.click({ timeout: 5_000 })
      await expect(tab, `${name}, ${width}px`).toHaveAttribute("aria-current", "step")
    }
  }
})
