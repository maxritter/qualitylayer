import type { Page } from "@playwright/test"
import { accessible, expect, geometry, test } from "./fixtures.ts"
import { animationsSettled, openMoment } from "./task-helpers.ts"

// The Agent tab shows the built-in agent. A plain terminal and running outside QualityLayer are quiet
// secondary actions, and a plain terminal always leads back to the agent in one click.
const modes = ["Run here", "Terminal", "Hand off"]

async function noModeSwitch(page: Page) {
  for (const name of modes)
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0)
}

for (const moment of ["plan-approve", "now", "verify-checking"]) {
  test(`a task's Agent tab leads with the agent and keeps a plain terminal one click away in ${moment}`, async ({
    page,
  }, info) => {
    await openMoment(page, moment)
    await expect(page.getByTestId("right-sidebar").getByRole("tab")).toHaveText([
      /^Claude Code/,
      /^Terminal$/,
      /^Files/,
    ])
    await page.getByRole("tab", { name: "Terminal", exact: true }).click()
    const launch = page.getByTestId("task-agent-launch")
    // Beside an agent at work or a decision the start is never the filled button; while an agent is on
    // the task it waits behind a fold.
    const works = moment !== "plan-approve"
    const another = launch.getByText("Start another agent here", { exact: true })
    await expect(another).toHaveCount(works ? 1 : 0)
    if (works) await another.click()
    await expect(launch.getByRole("button", { name: "Start here", exact: true })).toBeVisible()
    await expect(launch.locator(".q-btn.primary")).toHaveCount(0)
    await noModeSwitch(page)
    const links = launch.getByRole("group", { name: "Other ways to work" })
    await expect(links.getByRole("button")).toHaveText([
      "Open a plain terminal",
      "Run it in my own agent",
    ])
    await page.screenshot({ path: info.outputPath(`${moment}-launch.png`) })

    // Running outside QualityLayer: the task request and its folder, in the Start dialog's wording.
    await links.getByRole("button", { name: "Run it in my own agent" }).click()
    const dialog = page.getByRole("dialog", { name: "Run it in my own agent" })
    await expect(dialog.getByRole("button", { name: "Copy task request" })).toBeVisible()
    await expect(dialog.getByRole("region", { name: "Request for your agent" })).toContainText(
      "Using QualityLayer in the terminal,",
    )
    await animationsSettled(page)
    await accessible(page)
    await page.screenshot({ path: info.outputPath(`${moment}-outside.png`) })
    await page.keyboard.press("Escape")
    await expect(dialog).toBeHidden()
    await animationsSettled(page)

    // The session menu offers the same two ways to work.
    await page.getByRole("button", { name: "Agent controls", exact: true }).click()
    await expect(page.getByRole("menuitem", { name: "Open a plain terminal" })).toBeVisible()
    await expect(page.getByRole("menuitem", { name: "Run it in my own agent…" })).toBeVisible()
    await page.screenshot({ path: info.outputPath(`${moment}-menu.png`) })
    await page.getByRole("menuitem", { name: "Open a plain terminal" }).click()

    const shell = page.locator('[data-run-active="true"]')
    await expect(shell.getByText("Synthetic project shell", { exact: false })).toBeVisible()
    await expect(shell.getByRole("button", { name: "Send the request" })).toHaveCount(0)
    await shell
      .locator("[data-terminal-surface]")
      .evaluate((node) => Reflect.set(window, "workspaceShell", node))
    await noModeSwitch(page)
    const bar = page.getByRole("toolbar", { name: "Plain terminal" })
    await expect(bar.getByRole("button", { name: "Back to the agent" })).toBeVisible()
    // The agent's Conversation / Terminal switch redraws the agent; a plain terminal has none.
    await expect(page.getByRole("tab", { name: "Terminal", exact: true })).toHaveAttribute(
      "aria-disabled",
      "true",
    )
    const panel = page.getByTestId("right-sidebar")
    const top = await panel.locator(".rs-top").boundingBox()
    const barBox = await bar.boundingBox()
    expect(top).not.toBeNull()
    expect(barBox).not.toBeNull()
    expect(Math.abs((barBox?.y ?? 0) - ((top?.y ?? 0) + (top?.height ?? 0)))).toBeLessThanOrEqual(2)
    const back = await bar.getByRole("button", { name: "Back to the agent" }).boundingBox()
    expect((back?.x ?? 0) + (back?.width ?? 0)).toBeLessThanOrEqual(
      (barBox?.x ?? 0) + (barBox?.width ?? 0) + 1,
    )
    await geometry(page)
    await accessible(page)
    await page.screenshot({ path: info.outputPath(`${moment}-shell.png`) })

    // Back to the agent keeps the shell running; returning is one click on the card.
    await bar.getByRole("button", { name: "Back to the agent" }).click()
    await expect(shell).toBeHidden()
    await expect(launch).toBeVisible()
    await launch.getByRole("button", { name: "Return to the plain terminal" }).click()
    const surface = page.locator('[data-run-active="true"] [data-terminal-surface]')
    await expect(surface).toBeVisible()
    expect(await surface.evaluate((node) => node === Reflect.get(window, "workspaceShell"))).toBe(
      true,
    )

    // Navigation keeps the shell, as before.
    await page.getByRole("tab", { name: /^Files/ }).click()
    await expect(surface).toBeHidden()
    await page.getByRole("tab", { name: "Terminal", exact: true }).click()
    await expect(surface).toBeVisible()
    await page.evaluate(() => {
      location.hash = "#/"
    })
    await expect(page.getByTestId("home")).toBeVisible()
    await expect(page.getByTestId("agent-window")).toBeHidden()
    await page.evaluate(() => {
      location.hash = "#/task/demo"
    })
    await expect(page.getByTestId("task-view")).toBeVisible()
    // The task reopens on the shell: its tab is selected and off (a plain terminal has no views), so
    // there is nothing to click and the shell itself is already drawn.
    await expect(page.getByRole("tab", { name: "Terminal", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    )
    await expect(surface).toBeVisible()
    expect(await surface.evaluate((node) => node === Reflect.get(window, "workspaceShell"))).toBe(
      true,
    )

    // Close terminal ends the shell and returns to the agent.
    await page.getByRole("button", { name: "Agent controls", exact: true }).click()
    await expect(page.getByRole("menuitem", { name: "Back to the agent" })).toBeVisible()
    await expect(page.getByRole("menuitem", { name: "Stop session", exact: true })).toHaveCount(0)
    await page.getByRole("menuitem", { name: "Close terminal", exact: true }).click()
    await expect(launch.getByRole("button", { name: "Open a plain terminal" })).toBeVisible()
    await expect(surface).toBeHidden()
    await expect(page.getByRole("button", { name: "Approve Plan", exact: true })).toHaveCount(
      moment === "plan-approve" ? 1 : 0,
    )
  })
}

test("an artifact's Agent tab leads with the agent; its plain terminal leads back in one click", async ({
  page,
}, info) => {
  await page.goto("/app-demo/#/artifact/web/.qualitylayer%2Fartifacts%2Fapp-model%2Findex.html")
  const tab = page.getByRole("tab", { name: "Terminal", exact: true })
  const show = page.getByRole("button", { name: /Show the agent and files$/ })
  await expect(show.or(tab).filter({ visible: true }).first()).toBeVisible()
  if (await show.isVisible()) await show.click()
  await tab.click()
  const card = page.getByRole("region", { name: /^Agent for / })
  await expect(card.getByRole("button", { name: "Start here" })).toBeVisible()
  await noModeSwitch(page)
  await card.getByRole("textbox", { name: "What would you like to change?" }).fill("Tighten rows")
  await page.screenshot({ path: info.outputPath("artifact-launch.png") })

  await card.getByRole("button", { name: "Run it in my own agent" }).click()
  const dialog = page.getByRole("dialog", { name: "Run it in my own agent" })
  await expect(dialog.getByRole("textbox", { name: "What would you like to change?" })).toHaveValue(
    "Tighten rows",
  )
  await expect(dialog.getByRole("button", { name: "Copy request" })).toBeVisible()
  await animationsSettled(page)
  await accessible(page)
  await page.screenshot({ path: info.outputPath("artifact-outside.png") })
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
  // The closing backdrop still covers the page while it fades.
  await animationsSettled(page)

  await card.getByRole("button", { name: "Open a plain terminal" }).click()
  const bar = page.getByRole("toolbar", { name: "Plain terminal" })
  await expect(bar.getByRole("button", { name: "Back to the agent" })).toBeVisible()
  const surface = page.locator('[data-run-active="true"] [data-terminal-surface]')
  await expect(surface).toBeVisible()
  await noModeSwitch(page)
  await geometry(page)
  await accessible(page)
  await page.screenshot({ path: info.outputPath("artifact-shell.png") })
  await bar.getByRole("button", { name: "Back to the agent" }).click()
  await expect(card.getByRole("textbox", { name: "What would you like to change?" })).toHaveValue(
    "Tighten rows",
  )
  await page.getByRole("button", { name: "Agent controls", exact: true }).click()
  await expect(page.getByRole("menuitem", { name: "Return to the plain terminal" })).toContainText(
    "Running",
  )
  await page.screenshot({ path: info.outputPath("artifact-menu.png") })
  await page.getByRole("menuitem", { name: "Return to the plain terminal" }).click()
  await expect(surface).toBeVisible()
})
