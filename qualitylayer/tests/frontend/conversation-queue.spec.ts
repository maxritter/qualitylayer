// A message sent while the agent works waits in the Conversation's queue: "Interrupt and send" sends it
// now, "Remove from queue" gives its words back to the composer. Drawn in the three desktop projects.
import type { Page } from "@playwright/test"
import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"
import { accessible, expect, geometry, test } from "./fixtures.ts"

const RUNNING = "/app-demo/?moment=now&run=plan-ready#/task/demo"
const WORDS = "Also check the refund path."

const composerOf = (page: Page) => page.getByRole("textbox", { name: "Message Claude Code" })
const queueOf = (page: Page) => page.getByRole("list", { name: "Messages waiting to appear" })

async function queueOne(page: Page, words = WORDS) {
  await page.addInitScript(() =>
    localStorage.setItem("qualitylayer-conversation-delivery", "queue"),
  )
  await page.goto(RUNNING)
  await expect(page.getByRole("log", { name: "Claude Code conversation" })).toBeVisible()
  await composerOf(page).fill(words)
  await page.keyboard.press("Enter")
  await expect(queueOf(page)).toBeVisible()
}

/** Where a screenshot goes when a review asks for them (QL_SHOT_DIR); the check itself needs none. */
async function shot(page: Page, name: string) {
  const dir = process.env.QL_SHOT_DIR
  if (!dir) return
  await page.screenshot({ path: `${dir}/${name}.png` })
}

test("Appearance saves the delivery choice and switching views keeps an explicit queue", async ({
  page,
}) => {
  await page.goto(RUNNING)
  await expect(page.getByRole("log", { name: "Claude Code conversation" })).toBeVisible()
  await page.getByRole("button", { name: "Agent controls", exact: true }).click()
  await page.getByRole("menuitem", { name: "Appearance…", exact: true }).click()
  const appearance = page.getByRole("region", { name: "Appearance", exact: true })
  const delivery = appearance.getByRole("combobox", {
    name: /^Messages while working(?: \(changed from default\))?$/,
  })
  await expect(delivery).toHaveText("Steer at next step")
  await page.evaluate(async () => {
    await Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => {})),
    )
  })
  await geometry(page)
  await shot(page, "delivery-default")
  await delivery.click()
  await expect(
    page.getByRole("option", { name: "Queue until the turn ends", exact: true }),
  ).toBeVisible()
  await shot(page, "delivery-open")
  await page.getByRole("option", { name: "Queue until the turn ends", exact: true }).click()
  await expect(delivery).toHaveText("Queue until the turn ends")
  expect(
    await page.evaluate(() => localStorage.getItem("qualitylayer-conversation-delivery")),
  ).toBe("queue")
  await delivery.press("Escape")
  await expect(appearance).toHaveCount(0)
  await composerOf(page).fill(WORDS)
  await page.keyboard.press("Enter")
  await expect(queueOf(page)).toContainText(WORDS)
  await page.getByRole("tab", { name: "Terminal", exact: true }).click()
  await page.getByRole("tab", { name: CONVERSATION_TAB }).click()
  await expect(queueOf(page)).toContainText(WORDS)
  await expect(composerOf(page)).toHaveValue("")
  await accessible(page)
})

test("Interrupt and send sends the queued words now and the queue empties", async ({ page }) => {
  await queueOne(page)
  await queueOf(page).getByRole("button", { name: "Interrupt and send" }).click()
  const log = page.getByRole("log", { name: "Claude Code conversation" })
  await expect(log.getByText(WORDS)).toBeVisible()
  await expect(log.getByText("This demonstration runs no agent").last()).toBeVisible()
  await expect(queueOf(page)).toHaveCount(0)
})
