// An agent that waits on its own start-up question (trust this folder) shows it only in its terminal.
// One surface carries the card: the Agent tab while it is in view, the task page only when the sidebar
// is closed; a plain start says nothing.

import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"
import { expect, test } from "./fixtures.ts"
import { accessibleWithin, tooltipsSettled } from "./task-helpers.ts"

const URL = (run: string) => `/app-demo/?moment=plan-approve&run=${run}#/task/demo`

test("a run at the trust question is named once, in the Agent tab", async ({ page }) => {
  await page.goto(URL("asking"))
  // The agent's own start-up prompt opens Terminal once; the person may go back to Conversation, which
  // then keeps the view (App Model: Native permissions in Conversation).
  await expect(page.getByTestId("agent-window")).toHaveAttribute("data-view", "terminal")
  await page.getByRole("tab", { name: CONVERSATION_TAB }).click()
  await expect(page.getByTestId("agent-window")).toHaveAttribute("data-view", "conversation")
  const cards = page.getByTestId("startup-prompt")
  await expect(cards).toHaveCount(1)
  const dock = page.getByTestId("agent-window").getByTestId("startup-prompt")
  await expect(page.getByTestId("startup-prompt-slot")).toHaveCount(0)
  await expect(dock).toBeVisible()
  await expect(dock).toContainText("Claude Code asks you to trust this folder")
  // The sentence about where to answer is the card's tooltip, not a second line.
  await expect(dock).toHaveAttribute("title", /Answer it in the terminal/)
  await expect(dock).toHaveAccessibleName("Claude Code is waiting for you in its terminal")
  // The conversation's state says where the answer goes, and the card sits wholly above the conversation.
  await expect(page.locator("#conversation-view")).toHaveAttribute(
    "data-state",
    "Waiting for you in its terminal",
  )
  const [card, conversation] = await Promise.all([
    dock.boundingBox(),
    page.locator("#conversation-view").boundingBox(),
  ])
  expect((card?.y ?? 0) + (card?.height ?? 0)).toBeLessThanOrEqual((conversation?.y ?? 0) + 1)
  // Nothing says the agent merely starts while it waits for this answer.
  await expect(page.getByTestId("agent-window")).not.toContainText("answer here if it asks")
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await tooltipsSettled(page)
  await accessibleWithin(page, "[data-testid=agent-window] [data-testid=startup-prompt]")
})

// The cursor landing in the terminal needs a live terminal, which the demo does not run; the real App's
// run shows it (xterm's input takes focus).
test("Answer in terminal says where to answer and opens the terminal", async ({ page }) => {
  await page.goto(URL("asking"))
  const dock = page.getByTestId("agent-window")
  const answer = dock.getByRole("button", { name: "Answer in terminal" })
  // The start-up prompt opens Terminal by itself; the card still says, visibly, where the answer goes.
  await expect(dock).toHaveAttribute("data-view", "terminal")
  await expect(dock.getByTestId("startup-prompt")).toHaveAttribute(
    "title",
    /Answer it in the terminal below/,
  )
  await expect(answer).toBeVisible()
  await answer.click()
  await expect(dock).toHaveAttribute("data-view", "terminal")
  // A person who went back to Conversation switches again with the same button.
  await page.getByRole("tab", { name: CONVERSATION_TAB }).click()
  await expect(dock).toHaveAttribute("data-view", "conversation")
  await answer.click()
  await expect(dock).toHaveAttribute("data-view", "terminal")
})

test("with the sidebar closed the page carries the card, and it opens the terminal", async ({
  page,
}) => {
  await page.goto(URL("asking"))
  await page.getByRole("button", { name: "Hide the agent and files", exact: true }).click()
  const onPage = page.getByTestId("startup-prompt-slot").getByTestId("startup-prompt")
  await expect(onPage).toBeVisible()
  // One card the person can see: the closed sidebar's copy is not drawn.
  await expect(page.locator("[data-testid=startup-prompt]:visible")).toHaveCount(1)
  await onPage.getByRole("button", { name: "Answer in terminal" }).click()
  await expect(page.getByTestId("agent-window")).toHaveAttribute("data-view", "terminal")
})

test("a plain start carries no card, and its terminal footer reads Starting", async ({ page }) => {
  await page.goto(URL("starting"))
  const dock = page.getByTestId("agent-window")
  await expect(dock).toBeVisible()
  await expect(page.getByTestId("startup-prompt")).toHaveCount(0)
  await page.getByRole("tab", { name: "Terminal", exact: true }).click()
  await expect(dock).toContainText("Starting · answer here if it asks")
})
