// The Plan of the demo task in the browser, on the demo adapter, at the App Model's four
// moments (plan-work, plan-findings, plan-decide, plan-approve). Settings' second-opinion rows are
// covered by tests/ui/settings.test.tsx and task-moments.spec.ts.

import { expect, geometry, test } from "./fixtures.ts"
import { accessibleWithin, openMoment } from "./task-helpers.ts"

const PLAN = "01-plan.md"
const STEP = "[data-testid=step-page]"

for (const [moment, shows] of [
  ["plan-work", "stage-list"],
  ["plan-findings", "stop-page"],
] as const) {
  test(`${moment}: the agent is still at work, so nothing is asked and the gate is not open`, async ({
    page,
  }) => {
    await openMoment(page, moment, PLAN)
    const doc = page.getByTestId("step-page")
    await expect(doc.getByTestId(shows)).toBeVisible()
    await expect(page.getByTestId("your-call")).toHaveCount(0)
    await expect(page.getByTestId("calls-left")).toHaveCount(0)
    await expect(page.getByTestId("plan-review-actions")).toHaveCount(0)
    // What the person answered stands above, whether the agent still writes or a review reads.
    const decided = doc.getByTestId("decided-with-you")
    await decided.locator(":scope > summary").click()
    await expect(decided.locator(".stop-decided-row")).toHaveCount(8)
    await geometry(page)
    await accessibleWithin(page, STEP)
  })
}

test("plan-decide: one decision takes the page over, and the agent goes on with the answer", async ({
  page,
}) => {
  await openMoment(page, "plan-decide", PLAN)
  const call = page.getByTestId("focus-card")
  await expect(call).toBeVisible()
  // The current turn owns the decision once; the Plan's page comes after the answer.
  await expect(call).toHaveCount(1)
  await expect(page.getByTestId("interaction-now").getByTestId("focus-card")).toBeVisible()
  await expect(page.getByTestId("stop-page")).toHaveCount(0)
  // The current question protocol gives each alternative its own context and diagram.
  const options = call.getByTestId("focus-choice")
  await expect(options).toHaveCount(2)
  await expect(options.first()).toContainText("Recommended")
  await expect(options.first().getByTestId("focus-choice-facts")).toBeVisible()
  await expect(options.first().getByTestId("mermaid")).toHaveCount(1)
  await expect(call.getByTestId("decision")).toHaveCount(0)
  await expect(call.getByRole("textbox", { name: "Your own answer" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Approve Plan", exact: true })).toHaveCount(0)
  await geometry(page)
  await accessibleWithin(page, "[data-testid=focus-card]")

  await options.first().getByTestId("focus-choice-choose").click()
  await expect(call).toHaveCount(0)
  // The Plan is written now: Approve comes with its page, and the answer stands there already.
  const decided = page.getByTestId("step-page").getByTestId("decided-with-you")
  await expect(decided).toContainText("What happens when a customer reaches their limit?")
  await expect(page.getByRole("button", { name: "Approve Plan", exact: true })).toHaveCount(0)
  await accessibleWithin(page, STEP)
})

test("plan-decide: an own-word change uses the question composer and retains its feedback", async ({
  page,
}) => {
  await openMoment(page, "plan-decide", PLAN)
  const call = page.getByTestId("focus-card")
  await call
    .getByRole("textbox", { name: "Your own answer", exact: true })
    .fill("Use the bulk list for Finance.")
  await call.getByRole("button", { name: "Send", exact: true }).click()
  await expect(call).toHaveCount(0)
  // The own words stand among the person's decisions.
  const decided = page.getByTestId("step-page").getByTestId("decided-with-you")
  await decided.locator(":scope > summary").click()
  await expect(decided).toContainText("Use the bulk list for Finance.")
})

test("plan-decide: the call is reached from the keyboard", async ({ page }) => {
  await openMoment(page, "plan-decide", PLAN)
  const options = page.getByTestId("focus-card").getByTestId("focus-choice")
  await options.nth(1).getByTestId("focus-choice-head").focus()
  await page.keyboard.press("Enter")
  await expect(options.nth(1).getByTestId("focus-choice-facts")).toBeVisible()
  await page.keyboard.press("2")
  await expect(page.getByTestId("focus-card")).toHaveCount(0)
})

test("plan-approve: the Plan is ready, the call is answered, and Approve is open", async ({
  page,
}) => {
  await openMoment(page, "plan-approve", PLAN)
  await expect(page.getByTestId("decision-card")).toHaveCount(0)
  await expect(page.getByTestId("focus-card")).toHaveCount(0)
  // The answers sit under Decided with you.
  const decided = page.getByTestId("decided-with-you")
  await decided.locator(":scope > summary").click()
  await expect(decided).toContainText(
    "Bill usage from the first request, or after a free allowance?",
  )
  await expect(page.getByTestId("calls-left")).toHaveCount(0)
  const approve = page.getByRole("button", { name: "Approve Plan", exact: true })
  await expect(approve).toBeEnabled()
  // The approval row sits in the header beside the step track: nothing covers its buttons.
  const covered = await approve.evaluate((button) => {
    const box = button.getBoundingClientRect()
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    return hit !== null && !button.contains(hit)
  })
  expect(covered, "The build-choice action is covered by another element").toBe(false)
  await geometry(page)
  await accessibleWithin(page, STEP)
})

test("the Plan is one drawn page, with the results it promises right under it", async ({
  page,
}) => {
  await openMoment(page, "plan-approve", PLAN)
  const stop = page.getByTestId("stop-page")
  const frame = stop.getByTestId("artifact-page-frame")
  await expect(frame).toBeVisible()
  await expect(frame.contentFrame().getByRole("heading").first()).toBeVisible()
  // The page stands at its full length: the task scrolls, not a box around it.
  await expect.poll(async () => (await frame.boundingBox())?.height ?? 0).toBeGreaterThan(1500)
  const proof = page.getByRole("region", { name: "How we prove it", exact: true })
  const rows = proof.getByRole("button")
  await expect(rows).toHaveCount(6)
  await expect(rows.first()).toContainText("The same request sent five times is billed once")
  await expect(rows.first()).toContainText("Test")
  // A row opens how its result will be proven.
  await rows.first().click()
  const dialog = page.getByTestId("proof-dialog")
  await expect(dialog).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  // The outline names the page's own headings and the rows under it.
  await page.getByRole("button", { name: "On this page", exact: true }).click()
  await page
    .getByTestId("outline-scroll")
    .getByRole("button", { name: "How we prove it", exact: true })
    .click()
  await expect(proof.getByRole("heading", { level: 2 })).toBeInViewport()
  await geometry(page)
  await accessibleWithin(page, STEP)
})

test("Reviews names the reviewer and each finding with the planner's answer", async ({ page }) => {
  await openMoment(page, "plan-approve", PLAN)
  const opinion = page.getByTestId("second-opinion")
  await expect(opinion).toContainText("Codex reviewed it, 7 changes taken")
  await opinion.locator(":scope > summary").click()
  const line = page.getByTestId("reviewed-by")
  await expect(line).toContainText("Codex · GPT-6.3 Astra")
  await expect(line).toContainText("Second opinion")
  await expect(line).toContainText("9 resolved (7 taken, 1 kept, 1 asked)")
  await expect(line.getByTestId("finding").first()).toBeVisible()
  await expect(line.getByTestId("finding")).toHaveCount(9)
  await expect(line.getByTestId("finding").first()).toContainText("Taken")
  await accessibleWithin(page, STEP)
})

test("Decided with you is folded and lists each answer with its question", async ({ page }) => {
  await openMoment(page, "plan-approve", PLAN)
  const fold = page.getByTestId("decided-with-you")
  await fold.locator(":scope > summary").click()
  const rows = fold.locator(".stop-decided-row")
  await expect(rows).toHaveCount(8)
  const allowance = rows.filter({
    hasText: "Bill usage from the first request, or after a free allowance?",
  })
  await expect(allowance).toContainText("A free allowance per plan")
  await geometry(page)
})
