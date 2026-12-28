import type { Locator } from "@playwright/test"
import { accessible, expect, geometry, openNavigation, test } from "./fixtures.ts"
import { animationsSettled, openMoment } from "./task-helpers.ts"

async function expectBuildFieldLayout(card: Locator) {
  const width = await card.getByTestId("agent-launch-fields").evaluate((node) => {
    const style = getComputedStyle(node)
    return node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
  })
  expect(width).toBeGreaterThan(0)
  const fields = []
  for (const name of ["Build: agent", "Build: build model", "Build: effort"]) {
    const field = card.getByRole("combobox", { name })
    await expect(field).toBeVisible()
    const box = await field.boundingBox()
    if (!box) throw new Error(`Missing build field bounds: ${name}`)
    fields.push(box)
  }
  const [agent, lead, effort] = fields
  if (!agent || !lead || !effort) throw new Error("Missing build field grid")
  if (width <= 380) {
    for (const [previous, next] of [
      [agent, lead],
      [lead, effort],
    ] as const) {
      expect(next.y).toBeGreaterThanOrEqual(previous.y + previous.height)
      expect(Math.abs(next.x - previous.x)).toBeLessThan(2)
      expect(Math.abs(next.width - previous.width)).toBeLessThan(2)
    }
  } else {
    expect(Math.abs(agent.y - lead.y)).toBeLessThan(2)
    expect(lead.x).toBeGreaterThanOrEqual(agent.x + agent.width)
    if (width <= 520) {
      expect(effort.y).toBeGreaterThanOrEqual(agent.y + agent.height)
      expect(Math.abs(effort.x - agent.x)).toBeLessThan(2)
      expect(Math.abs(effort.width - agent.width)).toBeLessThan(2)
    } else {
      expect(Math.abs(lead.y - effort.y)).toBeLessThan(2)
      expect(effort.x).toBeGreaterThanOrEqual(lead.x + lead.width)
    }
  }

  const fold = card.getByTestId("subagent-fold")
  await expect(fold).toHaveJSProperty("open", false)
  const picker = fold.getByRole("combobox", {
    name: "Build subagent model",
    exact: true,
    includeHidden: true,
  })
  await expect(picker).toBeHidden()
  await fold.locator("summary").click()
  await expect(fold).toHaveJSProperty("open", true)
  await expect(picker).toBeVisible()
  await picker.scrollIntoViewIfNeeded()
  await expect(picker).toBeInViewport()
  const box = await picker.boundingBox()
  const cardBox = await card.boundingBox()
  if (!box || !cardBox) throw new Error("Missing subagent picker bounds")
  expect(box.width).toBeLessThanOrEqual(240)
  expect(box.x).toBeGreaterThanOrEqual(cardBox.x)
  expect(box.x + box.width).toBeLessThanOrEqual(cardBox.x + cardBox.width)
  await fold.locator("summary").click()
  await expect(fold).toHaveJSProperty("open", false)
  await expect(picker).toBeHidden()
}

test("direct New task choices preserve the request through closing and reopening", async ({
  page,
}, info) => {
  await page.goto("/app-demo/?moment=impl-start#/home")
  await openNavigation(page)
  await page.getByRole("button", { name: "New", exact: true }).click()
  await page.getByRole("menuitem", { name: /^Task/ }).click()
  const card = page.getByTestId("new-task")
  const field = card.getByTestId("new-task-field")
  await field.fill("Keep this unsent request while I choose")
  // The current New task keeps all planner choices beside the request.
  await expect(card.getByRole("combobox", { name: "New task: agent" })).toBeVisible()
  await expect(card.getByRole("combobox", { name: "New task: planner" })).toBeVisible()
  await expect(card.getByRole("combobox", { name: "New task: effort" })).toBeVisible()
  await expect(card.getByRole("combobox", { name: "New task: branch" })).toBeVisible()
  await animationsSettled(page)
  for (const label of ["New task: agent", "New task: planner", "New task: effort"]) {
    const bounds = await card.getByRole("combobox", { name: label }).boundingBox()
    expect(bounds?.height).toBe(32)
  }
  // Said once, in one quiet line (never an amber notice), whatever the setting is.
  await expect(card.getByTestId(/^permissions-/)).toHaveCount(1)
  await expect(card.getByTestId(/^permissions-/)).toContainText(/prompts/)
  await card.getByRole("combobox", { name: "New task: agent" }).click()
  await page.getByRole("option", { name: "Codex", exact: true }).click()
  await card.getByRole("radio", { name: "In my own agent", exact: true }).click()
  await expect(card.getByTestId("new-task-command")).toHaveText(
    "Using QualityLayer in the terminal, start feature: Keep this unsent request while I choose",
  )
  // The kind decides the words the agent starts with.
  await card.getByRole("radio", { name: "Bugfix", exact: true }).click()
  await expect(card.getByTestId("new-task-command")).toHaveText(
    "Using QualityLayer in the terminal, start bug: Keep this unsent request while I choose",
  )
  await card.getByRole("radio", { name: "Feature", exact: true }).click()
  // The terminal session picks its own agent, model, effort and branch; the project only names the folder.
  for (const name of ["agent", "model", "effort", "branch"])
    await expect(card.getByRole("combobox", { name: `New task: ${name}` })).toHaveCount(0)
  await expect(card.getByRole("button", { name: "Copy this prompt", exact: true })).toBeVisible()
  await expect(field).toHaveValue("Keep this unsent request while I choose")
  await geometry(page)
  await accessible(page)
  await page.screenshot({ path: info.outputPath("new-task.png"), fullPage: true })
  await card.getByRole("button", { name: "Close", exact: true }).click()
  await openNavigation(page)
  await page.getByRole("button", { name: "New", exact: true }).click()
  await page.getByRole("menuitem", { name: /^Task/ }).click()
  await expect(page.getByTestId("new-task-field")).toHaveValue(
    "Keep this unsent request while I choose",
  )
})

test("the approved build dialog keeps open choices and a reachable footer", async ({
  page,
}, info) => {
  await openMoment(page, "plan-approve")
  await page.getByRole("button", { name: "Approve Plan", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Start the build", exact: true })
  await expect(dialog).toBeVisible()
  const card = dialog.getByTestId("implement-start")
  await expect(card.locator("details.q-start-context, details.q-launch-options-fold")).toHaveCount(
    0,
  )
  const agent = card.getByRole("combobox", { name: "Build: agent" })
  await agent.click()
  await page.getByRole("option", { name: "Claude Code", exact: true }).click()
  await expectBuildFieldLayout(card)
  await expect(card.getByRole("region", { name: "Files for the build", exact: true })).toBeVisible()
  await expect(card.getByText("Workspace", { exact: true })).toBeVisible()
  const approve = card.getByRole("button", { name: "Approve & start", exact: true })
  await expect(approve).toBeInViewport()
  expect(
    await approve.evaluate((node) => {
      const box = node.getBoundingClientRect()
      return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
    }),
  ).toBe(true)
  await page.screenshot({ path: info.outputPath("build-open-dialog.png"), fullPage: true })

  await agent.click()
  await page.getByRole("option", { name: "Codex", exact: true }).click()
  await expect(card.getByRole("combobox", { name: "Build: build model" })).toContainText(
    "GPT-6.3 Astra",
  )
  const workers = card.getByTestId("subagent-fold")
  if ((await workers.getAttribute("open")) === null) await workers.locator("summary").press("Enter")
  await expect(workers.getByRole("combobox", { name: "Build subagent model" })).toContainText(
    "GPT-6.2 Sol",
  )
  await card.getByRole("radio", { name: "In my own agent", exact: true }).click()
  await expect(card.getByRole("combobox", { name: "Build: agent" })).toHaveCount(0)
  await expect(card.getByRole("combobox", { name: "Build: build model" })).toHaveCount(0)
  // In my own agent is one prompt box with its button (no fold, no footer button); from the Plan's
  // approval that button approves and copies.
  await expect(card.getByTestId("outside-continue")).toBeVisible()
  await expect(card.getByTestId("start-command")).toBeVisible()
  await expect(card.getByTestId("step-main")).toHaveCount(0)
  await expect(card.getByRole("button", { name: "Approve and copy", exact: true })).toBeInViewport()
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
})
