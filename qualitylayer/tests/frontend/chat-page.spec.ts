import { expect, geometry, test } from "./fixtures.ts"

test("Chat fills its task area and switches one session between Conversation and Terminal", async ({
  page,
}) => {
  const errors: string[] = []
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text())
  })
  await page.goto("/app-demo/?chat=running&native-agent=codex#/task/demo")
  const chat = page.getByTestId("chat-page")
  await expect(chat).toBeVisible()
  await expect(page.getByTestId("right-sidebar")).toHaveCount(0)
  await expect(page.getByRole("navigation", { name: /task.s steps/i })).toHaveCount(0)
  const session = page.getByTestId("agent-window").filter({ visible: true })
  await expect(session).toHaveCount(1)
  const id = await session.getAttribute("id")
  await page.getByRole("radio", { name: "Terminal", exact: true }).click()
  await expect(session).toHaveAttribute("data-view", "terminal")
  await page.getByRole("radio", { name: "Conversation", exact: true }).click()
  await expect(session).toHaveAttribute("data-view", "conversation")
  expect(await session.getAttribute("id")).toBe(id)
  await page.getByRole("log", { name: "Codex conversation" }).evaluate((node) => {
    node.scrollTop = 0
  })
  await page.getByRole("button", { name: "Open chat-plan.md", exact: true }).click()
  const reader = page.getByRole("dialog", { name: "chat-plan.md" })
  await expect(reader.getByText("Usage export plan", { exact: true })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(reader).toBeHidden()
  await page.getByRole("button", { name: "Convert to task", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Convert to task" })
  await dialog.getByRole("radio", { name: "Feature", exact: true }).click()
  await dialog.getByRole("button", { name: "Start the Plan", exact: true }).click()
  await expect(chat).toHaveCount(0)
  await expect(page.getByRole("navigation", { name: /task.s steps/i })).toBeVisible()
  await geometry(page)
  expect(errors).toEqual([])
})

test("Chat promotion waits for a running slice", async ({ page }) => {
  await page.goto("/app-demo/?chat=helpers#/task/demo")
  await page.getByRole("button", { name: "Convert to task", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Convert to task" })
  await expect(
    dialog.getByText("An agent is still working here: let it finish or stop it first"),
  ).toBeVisible()
  await expect(dialog.getByRole("button", { name: "Start the Plan", exact: true })).toBeDisabled()
})
