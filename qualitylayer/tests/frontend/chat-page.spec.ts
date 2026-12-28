import type { Page } from "@playwright/test"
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

test("Chat artifact chips keep their artifact viewer destination", async ({ page }) => {
  await page.goto("/app-demo/?chat=running&native-agent=codex#/task/demo")
  await expect(page.getByTestId("chat-page")).toBeVisible()
  await page.getByRole("log", { name: "Codex conversation" }).evaluate((node) => {
    node.scrollTop = 0
  })
  await page
    .getByRole("button", { name: "Open .qualitylayer/artifacts/app-model/index.html", exact: true })
    .click()
  await expect(page).toHaveURL(/#\/artifact\/platform\//)
  await expect(page.getByTestId("chat-page")).toHaveCount(0)
  await page.goBack()
  await expect(page.getByTestId("chat-page")).toBeVisible()
  await expect(page.getByTestId("agent-window").filter({ visible: true })).toHaveCount(1)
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

/** Archive, Restore and Delete are rows of More at every width (the header keeps no direct button). */
async function headerAction(page: Page, name: string) {
  const more = page.getByRole("button", { name: "More", exact: true })
  if ((await more.getAttribute("aria-expanded")) !== "true") await more.click()
  return page.getByRole("menuitem", { name, exact: true })
}
const closeMenu = async (page: Page) => {
  await page.keyboard.press("Escape")
}
/** Stop session lives in the agent chip's menu: open it, check the row, close it. */
const stopSessionEnabled = async (page: Page) => {
  await page.getByRole("button", { name: /^Agent status/ }).click()
  await expect(page.getByRole("menuitem", { name: /^Stop session/ })).toBeEnabled()
  await page.keyboard.press("Escape")
}

test("the Chat header keeps Archive in More and never folds Convert to task or the agent chip", async ({
  page,
}) => {
  await page.goto("/app-demo/?chat=running&native-agent=codex#/task/demo")
  const header = page.getByTestId("chat-header")
  for (const width of [1440, 1000, 700]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(header).toBeVisible()
    await expect(header.getByRole("button", { name: "Archive", exact: true })).toHaveCount(0)
    await expect(header.getByRole("button", { name: "More", exact: true })).toBeVisible()
    await expect(header.getByRole("button", { name: "Convert to task", exact: true })).toBeVisible()
    await expect(header.getByRole("button", { name: /^Agent status/ })).toBeVisible()
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(await headerAction(page, "Archive")).toBeEnabled()
})

for (const state of ["empty", "starting", "failed", "archived"]) {
  test(`Chat keeps ${state} sessions actionable`, async ({ page }) => {
    await page.goto(`/app-demo/?chat=${state}#/task/demo`)
    await expect(page.getByTestId("chat-page")).toBeVisible()
    await expect(page.getByTestId("right-sidebar")).toHaveCount(0)
    if (state === "empty") {
      // The Chat's agent shows signs of life in its own window: another one starts one click further.
      await page.getByText("Start another agent here", { exact: true }).click()
      await expect(page.getByRole("button", { name: "Start here", exact: true })).toBeEnabled()
    }
    if (state === "starting")
      await expect(page.getByTestId("agent-window").filter({ visible: true })).toHaveCount(1)
    if (state === "failed")
      await expect(
        page.getByRole("button", { name: "Continue previous session", exact: true }),
      ).toBeVisible()
    if (state === "archived") {
      const chat = page.getByTestId("chat-page")
      const archived = chat
        .getByRole("status")
        .filter({ hasText: "Archived · session still running" })
      const session = page.getByTestId("agent-window").filter({ visible: true })
      await expect(session).toHaveCount(1)
      const sessionId = await session.getAttribute("id")
      await expect(archived).toBeVisible()
      await expect(await headerAction(page, "Restore")).toBeEnabled()
      await closeMenu(page)
      await stopSessionEnabled(page)
      await expect(
        page.getByRole("button", { name: "Convert to task", exact: true }),
      ).toBeDisabled()
      await archived.getByRole("button", { name: "Restore task", exact: true }).click()
      await expect(archived).toHaveCount(0)
      await expect(await headerAction(page, "Restore")).toHaveCount(0)
      await expect(await headerAction(page, "Archive")).toBeEnabled()
      await closeMenu(page)
      await expect(page.getByRole("button", { name: "Convert to task", exact: true })).toBeEnabled()
      await expect(session).toHaveAttribute("id", sessionId as string)
      await stopSessionEnabled(page)
    }
  })
}
