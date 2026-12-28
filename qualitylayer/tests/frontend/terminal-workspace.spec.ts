import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"
import { accessible, expect, geometry, test } from "./fixtures.ts"

test("Agent tab navigation keeps one lead view mounted and the shared splitter keyboard accessible", async ({
  page,
}) => {
  await page.goto("/app-demo/?moment=now&run=running#/task/demo")
  const dock = page.getByTestId("agent-window").filter({ visible: true })
  const tabs = page.getByRole("tablist", {
    name: "Conversation, Terminal and Files",
    exact: true,
  })
  // The first tab is the conversation; it shows the agent it talks to and that this one works.
  await expect(tabs.getByRole("tab")).toHaveText([
    /^Claude Code\s*working$/,
    /^Terminal$/,
    /^Files/,
  ])
  await expect(tabs.getByRole("tab").first()).toHaveAccessibleName(CONVERSATION_TAB)
  const agent = tabs.getByRole("tab", { name: "Terminal", exact: true })
  const surface = dock.locator("[data-terminal-surface]")
  const viewSwitch = page
    .getByRole("complementary", { name: "Conversation, Terminal and Files", exact: true })
    .getByRole("tablist", { name: "Conversation, Terminal and Files", exact: true })
    .filter({ visible: true })
  await expect(viewSwitch).toHaveCount(1)
  await expect(viewSwitch.getByRole("tab", { name: CONVERSATION_TAB })).toHaveAttribute(
    "aria-selected",
    "true",
  )
  await viewSwitch.getByRole("tab", { name: "Terminal", exact: true }).click()
  await expect(surface).toBeVisible()
  await surface.evaluate((node) => Reflect.set(window, "firstTerminalView", node))
  await expect(dock.getByRole("tablist", { name: "Terminal sessions" })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "New terminal", exact: true })).toHaveCount(0)
  await agent.click()
  await expect(agent).toBeFocused()
  await page.keyboard.press("ArrowRight")
  await expect(tabs.getByRole("tab", { name: /^Files/ })).toBeFocused()
  await expect(dock).toBeHidden()
  await page.keyboard.press("Home")
  await expect(tabs.getByRole("tab", { name: CONVERSATION_TAB })).toBeFocused()
  await page.keyboard.press("End")
  await expect(tabs.getByRole("tab", { name: /^Files/ })).toBeFocused()
  await page.keyboard.press("ArrowLeft")
  await expect(agent).toBeFocused()
  await expect(agent).toHaveAttribute("aria-selected", "true")
  expect(await surface.evaluate((node) => node === Reflect.get(window, "firstTerminalView"))).toBe(
    true,
  )
  const splitter = page.getByRole("separator", { name: "Resize sidebar width", exact: true })
  for (
    let step = 0;
    step < 8 && !(await splitter.evaluate((node) => node === document.activeElement));
    step++
  )
    await page.keyboard.press("Shift+Tab")
  await expect(splitter).toBeFocused()
  const width = Number(await splitter.getAttribute("aria-valuenow"))
  await page.keyboard.press("ArrowLeft")
  await expect(splitter).toHaveAttribute("aria-valuenow", String(width + 10))
  await expect(page.locator("[data-terminal-surface]")).toHaveCount(1)
  await geometry(page)
  await accessible(page)
})

test("sidebar close and Agent reopen retain the lead through responsive sizing and appearance", async ({
  page,
}, info) => {
  await page.goto("/app-demo/?moment=now&run=running#/task/demo")
  const dock = page.getByTestId("agent-window").filter({ visible: true })
  await expect(dock).toBeVisible()
  const viewSwitch = page
    .getByRole("complementary", { name: "Conversation, Terminal and Files", exact: true })
    .getByRole("tablist", { name: "Conversation, Terminal and Files", exact: true })
    .filter({ visible: true })
  await expect(viewSwitch).toHaveCount(1)
  await viewSwitch.getByRole("tab", { name: "Terminal", exact: true }).click()
  const terminal = dock.locator("[data-terminal-surface]")
  await terminal.evaluate((node) => {
    Reflect.set(window, "retainedTerminal", node)
    node.scrollTop = 64
  })
  await page.getByRole("button", { name: "Hide the agent and files", exact: true }).click()
  await expect(page.getByTestId("agent-window")).toBeHidden()
  const reopen = page.getByRole("button", { name: /Show the agent and files$/ })
  await expect(reopen).toBeFocused()
  await reopen.click()
  await page.getByRole("tab", { name: "Terminal", exact: true }).click()
  await expect(dock).toBeVisible()
  expect(await terminal.evaluate((node) => node === Reflect.get(window, "retainedTerminal"))).toBe(
    true,
  )
  const controls = page.getByRole("button", { name: "Agent controls", exact: true })
  await expect(controls).toHaveCount(1)
  await controls.click()
  await page.getByRole("menuitem", { name: "Appearance…", exact: true }).click()
  await expect(page.getByRole("menu")).toHaveCount(0)
  await expect(dock.getByRole("region", { name: "Appearance", exact: true })).toBeVisible()
  await accessible(page)
  await dock.getByRole("button", { name: "Close settings", exact: true }).click()
  await expect(controls).toBeFocused()
  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: width === 1024 ? 720 : 900 })
    await expect(dock).toHaveAttribute("data-position", "right")
    expect(
      await terminal.evaluate((node) => node === Reflect.get(window, "retainedTerminal")),
    ).toBe(true)
    await expect(page.getByRole("button", { name: "Full size", exact: true })).toHaveCount(0)
    await geometry(page)
    await accessible(page)
    await page.screenshot({ path: info.outputPath(`agent-retained-${width}.png`), fullPage: true })
  }
})

test("the single sidebar row keeps both mode targets visible at narrow and wide widths", async ({
  page,
}) => {
  await page.goto("/app-demo/?moment=now&run=running#/task/demo")
  const tabs = page.getByRole("tablist", {
    name: "Conversation, Terminal and Files",
    exact: true,
  })
  const conversation = tabs.getByRole("tab", { name: CONVERSATION_TAB })
  const terminal = tabs.getByRole("tab", { name: "Terminal", exact: true })
  const row = tabs.locator("..")
  const splitter = page.getByRole("separator", { name: "Resize sidebar width", exact: true })
  await splitter.focus()
  await page.keyboard.press("Home")
  await expect(splitter).toHaveAttribute("aria-valuenow", "320")
  await expect(conversation).toBeVisible()
  await expect(terminal).toBeVisible()
  await expect(conversation.getByText("Claude Code")).toBeVisible()
  await expect(terminal.getByText("Terminal", { exact: true })).not.toBeVisible()
  // The tab list itself takes no box, so the row around it says whether everything fits.
  const spills = () => row.evaluate((head) => head.scrollWidth > head.clientWidth + 1)
  expect(await spills()).toBe(false)
  expect((await row.boundingBox())?.height).toBeLessThanOrEqual(40)
  await terminal.click()
  await expect(terminal).toHaveAttribute("aria-selected", "true")
  await expect(terminal.getByText("Terminal", { exact: true })).toBeVisible()
  await splitter.focus()
  await page.keyboard.press("End")
  // With room the agent's name and state are whole.
  const face = conversation.getByText("Claude Code")
  await expect(face).toHaveText(/^Claude Code\s*working$/)
  expect(await face.evaluate((words) => words.scrollWidth > words.clientWidth + 1)).toBe(false)
  await expect(terminal.getByText("Terminal", { exact: true })).toBeVisible()
  expect(await spills()).toBe(false)
  await accessible(page)
})
