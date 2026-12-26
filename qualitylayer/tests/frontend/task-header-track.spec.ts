// The three-step header contract (task-header-contract.md): the step track never moves and never
// meets the agent; the header's actions fold first, then the names of the steps not in view give way
// to their rings (each keeps its name as the button's accessible name). With a question open on the
// Plan, beside the approval that waits, the track stays clear of the agent at 1024, 1280 and 1440,
// and the title keeps a readable start.

import { expect, test } from "./fixtures.ts"
import { openMoment } from "./task-helpers.ts"

for (const width of [1024, 1280, 1440])
  for (const moment of ["plan-q", "plan-decide", "plan-approve", "plan-choices"])
    test(`the step track clears the agent at ${width} px, ${moment}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 })
      await openMoment(page, moment)
      const track = page.locator("nav.ir-inline-steps")
      // Every step stays reachable by its name, whether its name or only its ring shows.
      for (const name of ["Plan", "Implement", "Verify"])
        await expect(track.getByRole("button", { name: new RegExp(`^${name}`) })).toBeVisible()
      await expect(track.locator('.q-tab[aria-current="step"] .ir-track-label')).toBeVisible()
      const room = await page.evaluate(() => {
        const steps = document.querySelector("nav.ir-inline-steps")?.getBoundingClientRect()
        const chip = document.querySelector(".ir-topbar .ir-agent-chip")?.getBoundingClientRect()
        const tools = document.querySelector(".ir-topbar .q-tools")?.getBoundingClientRect()
        const title = document.querySelector(".ir-topbar .q-title")?.getBoundingClientRect()
        const next = (chip ?? tools)?.left
        return {
          gap: next === undefined || steps === undefined ? -1 : next - steps.right,
          title: title?.width ?? 0,
        }
      })
      expect(room.gap).toBeGreaterThanOrEqual(-1)
      expect(room.title).toBeGreaterThanOrEqual(90)
    })

test("a decision that could not be sent is a note under the header, clear of the steps", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1200, height: 800 })
  await openMoment(page, "plan-approve")
  // The line ApproveCard draws first in the Plan's approval when a decision could not be sent (the
  // demo's sends never fail).
  await page.evaluate(() => {
    const host = document.querySelector(".ir-header-decisions .ir-plan-approval")
    const note = document.createElement("span")
    note.setAttribute("role", "alert")
    note.textContent = "Could not send your decision. Your draft is kept; try again."
    host?.prepend(note)
  })
  const boxes = await page.evaluate(() => {
    const box = (selector: string) => document.querySelector(selector)?.getBoundingClientRect()
    const note = box('.ir-header-decisions .ir-plan-approval > [role="alert"]')
    const steps = box("nav.ir-inline-steps")
    const head = box(".ir-topbar .q-head")
    return note && steps && head
      ? { noteTop: note.top, stepsBottom: steps.bottom, headBottom: head.bottom }
      : null
  })
  if (boxes === null) throw new Error("the approval, its note or the steps are missing")
  expect(boxes.noteTop).toBeGreaterThanOrEqual(boxes.headBottom - 1)
  expect(boxes.noteTop).toBeGreaterThan(boxes.stepsBottom)
})
