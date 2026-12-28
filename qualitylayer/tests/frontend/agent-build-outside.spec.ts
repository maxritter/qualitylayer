import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"
import { accessible, expect, geometry, test } from "./fixtures.ts"
import { animationsSettled, openMoment } from "./task-helpers.ts"

// Planned in the App, built outside it: the Agent tab follows the Codex session in the person's
// terminal (where it runs, its status, its latest events) with Continue it here and a plain terminal,
// and never offers to interrupt or message a session the App does not run. The step page says where
// the step ran.

test("Continue it here waits for the running outside session, and resumes its conversation in one click once it stopped", async ({
  page,
}, info) => {
  await openMoment(page, "impl-outside")
  await page.getByRole("tab", { name: CONVERSATION_TAB }).click()
  await page.getByTestId("outside-lead").getByRole("button", { name: "Continue it here" }).click()
  await expect(page.getByTestId("outside-wait")).toContainText("Waiting for Codex to stop")
  await expect(page.getByTestId("task-agent-launch")).toHaveCount(0)
  await page.screenshot({ path: info.outputPath("continue-waiting.png") })

  await openMoment(page, "impl-outside-stopped")
  await page.getByRole("tab", { name: CONVERSATION_TAB }).click()
  // Stopped: one click resumes Codex's own conversation here.
  await page.getByTestId("outside-lead").getByRole("button", { name: "Continue it here" }).click()
  await expect(page.getByRole("button", { name: "Continuing Codex here…" })).toBeVisible()
  await expect(page.getByTestId("task-agent-launch")).toHaveCount(0)
})

test("questions asked in the agent are read in the App and answered there", async ({
  page,
}, info) => {
  await openMoment(page, "plan-outside")
  const card = page.getByTestId("focus-card")
  const workspace = page.getByTestId("interaction-workspace")
  await expect(card).toBeVisible()
  await expect(card).toContainText("Existing seat customers: move them, or keep them on seats?")
  await expect(card.getByText("Shown in Claude Code")).toHaveCount(0)
  await expect(card.getByRole("button", { name: "Continue it here" })).toHaveCount(0)

  const [bounds, column] = await Promise.all([card.boundingBox(), workspace.boundingBox()])
  expect(bounds).not.toBeNull()
  expect(column).not.toBeNull()
  if (bounds && column) {
    expect(bounds.width).toBeLessThanOrEqual(728)
    expect(bounds.x - column.x).toBeGreaterThanOrEqual(12)
    expect(column.x + column.width - (bounds.x + bounds.width)).toBeGreaterThanOrEqual(12)
  }
  await animationsSettled(page)
  await geometry(page)
  await accessible(page)
  await page.screenshot({ path: info.outputPath("terminal-preferred-question.png") })

  const option = card.getByRole("button", { name: /Keep them on seats until Finance moves them/ })
  await expect(option).toBeVisible()
  await expect(card.getByRole("button", { name: "Choose this" })).toHaveCount(0)
  await expect(card.getByRole("textbox")).toHaveCount(0)
  await expect(card.getByTestId("decide-outside")).toHaveText("Answer in Claude Code")

  await page.getByRole("tab", { name: CONVERSATION_TAB }).click()
  await expect(page.getByTestId("outside-lead").getByRole("heading", { level: 2 })).toHaveText(
    "Planning in Claude Code outside the App",
  )
})

test("at Verify, the terminal agent takes the approval, and the App keeps the page and the code", async ({
  page,
}, info) => {
  await openMoment(page, "verify-outside")
  // Only one place asks: the header points to the agent, and the lead card, under Conversation (the
  // rail opens on Files for an outside agent), says where that agent is.
  await page.getByRole("tab", { name: CONVERSATION_TAB }).click()
  const lead = page.getByTestId("outside-lead")
  await expect(lead).toContainText("Codex outside the App")
  await expect(lead).toContainText("The Verify is ready for your decision.")
  await expect(page.getByTestId("decide-outside")).toContainText("Approve in ")
  await expect(page.getByRole("button", { name: "Approve result", exact: true })).toHaveCount(0)
  await expect(page.getByTestId("outside-lead")).toBeVisible()
  // The decision is in the first row, the code in the second.
  await expect(page.getByTestId("code-tab")).toBeVisible()
  await animationsSettled(page)
  await geometry(page)
  await accessible(page)
  await page.screenshot({ path: info.outputPath("verify-outside.png") })
})
