import { PLAN_LONG_ANSWER } from "../../src/ui/demo/task/plan-entry.ts"
import { expect, geometry, test } from "./fixtures.ts"
import { accessibleWithin, openFiles, openMoment, tooltipsSettled } from "./task-helpers.ts"

test("Approve waits for a word in the build dialog, and the Plan's file opens in the Reader", async ({
  page,
}) => {
  await openMoment(page, "plan-approve", "01-plan.md")
  const step = page.getByTestId("step-page")
  await expect(step.getByTestId("artifact-page-frame")).toBeVisible()
  // Nothing labels a risk or asks the person to look.
  await expect(step.getByTestId("needs-index")).toHaveCount(0)
  await expect(step.getByTestId("look-here")).toHaveCount(0)
  const actions = page.getByRole("group", { name: "Plan review actions" })
  await expect(actions.getByRole("button", { name: "Give feedback" })).toHaveCount(0)
  await actions.getByRole("button", { name: "Approve Plan" }).click()
  const build = page.getByRole("dialog", { name: "Start the build" })
  await expect(build).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(build).toHaveCount(0)
  await geometry(page)
  await tooltipsSettled(page)
  await accessibleWithin(page, '[data-testid="step-page"]')
  const files = await openFiles(page)
  await files.getByRole("button", { name: "Plan 01-plan.md", exact: true }).click()
  await expect(page.getByTestId("doc-reader")).toBeVisible()
})

test("Plan review locks show the review badge on Approve and open confirmation instead of submitting", async ({
  page,
}) => {
  for (const [fixture, badge] of [
    ["reviewing", "Reviewing"],
    ["findings", "Waiting for the planner"],
    ["failed", "Review paused"],
  ]) {
    await page.goto(`/app-demo/?moment=plan-approve&plan-entry=${fixture}#/task/demo/01-plan.md`)
    const actions = page.getByTestId("plan-review-actions")
    const approve = actions.getByRole("button", { name: /Approve Plan/ })
    await expect(approve).toBeVisible()
    await expect(actions.getByTestId("approve-review-badge")).toContainText(badge ?? "")
    await expect(page.getByTestId("second-opinion")).toBeVisible()
    await page.keyboard.press("Control+Enter")
    await expect(page.getByTestId("approve-anyway-dialog")).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(page.getByTestId("approve-anyway-dialog")).toHaveCount(0)
    await tooltipsSettled(page)
    await actions.screenshot({
      path: `/tmp/ql-plan-status/production-${fixture}-${test.info().project.name}.png`,
    })
    await accessibleWithin(page, '[data-testid="plan-review-actions"]')
  }
})

test("a review panel shows its round, its reviewers as marks and who backs each finding", async ({
  page,
}) => {
  // Round two: the header says the round; the review block names the panel as marks and its status
  // pill says it is reviewing (ReviewBlock, v15.4.0); Approve shows the Reviewing badge.
  await page.goto("/app-demo/?moment=plan-approve&plan-entry=panel-round#/task/demo/01-plan.md")
  const step = page.getByTestId("step-page")
  await expect(step).toContainText("reviewing Plan · round 2 of 2")
  const reviewed = page.getByTestId("reviewed-by")
  await page.getByTestId("second-opinion").locator(":scope > summary").click()
  await expect(reviewed.getByTestId("review-status-pill")).toContainText("Reviewing")
  await expect(reviewed.getByTestId("review-panel").locator("[data-agent-mark]")).toHaveCount(3)
  await expect(
    page.getByTestId("plan-review-actions").getByTestId("approve-review-badge"),
  ).toContainText("Reviewing")
  await geometry(page)

  // Folded in: the tally, and under each finding who backs it before the planner's answer.
  await page.goto("/app-demo/?moment=plan-approve&plan-entry=panel-findings#/task/demo/01-plan.md")
  const done = page.getByTestId("reviewed-by")
  await expect(page.getByTestId("second-opinion")).toContainText(
    "3 reviewers read it, 2 changes taken",
  )
  await page.getByTestId("second-opinion").locator(":scope > summary").click()
  await expect(done.getByTestId("review-status-pill")).toHaveText(
    "4 resolved (2 taken, 1 kept, 1 asked)",
  )
  // The opened line shows the findings at once.
  const backing = done.getByTestId("finding-backing")
  await expect(backing).toHaveCount(4)
  await expect(backing.nth(0)).toContainText("All three")
  await expect(backing.nth(0).locator("[data-agent-mark]")).toHaveCount(3)
  await expect(backing.nth(2)).toContainText("Grok disagrees: a large Plan needs the time")
  await expect(backing.nth(3)).toContainText("Pi, second round")
  // Nothing in the block runs past its box, at any width the project draws.
  const escaped = await done.evaluate((block) => {
    const box = block.getBoundingClientRect()
    return [...block.querySelectorAll("*")].some((el) => {
      const b = el.getBoundingClientRect()
      return b.width > 0 && (b.left < box.left - 1 || b.right > box.right + 1)
    })
  })
  expect(escaped).toBe(false)
  await geometry(page)
  await accessibleWithin(page, '[data-testid="reviewed-by"]')
})

test("an authored long answer remains complete and stays within a narrow Plan", async ({
  page,
}) => {
  await page.goto("/app-demo/?moment=plan-approve&plan-entry=long-answer#/task/demo/01-plan.md")
  const record = page.getByTestId("decided-with-you")
  await record.locator(":scope > summary").click()
  const full = record.locator(".stop-decided")
  await expect(full).toContainText("Original ending retained exactly.")
  expect((await full.textContent())?.trim().split(/\s+/).length).toBeGreaterThan(800)
  expect(PLAN_LONG_ANSWER).toContain(
    "Preserve the second authored list item and its qualification.",
  )
  await expect(full).toContainText("Preserve the second authored list item and its qualification.")
  const escaped = await record.locator("ul.stop-decided > li").evaluateAll((rows) =>
    rows.some((row) => {
      const list = row.closest("ul")?.getBoundingClientRect()
      const bounds = row.getBoundingClientRect()
      return list !== undefined && (bounds.left < list.left - 1 || bounds.right > list.right + 1)
    }),
  )
  expect(escaped).toBe(false)
  await geometry(page)
  await accessibleWithin(page, '[data-testid="decided-with-you"]')
})

test("the Plan review reader returns to the Plan without submitting a decision", async ({
  page,
}) => {
  await openMoment(page, "plan-approve", "01-plan.md")
  const step = page.getByTestId("step-page")
  await step.getByTestId("second-opinion").locator(":scope > summary").click()
  await step.getByRole("button", { name: "Full review" }).click()
  await expect(page.getByRole("button", { name: "Back to Plan", exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Back to Plan", exact: true }).focus()
  await page.keyboard.press("Enter")
  await expect(step).toBeVisible()
  await expect(page).toHaveURL(/01-plan\.md/)
})
