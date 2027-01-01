// The Plan of the demo task in the browser, on the demo adapter, at the App Model's four
// moments (plan-work, plan-findings, plan-decide, plan-approve). Settings' second-opinion rows are
// covered by tests/ui/settings.test.tsx and task-moments.spec.ts.

import { expect, geometry, test } from "./fixtures.ts"
import { accessibleWithin, openMoment, TASK_DEMO } from "./task-helpers.ts"

const PLAN = "01-plan.md"
const STEP = "[data-testid=step-page]"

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
  await expect(call.getByRole("textbox", { name: "Your own answer" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Approve Plan", exact: true })).toHaveCount(0)
  await geometry(page)
  await accessibleWithin(page, "[data-testid=focus-card]")

  await options.first().getByTestId("focus-choice-choose").click()
  await expect(call).toHaveCount(0)
  // The Plan is written now: Approve comes with its page, and the answer stands there already.
  const decided = page.getByTestId("decided-with-you")
  await expect(decided).toContainText("The bank gives no answer. When may we charge again?")
  await expect(page.getByRole("button", { name: "Approve Plan", exact: true })).toHaveCount(0)
  await accessibleWithin(page, STEP)
})

test("plan-approve: the Plan is ready, the call is answered, and Approve is open", async ({
  page,
}) => {
  await openMoment(page, "plan-approve", PLAN)
  await expect(page.getByTestId("decision-card")).toHaveCount(0)
  await expect(page.getByTestId("focus-card")).toHaveCount(0)
  // Their answers stand open under the page.
  const decided = page.getByTestId("decided-with-you")
  await expect(decided).toContainText("Go live for everyone at once, or for a few orders first?")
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

test("the Plan is one drawn page without rows of proof, and its Markdown is one click away", async ({
  page,
}) => {
  await openMoment(page, "plan-approve", PLAN)
  const stop = page.getByTestId("stop-page")
  const frame = stop.getByTestId("artifact-page-frame")
  await expect(frame).toBeVisible()
  await expect(frame.contentFrame().getByRole("heading").first()).toBeVisible()
  // The page stands at its full length: the task scrolls, not a box around it.
  await expect.poll(async () => (await frame.boundingBox())?.height ?? 0).toBeGreaterThan(1500)
  await expect(page.getByTestId("stop-proof")).toHaveCount(0)
  // Nothing else there takes the keyboard, so the page does: its keys scroll the task.
  const scrolled = () => page.getByTestId("task-scroll").evaluate((el) => el.scrollTop)
  expect(await scrolled()).toBe(0)
  await frame.focus()
  await page.keyboard.press("PageDown")
  await expect.poll(scrolled).toBeGreaterThan(200)
  // The outline names the page's own headings and nothing that is not there.
  await page.getByRole("button", { name: "On this page", exact: true }).click()
  const outline = page.getByTestId("outline-scroll").getByRole("button")
  await expect(outline.first()).toBeVisible()
  await expect(outline.filter({ hasText: /^(?:What it must do|How it was proven)$/ })).toHaveCount(
    0,
  )
  await page.keyboard.press("Escape")
  await geometry(page)
  await accessibleWithin(page, STEP)

  // The step's file; one that is not written yet is not offered.
  await page.getByTestId("markdown-tab").click()
  const files = page.getByTestId("step-files")
  await expect(files.getByRole("radio")).toHaveCount(0)
  const text = page.getByTestId("doc-reader")
  await expect(text).toContainText("nobody is charged twice")
  await expect(text.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0)
  await accessibleWithin(page, '[data-testid="step-files"]')
  await page.getByRole("button", { name: "Plan, your review" }).click()
  await expect(frame).toBeVisible()
})

test("A step says what its agent does, and questions it asks elsewhere are never drawn as answers", async ({
  page,
}) => {
  await page.goto(`/app-demo/?moment=plan-reading#/task/${TASK_DEMO}`)
  const now = page.getByTestId("stage-now")
  await expect(now).toContainText(
    "I look for what is left when a worker stops right after the charge",
  )
  await expect(now).not.toContainText(/Running |\.ts\b/)

  await page.goto(`/app-demo/?moment=plan-outside#/task/${TASK_DEMO}`)
  const notice = page.getByTestId("asked-there")
  await expect(notice).toContainText("Claude Code asks you")
  // The picture a question names stays folded; nothing in sight takes an answer.
  await expect(
    notice.locator("button, input, .cl-row, [tabindex='0']").filter({ visible: true }),
  ).toHaveCount(0)
  await expect(page.getByTestId("task-ask-action")).toHaveCount(0)

  await page.goto(`/app-demo/?moment=verify-outside#/task/${TASK_DEMO}`)
  await expect(now).toContainText("Approve it or ask for changes in Codex")
  // Beside another page of the task the first row says it.
  await expect(page.getByTestId("decide-outside")).toHaveCount(0)
  await page.getByTestId("markdown-tab").click()
  await expect(page.getByTestId("decide-outside").first()).toHaveText("Approve in Codex")

  await page.getByTestId("task-runs-on").click()
  await expect(page).toHaveURL(/#\/factories\/ql%2Fstandard/)
})
