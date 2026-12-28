import { accessible, expect, geometry, openNavigation, test } from "./fixtures.ts"

const agents = ["Claude Code", "Codex", "Pi", "OpenCode"]
const reviewers = [...agents, "Cursor", "Grok", "Antigravity"]
// Every native agent, GitHub Copilot included, stands in the New task picker and Settings › Workflow.
const reviewerRows = [...reviewers, "Oh My Pi", "GitHub Copilot"]

test(`visible New task agents retain the request`, async ({ page }, info) => {
  await page.goto("/app-demo/?moment=impl-start#/home")
  await openNavigation(page)
  await page.getByRole("button", { name: "New", exact: true }).click()
  await page.getByRole("menuitem", { name: /^Task/ }).click()
  const card = page.getByTestId("new-task")
  const field = card.getByTestId("new-task-field")
  const draft = "Keep this unsent request while choosing my agent"
  await field.fill(draft)
  await expect(card.getByRole("button", { name: "Start planning", exact: true })).toBeDisabled()
  await card.getByRole("combobox", { name: "Project / folder", exact: true }).click()
  await page
    .getByRole("textbox", { name: "Search projects or folders" })
    .fill("/demo/acme/platform")
  await page.getByRole("option", { name: / · \/demo\/acme\/platform$/ }).click()
  const picker = card.getByRole("combobox", { name: "New task: agent", exact: true })
  await expect(card.getByText("Planner", { exact: true })).toBeVisible()
  await picker.click()
  // Only the native agents run in QualityLayer; any other agent takes the terminal prompt.
  for (const name of reviewerRows)
    await expect(page.getByRole("option", { name, exact: true })).toBeVisible()
  await expect(page.getByRole("option", { name: "Another agent", exact: true })).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(picker).toBeFocused()
  const effort = card.getByRole("combobox", { name: "New task: effort", exact: true })
  for (const name of reviewers) {
    await picker.click()
    await page.getByRole("option", { name, exact: true }).click()
    await expect(picker).toHaveText(name)
    if (name === "Codex")
      await expect(card.getByRole("combobox", { name: "New task: planner" })).toHaveText(
        "GPT-6.3 Astra",
      )
    await expect(field).toHaveValue(draft)
    await expect(effort).toHaveCount(name === "Cursor" ? 0 : 1)
  }
  await expect(card.getByRole("combobox", { name: "New task: planner", exact: true })).toHaveText(
    "Gemini 4 Neon",
  )
  await expect(effort).toHaveText("High")
  // The keys on a list the keyboard opened: wait for the list and its first option before End.
  await picker.focus()
  await page.keyboard.press("ArrowDown")
  await expect(page.getByRole("listbox")).toBeVisible()
  await expect(page.getByRole("option", { name: "Antigravity", exact: true })).toBeFocused()
  await page.keyboard.press("Home")
  await expect(page.getByRole("option", { name: "Claude Code", exact: true })).toBeFocused()
  await page.keyboard.press("End")
  await expect(page.getByRole("option", { name: "GitHub Copilot", exact: true })).toBeFocused()
  await page.keyboard.press("Home")
  await expect(page.getByRole("option", { name: "Claude Code", exact: true })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(picker).toHaveText("Claude Code")
  await expect(card.getByRole("combobox", { name: "New task: effort", exact: true })).toBeVisible()
  await expect(card.getByText("Continue an existing App session", { exact: true })).toHaveCount(0)
  await expect(
    card.getByRole("checkbox", { name: "Use its conversation and settings", exact: true }),
  ).toHaveCount(0)
  const start = card.getByRole("button", { name: "Start planning", exact: true })
  await expect(start).toBeEnabled()
  const button = await start.boundingBox()
  const viewport = page.viewportSize()
  if (button === null || viewport === null) throw new Error("Start has no visible viewport")
  expect(button.y).toBeGreaterThanOrEqual(0)
  expect(button.y + button.height).toBeLessThanOrEqual(viewport.height)
  // Any other agent runs in the person's terminal: one prompt, no agent, model or branch fields.
  await expect(card.getByRole("radio", { name: "In the App", exact: true })).toBeEnabled()
  await card.getByRole("radio", { name: "In my own agent", exact: true }).click()
  await expect(card.getByRole("button", { name: "Start planning", exact: true })).toHaveCount(0)
  await expect(card.getByRole("button", { name: "Copy this prompt", exact: true })).toBeVisible()
  await expect(card.getByTestId("new-task-command")).toHaveText(
    `Using QualityLayer in the terminal, start feature: ${draft}`,
  )
  for (const name of ["agent", "model", "effort", "branch"])
    await expect(card.getByRole("combobox", { name: `New task: ${name}` })).toHaveCount(0)
  await expect(card.getByTestId("handoff-path")).toHaveAttribute("data-path", "/demo/acme/platform")
  await expect(field).toHaveValue(draft)
  await page.screenshot({ path: info.outputPath("new-task-other-terminal.png"), fullPage: true })
  await card.getByRole("radio", { name: "In the App", exact: true }).click()
  await expect(picker).toHaveText("Claude Code")
  await expect(card.getByRole("button", { name: "Start planning", exact: true })).toBeEnabled()
  await geometry(page)
  await accessible(page)
  await page.screenshot({ path: info.outputPath("new-task-choices.png"), fullPage: true })
})
