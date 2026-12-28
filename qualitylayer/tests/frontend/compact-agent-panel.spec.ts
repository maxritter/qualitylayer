import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"
import { accessible, expect, geometry, test } from "./fixtures.ts"

test.use({ hasTouch: true })

test("compact stopped Agent keeps recovery inside the sheet", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/app-demo/?moment=now&story&run=stopped#/task/demo")
  await page.getByRole("button", { name: /Show the agent and files$/ }).click()
  const dialog = page.getByRole("dialog", { name: "Conversation, Terminal and Files", exact: true })
  await dialog.getByRole("tab", { name: CONVERSATION_TAB }).click()
  const recovery = dialog.locator(".q-task-agent-empty")
  await expect(recovery).toBeVisible()
  await expect(recovery).toContainText("stopped")
  await expect(recovery).toContainText("Your task, draft and current work are kept.")
  const resume = recovery.getByRole("button", { name: "Continue previous session", exact: true })
  await resume.focus()
  await expect(resume).toBeFocused()
  await accessible(page)
})

for (const moment of ["now", "plan-work"]) {
  test(`${moment}: compact Agent stays inside the sheet and keeps its session and draft`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`/app-demo/?moment=${moment}&story&run=plan-ready#/task/demo`)
    const open = page.getByRole("button", { name: /Show the agent and files$/ })
    const dialog = page.getByRole("dialog", {
      name: "Conversation, Terminal and Files",
      exact: true,
    })
    if (!(await dialog.isVisible())) await open.click()
    await dialog.getByRole("tab", { name: "Terminal", exact: true }).click()
    await expect(dialog.locator("[data-terminal-surface]")).toBeVisible()
    await dialog.getByRole("tab", { name: CONVERSATION_TAB }).click()
    const dock = dialog.getByTestId("agent-window")
    await expect(dock).toBeVisible()
    const composer = dock.getByRole("textbox", { name: /^Message / })
    await composer.fill("Keep this compact draft")
    await expect(composer).toBeFocused()
    await dock.getByLabel("Attach files to your message").setInputFiles({
      name: "compact-draft.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Illustrative compact sidebar attachment"),
    })
    await expect(dock.getByText("compact-draft.txt", { exact: true })).toBeVisible()
    const field = await composer.elementHandle()
    const terminal = await dock.locator("[data-terminal-surface]").elementHandle()
    const attachment = await dock.locator("[data-terminal-surface]").getAttribute("data-attachment")
    await geometry(page)
    await accessible(page)
    await page.screenshot({ path: test.info().outputPath(`${moment}-compact.png`) })

    await dialog.getByRole("button", { name: "Close the sidebar", exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByTestId("agent-window")).toBeHidden()
    await open.click()
    await dialog.getByRole("tab", { name: CONVERSATION_TAB }).click()
    await expect(composer).toHaveValue("Keep this compact draft")
    await expect(dock.getByText("compact-draft.txt", { exact: true })).toBeVisible()
    expect(await composer.evaluate((node, original) => node === original, field)).toBe(true)
    expect(
      await dock
        .locator("[data-terminal-surface]")
        .evaluate((node, original) => node === original, terminal),
    ).toBe(true)
    await expect(dock.locator("[data-terminal-surface]")).toHaveAttribute(
      "data-attachment",
      attachment ?? "",
    )
    await composer.click()
    await expect(composer).toBeFocused()

    for (const name of ["Files"]) {
      await dialog.getByRole("tab", { name, exact: true }).click()
      await expect(dock).toBeHidden()
      await expect(dialog.locator(".rs-body")).toBeVisible()
    }
    await dialog.getByRole("tab", { name: CONVERSATION_TAB }).click()
    await dialog.getByRole("button", { name: "Close the sidebar", exact: true }).click()
    for (const width of [1024, 1440]) {
      await page.setViewportSize({ width, height: 1000 })
      await page.getByTestId("sidebar-button").click()
      const desktop = page.getByTestId("agent-window")
      await expect(desktop).toBeVisible()
      expect(await desktop.evaluate((node) => !!node.closest('[role="dialog"]'))).toBe(false)
      await expect(page.getByRole("textbox", { name: /^Message / })).toHaveValue(
        "Keep this compact draft",
      )
      expect(await desktop.evaluate((node) => getComputedStyle(node).position)).toBe("fixed")
      await geometry(page)
      await page.screenshot({ path: test.info().outputPath(`${moment}-${width}.png`) })
      await page.getByTestId("sidebar-button").click()
    }
  })
}
