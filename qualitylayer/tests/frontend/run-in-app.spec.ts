import type { Page } from "@playwright/test"
import { openOptions } from "../helpers/launch-options.ts"
import { accessible, expect, geometry, openNavigation, test } from "./fixtures.ts"
import { openStartChoice } from "./task-helpers.ts"

async function capture(page: Page, frame: number): Promise<void> {
  await geometry(page)
  await accessible(page)
  await page.screenshot({ path: test.info().outputPath(`frame-${frame}.png`), fullPage: true })
}

async function openNew(page: Page): Promise<void> {
  await page.goto("/app-demo/?moment=impl-start#/home")
  await openNavigation(page)
  await page.getByRole("button", { name: "New", exact: true }).click()
  await page.getByRole("menuitem", { name: /^Task/ }).click()
  await page.getByTestId("new-task-field").fill("Add rate limits to the public API")
}

for (const [frame, terminal] of [
  [1, false],
  [2, true],
] as const) {
  test(`frame ${frame}: New task ${terminal ? "terminal" : "App"} choice`, async ({ page }) => {
    await openNew(page)
    const card = page.getByTestId("new-task")
    await card.getByRole("radio", { name: terminal ? "In my own agent" : "In the App" }).click()
    if (terminal) {
      await expect(card.getByTestId("new-task-copy")).toBeVisible()
      await expect(card.getByRole("button", { name: "Start planning", exact: true })).toHaveCount(0)
    } else {
      await expect(card.getByRole("button", { name: "Start planning", exact: true })).toBeDisabled()
      await card.getByRole("combobox", { name: "Project / folder", exact: true }).click()
      await page
        .getByRole("textbox", { name: "Search projects or folders" })
        .fill("/demo/acme/platform")
      await page.getByRole("option", { name: / · \/demo\/acme\/platform$/ }).click()
      await expect(card.getByRole("button", { name: "Start planning", exact: true })).toBeEnabled()
    }
    await capture(page, frame)
  })
}

for (const frame of [3, 4, 5]) {
  test(`frame ${frame}: Implement start choices`, async ({ page }) => {
    await openStartChoice(page, "impl-start")
    const card = page.getByTestId("implement-start")
    await openOptions(card)
    if (frame === 4) {
      await card.getByRole("combobox", { name: "Build: build model", exact: true }).click()
      await expect(page.getByRole("listbox")).toBeVisible()
      await page.keyboard.press("Escape")
      await expect(
        card.getByRole("combobox", { name: "Build permissions", exact: true }),
      ).toHaveCount(0)
    }
    await card.getByRole("radio", { name: frame === 5 ? "In my own agent" : "In the App" }).click()
    if (frame === 5) {
      // Outside the App the footer has no button: the prompt box's one button copies.
      await expect(card.getByTestId("step-main")).toHaveCount(0)
      await expect(card.locator(".q-launch-prompt-inline button")).toContainText(/copy/i)
    } else {
      await expect(card.getByTestId("step-main")).toBeVisible()
      await expect(card.getByTestId("step-main")).toContainText("Start the build")
    }
    await capture(page, frame)
  })
}

const windows = [
  [6, "starting"],
  [7, "folded"],
  [8, "running"],
  [9, "settings"],
  [10, "waiting"],
  [11, "watching"],
  [12, "stopped"],
] as const
test("terminal appearance controls keep the session mounted and restore keyboard focus", async ({
  page,
}) => {
  await page.goto("/app-demo/?moment=now&run=running#/task/demo")
  const dock = page.getByTestId("agent-window")
  const button = page.getByRole("button", { name: "Agent controls", exact: true })
  await button.click()
  await page.getByRole("menuitem", { name: "Appearance…", exact: true }).click()
  await expect(page.getByRole("menu")).toHaveCount(0)
  const panel = dock.getByRole("region", { name: "Appearance", exact: true })
  await panel.getByRole("button", { name: "Increase font size" }).click()
  await expect(panel.getByText("14 px")).toBeVisible()
  const font = panel.getByRole("textbox", { name: "Font", exact: true })
  await font.fill("Menlo")
  await font.press("Enter")
  await panel.getByRole("combobox", { name: "Line spacing" }).click()
  await page.getByRole("option", { name: "Relaxed", exact: true }).click()
  await panel.getByRole("combobox", { name: "Colours" }).click()
  await page.getByRole("option", { name: "Dark", exact: true }).click()
  await geometry(page)
  await accessible(page)
  await panel.getByRole("combobox", { name: "Colours" }).press("Escape")
  await expect(panel).toHaveCount(0)
  await expect(button).toBeFocused()
  await button.click()
  await page.getByRole("menuitem", { name: "Appearance…", exact: true }).click()
  await expect(page.getByRole("menu")).toHaveCount(0)
  await expect(panel.getByText("14 px")).toBeVisible()
  await expect(font).toHaveValue("Menlo")
  await panel.getByRole("button", { name: "Reset appearance" }).click()
  await expect(panel.getByText("13 px")).toBeVisible()
  await expect(font).toHaveValue("")
  await expect(panel.getByRole("combobox", { name: "Colours" })).toHaveText("Follow the App")
  await page.screenshot({ path: test.info().outputPath("terminal-appearance.png"), fullPage: true })
})
for (const [frame, moment] of windows) {
  test(`frame ${frame}: ${moment} window`, async ({ page }) => {
    await page.goto(`/app-demo/?moment=now&run=${moment}#/task/demo`)
    const dock = page.getByTestId("agent-window")
    if (frame === 12) {
      await expect(dock).toBeHidden()
      const recovery = page.locator(".q-task-agent-empty")
      await expect(recovery).toBeVisible()
      await expect(recovery).toContainText("Codex stopped")
      await expect(recovery).toContainText("Your task, draft and current work are kept.")
      for (const name of [
        "Continue previous session",
        "Continue in another agent…",
        "Read previous conversation",
      ])
        await expect(recovery.getByRole("button", { name, exact: true })).toBeVisible()
      await expect(page.locator("[data-terminal-surface]").filter({ visible: true })).toHaveCount(0)
      await capture(page, frame)
      return
    }
    await expect(dock).toBeVisible()
    await expect(dock).toHaveAttribute("data-task-agent", "true")
    await expect(dock).toHaveAttribute("data-folded", "false")
    await expect(dock.getByRole("tablist", { name: "Terminal sessions" })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Full size", exact: true })).toHaveCount(0)
    if (frame === 7) {
      await page.getByRole("tab", { name: "Terminal", exact: true }).click()
      await page.getByRole("button", { name: "Hide the agent and files", exact: true }).click()
      await expect(dock).toBeHidden()
      await page.getByRole("button", { name: /Show the agent and files$/ }).click()
      await expect(page.getByRole("tab", { name: "Terminal", exact: true })).toHaveAttribute(
        "aria-selected",
        "true",
      )
      await expect(dock).toBeVisible()
    }
    if (frame === 6) {
      const viewSwitch = page
        .getByRole("complementary", {
          name: "Conversation, Terminal and Files",
          exact: true,
        })
        .getByRole("tablist", { name: "Conversation, Terminal and Files", exact: true })
        .filter({ visible: true })
      await expect(viewSwitch).toHaveCount(1)
      await viewSwitch.getByRole("tab", { name: "Terminal", exact: true }).click()
      await expect(dock).toContainText("Starting")
      await expect(dock.getByRole("button", { name: /^Interrupt/ })).toHaveCount(0)
    }
    if (frame === 8) {
      await page.getByRole("button", { name: "Agent controls", exact: true }).click()
      await expect(page.getByRole("menuitem", { name: /^Interrupt/ })).toBeVisible()
      await page.getByRole("menuitem", { name: "Session information", exact: true }).click()
      await expect(page.getByRole("dialog", { name: "Session information" })).toBeVisible()
      await expect(page.getByRole("dialog", { name: "Session information" })).toHaveCSS(
        "opacity",
        "1",
      )
      await accessible(page)
      await page.keyboard.press("Escape")
      await expect(page.getByRole("dialog", { name: "Session information" })).toHaveCount(0)
      await expect(page.getByRole("menu")).toHaveCount(0)
    }
    if (frame === 9) {
      const sheet = page.getByRole("dialog", { name: "Session settings", exact: true })
      await expect(sheet).toBeVisible()
      await expect(sheet.getByRole("button", { name: "Apply changes" })).toBeDisabled()
    }
    if (frame === 10) {
      // The approval card says it; the footer keeps no state word for it.
      await expect(dock.locator(".cv-state")).toHaveCount(0)
      await expect(dock.getByRole("region", { name: "Codex needs approval" })).toBeVisible()
    }
    if (frame === 11) {
      await expect(dock.getByRole("textbox", { name: "Message Codex", exact: true })).toBeDisabled()
      const viewSwitch = page
        .getByRole("complementary", {
          name: "Conversation, Terminal and Files",
          exact: true,
        })
        .getByRole("tablist", { name: "Conversation, Terminal and Files", exact: true })
        .filter({ visible: true })
      await expect(viewSwitch).toHaveCount(1)
      await viewSwitch.getByRole("tab", { name: "Terminal", exact: true }).click()
      const terminal = dock.locator("[data-terminal-surface]")
      await expect(terminal).toHaveCount(1)
      await expect(terminal).toBeVisible()
      await page.getByRole("button", { name: "Agent controls", exact: true }).click()
      await expect(page.getByRole("menuitem", { name: "Stop session", exact: true })).toBeVisible()
      await expect(page.getByRole("menuitem", { name: /^Interrupt/ })).toHaveCount(0)
      await expect(page.getByRole("menuitem", { name: /^Restart/ })).toHaveCount(0)
      await page.keyboard.press("Escape")
      await expect(page.getByRole("dialog", { name: "Session information" })).toHaveCount(0)
      await expect(page.getByRole("menu")).toHaveCount(0)
      expect(await page.evaluate(() => !document.activeElement?.closest(".q-run-terminal"))).toBe(
        true,
      )
    }
    await capture(page, frame)
  })
}

test("frame 15: run defaults stay usable", async ({ page }) => {
  await page.goto("/app-demo/?moment=now#/settings/agents")
  const card = page.getByTestId("agent-health")
  await expect(card).toBeVisible()
  // Where agents run is chosen at each launch; Settings holds no location choice.
  await expect(card.getByRole("radio", { name: "In the App" })).toHaveCount(0)
  await expect(card.getByRole("radiogroup", { name: "Where agents run by default" })).toHaveCount(0)
  // What happens when the App quits, and who may type, are the Sessions rules.
  await page.goto("/app-demo/?moment=now#/settings/sessions")
  const rules = page.getByTestId("session-rules")
  await expect(rules.getByRole("combobox", { name: "When you quit the App" })).toBeVisible()
  await expect(rules.getByRole("combobox", { name: "Who can type in a session" })).toBeVisible()
  await capture(page, 15)
})

test("public gallery: a synthetic billing task is ready to start with both launch choices", async ({
  page,
}) => {
  await page.goto("/app-demo/?gallery=implement-start&in=app#/task/demo")
  await page.getByRole("button", { name: "Start the build", exact: true }).click()
  const card = page.getByTestId("implement-start")
  await expect(card).toBeVisible({ timeout: 3_000 })
  await expect(page.getByTestId("task-view")).toContainText("Usage-based billing")
  await expect(card.getByRole("radio", { name: "In the App" })).toBeVisible()
  await expect(card.getByRole("button", { name: "Start the build", exact: true })).toBeVisible()
  await card.getByRole("radio", { name: "In my own agent" }).click()
  await expect(card.getByTestId("step-main")).toHaveCount(0)
  await expect(card.locator(".q-launch-prompt-inline button")).toContainText(/copy/i)
  await expect(page.locator("body")).not.toContainText("Beta.27 cheaper faster unstuck")
  await expect(page.locator("body")).not.toContainText("pilot-shell-qualitylayer")
  await capture(page, 16)
})
