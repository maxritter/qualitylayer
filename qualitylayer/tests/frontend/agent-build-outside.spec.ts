import { accessible, expect, geometry, test } from "./fixtures.ts"
import { animationsSettled, openMoment } from "./task-helpers.ts"

// Planned in the App, built outside it: the Agent tab follows the Codex session in the person's
// terminal (where it runs, its status, its latest events) with Continue it here and a plain terminal,
// and never offers to interrupt or message a session the App does not run. The step page says where
// the step ran.

const cases = [
  ["impl-outside", "Building in Codex outside the App", "working", "Working"],
  ["impl-outside-waits", "Building in Codex outside the App", "waiting", "waits for you"],
  ["impl-outside-stopped", "Codex stopped outside the App", "stopped", "Stopped at"],
] as const

for (const [moment, heading, state, words] of cases)
  test(`the Agent tab follows a build outside the App: ${moment}`, async ({ page }, info) => {
    await openMoment(page, moment)
    await page.getByRole("tab", { name: "Conversation", exact: true }).click()
    const lead = page.getByTestId("outside-lead")
    await expect(lead).toBeVisible()
    await expect(lead).toHaveAttribute("data-state", state)
    // The top bar's chip, the tab and its status describe the same session.
    await expect(page.getByTestId("status-pill")).toHaveAttribute(
      "data-state",
      state === "waiting" ? "waits-for-you" : state,
    )
    await expect(lead.getByRole("heading", { level: 2 })).toHaveText(heading)
    await expect(lead.getByRole("status")).toContainText(words)
    await expect(lead.getByRole("list", { name: "Latest events" })).toContainText(
      "Implement started",
    )
    // The four-ways facts, as the App Model words them.
    const facts = lead.locator("dl")
    await expect(facts).toContainText("Your own agent · Codex")
    await expect(facts).toContainText("In Claude Code · App")
    await expect(facts).toContainText("Implement · step 3 of 4")
    // Working, the status names the build's place in its slices, as the App's own build does.
    if (state === "working")
      await expect(lead.getByRole("status")).toContainText("step 3 of 4 · task 2 of 8 (T14)")
    // Nothing here speaks for, interrupts or stops the outside session.
    await expect(page.getByTestId("task-agent-launch")).toHaveCount(0)
    await expect(page.getByRole("textbox", { name: /Message/ })).toHaveCount(0)
    await expect(lead.getByRole("button", { name: /Interrupt|Stop/ })).toHaveCount(0)
    await expect(lead.getByRole("button", { name: "Open a plain terminal" })).toBeVisible()
    // A session waiting at a question or gate offers Answer here instead; the others Continue it here.
    const go = lead.getByRole("button", {
      name: state === "waiting" ? "Answer here instead" : "Continue it here",
    })
    await expect(go).toBeVisible()
    if (state === "stopped") await expect(go).toHaveClass(/primary/)
    else await expect(go).not.toHaveClass(/primary/)
    await animationsSettled(page)
    await geometry(page)
    await accessible(page)
    await page.screenshot({ path: info.outputPath(`${moment}.png`) })
  })

test("Continue it here waits for the running outside session, and resumes its conversation in one click once it stopped", async ({
  page,
}, info) => {
  await openMoment(page, "impl-outside")
  await page.getByRole("tab", { name: "Conversation", exact: true }).click()
  await page.getByTestId("outside-lead").getByRole("button", { name: "Continue it here" }).click()
  await expect(page.getByTestId("outside-wait")).toContainText("Waiting for Codex to stop")
  await expect(page.getByTestId("task-agent-launch")).toHaveCount(0)
  await page.screenshot({ path: info.outputPath("continue-waiting.png") })

  await openMoment(page, "impl-outside-stopped")
  await page.getByRole("tab", { name: "Conversation", exact: true }).click()
  // Stopped: one click resumes Codex's own conversation here.
  await page.getByTestId("outside-lead").getByRole("button", { name: "Continue it here" }).click()
  await expect(page.getByRole("button", { name: "Resuming Codex here…" })).toBeVisible()
  await expect(page.getByTestId("task-agent-launch")).toHaveCount(0)
})

test("the session menu offers Continue it here instead of running outside again", async ({
  page,
}) => {
  await openMoment(page, "impl-outside")
  await page.getByRole("tab", { name: "Conversation", exact: true }).click()
  await page.getByRole("button", { name: "Agent controls", exact: true }).click()
  await expect(page.getByRole("menuitem", { name: "Continue it here" })).toBeVisible()
  await expect(page.getByRole("menuitem", { name: "Open a plain terminal" })).toBeVisible()
  await expect(page.getByRole("menuitem", { name: /Run it in my own agent/ })).toHaveCount(0)
  await page.getByRole("menuitem", { name: "Continue it here" }).click()
  await expect(page.getByTestId("outside-wait")).toBeVisible()
})

test("terminal-preferred questions can be answered directly in the App", async ({ page }, info) => {
  await openMoment(page, "plan-outside")
  const card = page.getByTestId("focus-card")
  const workspace = page.getByTestId("interaction-workspace")
  await expect(card).toBeVisible()
  await expect(card).toContainText("Existing seat customers: move them, or keep them on seats?")
  await expect(card.getByText("Shown in Claude Code")).toHaveCount(0)
  await expect(card.getByRole("button", { name: "Answer here instead" })).toHaveCount(0)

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
  await card.getByRole("button", { name: "Choose this" }).click()
  await expect(card).toContainText("Bill usage from the first request, or after a free allowance?")
  await expect(page.getByTestId("batch-strip").getByRole("button").nth(0)).toHaveAttribute(
    "data-state",
    "answered",
  )
  await expect(card.getByText("Shown in Claude Code")).toHaveCount(0)
  await expect(card.getByRole("button", { name: "Answer here instead" })).toHaveCount(0)
  await page.screenshot({ path: info.outputPath("next-terminal-preferred-question.png") })

  await page.getByRole("tab", { name: "Conversation", exact: true }).click()
  await expect(page.getByTestId("outside-lead").getByRole("heading", { level: 2 })).toHaveText(
    "Planning in Claude Code outside the App",
  )
})

test("the banner says that the outside build stopped, once, and leads to continuing it here", async ({
  page,
}, info) => {
  await openMoment(page, "impl-outside-stopped")
  const banner = page.getByTestId("attention-banner")
  await expect(banner).toContainText("Codex stopped")
  await expect(page.getByTestId("interaction-agent-turn")).toHaveCount(0)
  await page.screenshot({ path: info.outputPath("stopped-banner.png") })
  // The rail opens on Files for an outside build: the banner opens where it continues.
  await banner.getByRole("button", { name: "Resume" }).click()
  await expect(page.getByTestId("outside-lead")).toContainText(
    "start Codex again in your own agent",
  )
  await page.getByTestId("outside-lead").getByRole("button", { name: "Continue it here" }).click()
  await expect(page.getByRole("tab", { name: "Conversation", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  )
  await expect(page.getByRole("button", { name: "Resuming Codex here…" })).toBeVisible()
})

test("at Verify, the terminal agent keeps owner approval and the code in the App", async ({
  page,
}, info) => {
  await openMoment(page, "verify-outside")
  // The owner's approval stands in the header; the lead card, under Conversation (the rail opens
  // on Files for an outside agent), says where the agent is.
  await page.getByRole("tab", { name: "Conversation", exact: true }).click()
  const lead = page.getByTestId("outside-lead")
  await expect(lead).toContainText("Codex outside the App")
  await expect(lead).toContainText("The Verify is ready for your decision.")
  const approve = page.getByRole("button", { name: "Approve", exact: true })
  await expect(approve).toBeVisible()
  // Nothing open holds the owner's approval.
  await expect(approve).toBeEnabled()
  await expect(page.getByTestId("asked-outside")).toHaveCount(0)
  await expect(page.getByTestId("outside-lead")).toBeVisible()
  // The decision is in the header, with the switch to the code.
  await expect(page.getByTestId("code-switch").first()).toBeVisible()
  await animationsSettled(page)
  await geometry(page)
  await accessible(page)
  await page.screenshot({ path: info.outputPath("verify-outside.png") })
})
