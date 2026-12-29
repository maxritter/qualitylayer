import { expect, test } from "./fixtures.ts"
import { openMoment, tooltipsSettled } from "./task-helpers.ts"

test("Verify's decision, Edit, Share and More remain reachable at every width", async ({
  page,
}, info) => {
  await openMoment(page, "verify")
  const actions = page.getByTestId("review-approval-actions")
  const more = page.getByTestId("task-more")
  // Their words are in their names and tooltips alone.
  const edit = page.getByRole("button", { name: "Edit", exact: true })
  const share = page.getByRole("button", { name: "Share", exact: true })
  const changes = actions.getByTestId("stage-gate-changes")
  const approve = actions.getByRole("button", { name: "Approve result", exact: true })
  await expect(actions.getByRole("button", { name: "Approval options", exact: true })).toHaveCount(
    0,
  )
  for (const width of [1920, 1440, 1280, 1100, 1024, 900, 820, 760]) {
    await page.setViewportSize({ width, height: 900 })
    for (const [name, control] of [
      ["Request changes", changes],
      ["Approve", approve],
      ["Edit", edit],
      ["Share", share],
      ["More", more],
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
    await changes.focus()
    for (const next of [approve, edit, share, more]) {
      await page.keyboard.press("Tab")
      await expect(next).toBeFocused()
    }
    await tooltipsSettled(page)
    if (width === 1024 || width === 1440)
      await page.screenshot({ path: info.outputPath(`review-approval-${width}.png`) })
  }
})
