// An agent that waits on its own start-up question (trust this folder) shows it only in its terminal.
// One surface carries the card: the Agent tab while it is in view, the task page only when the sidebar
// is closed; a plain start says nothing.

import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"
import { expect, test } from "./fixtures.ts"

const URL = (run: string) => `/app-demo/?moment=plan-approve&run=${run}#/task/demo`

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
