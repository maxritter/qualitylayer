import { accessible, expect, geometry, test } from "./fixtures.ts"

test("actual Chat question cards, task list, Reader and workflow retain their destinations", async ({
  page,
}, info) => {
  const errors: { text: string; location: unknown }[] = []
  page.on("console", (message) => {
    if (message.type() === "error")
      errors.push({ text: message.text(), location: message.location() })
  })
  await page.goto(`/app-demo/?chat=question&native-agent=claude-code&chat-long=1#/task/demo`)
  await expect(page.getByTestId("chat-page")).toBeVisible()
  const panel = page.getByRole("region", {
    name: "Claude Code asks",
    exact: true,
  })
  await expect(panel).toBeVisible()
  await geometry(page)
  await accessible(page)
  await page.screenshot({ path: info.outputPath(`claude-code-question.png`) })
  await page.keyboard.press("1")
  await expect(panel.getByText("Columns", { exact: true })).toBeVisible()
  await page
    .getByRole("textbox", { name: "Message Claude Code" })
    .fill("Archived on and account status")
  await page.getByRole("button", { name: "Submit", exact: true }).click()
  await expect(panel).toHaveCount(0)
  const progress = page.getByRole("button", { name: /Tasks/ })
  await expect(progress).toContainText("1 of 3")
  await progress.click()
  await expect(
    page.getByText("Verify exports across long reporting periods and account names", {
      exact: true,
    }),
  ).toBeVisible()
  await geometry(page)
  await accessible(page)
  await page.screenshot({ path: info.outputPath(`claude-code-answered.png`) })
  await page.getByRole("radio", { name: "Terminal", exact: true }).click()
  await expect(page.getByTestId("agent-window").filter({ visible: true })).toHaveAttribute(
    "data-view",
    "terminal",
  )
  await page.getByRole("radio", { name: "Conversation", exact: true }).click()
  await page.getByRole("log").evaluate((node) => {
    node.scrollTop = 0
  })
  await page.getByRole("button", { name: "Open chat-plan.md", exact: true }).click()
  // The saved file is read in the conversation's place, under its own tab.
  const plan = page.getByRole("heading", { name: "Usage export plan", exact: true })
  await expect(plan).toBeVisible()
  await expect(page.getByTestId("markdown-tab")).toHaveAttribute("aria-current", "page")
  await page.screenshot({ path: info.outputPath(`claude-code-reader.png`) })
  await page.getByTestId("chat-tabs").getByRole("button", { name: "Chat", exact: true }).click()
  await expect(plan).toHaveCount(0)
  await page.getByRole("button", { name: "Convert to task", exact: true }).click()
  const promotion = page.getByRole("dialog", { name: "Convert to task" })
  await promotion.getByRole("radio", { name: "Bugfix", exact: true }).click()
  await promotion.getByRole("button", { name: "Start the Plan", exact: true }).click()
  await expect(page.getByTestId("chat-page")).toHaveCount(0)
  await expect(page.getByRole("navigation", { name: /task.s steps/i })).toBeVisible()
  await geometry(page)
  await page.screenshot({ path: info.outputPath(`claude-code-discuss.png`) })
  await page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  )
  await info.attach("browser-console-errors", {
    body: JSON.stringify(errors, null, 2),
    contentType: "application/json",
  })
  expect(errors).toEqual([])
})
