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
  await page.screenshot({ path: `${dir}/${name}-${test.info().project.name}.png` })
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

test("a message sent while the agent works is queued with both actions, and nothing is sent yet", async ({
  page,
}) => {
  await queueOne(page)
  const row = queueOf(page).getByRole("listitem")
  await expect(row).toHaveCount(1)
  await expect(row).toContainText("Queued")
  await expect(row).toContainText(WORDS)
  await expect(row.getByRole("button", { name: "Interrupt and send" })).toBeVisible()
  await expect(row.getByRole("button", { name: "Remove from queue" })).toBeVisible()
  await expect(composerOf(page)).toHaveValue("")
  // The agent has not been told: the demonstration has not answered.
  await expect(
    page
      .getByRole("log", { name: "Claude Code conversation" })
      .getByText("This demonstration runs no agent"),
  ).toHaveCount(0)
  await shot(page, "queue")

  // The row sits inside the composer's width, with its actions at the end, and the page does not scroll.
  const box = await row.evaluate((node) => {
    const frame = node.getBoundingClientRect()
    const outside = [...node.querySelectorAll<HTMLElement>("*")]
      .filter((element) => {
        const rect = element.getBoundingClientRect()
        return rect.width > 0 && (rect.left < frame.left - 1 || rect.right > frame.right + 1)
      })
      .map((element) => element.className || element.tagName)
    const input = node.closest(".cv-compose")?.querySelector(".cv-input")?.getBoundingClientRect()
    return {
      outside,
      aligned:
        input !== undefined &&
        Math.abs(input.left - frame.left) <= 1 &&
        Math.abs(input.right - frame.right) <= 1,
    }
  })
  expect(box.outside, "nothing in the row leaves it").toEqual([])
  expect(box.aligned, "the row is as wide as the composer").toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await accessible(page)
})

test("a long queued message ends in an ellipsis and keeps both actions visible", async ({
  page,
}) => {
  await queueOne(
    page,
    "Also check the refund path, the partial refunds that follow a proration change, and what happens to usage lines already invoiced when the customer switches back to seats mid-cycle.",
  )
  const row = queueOf(page).getByRole("listitem")
  await expect(row.getByRole("button", { name: "Interrupt and send" })).toBeInViewport()
  await expect(row.getByRole("button", { name: "Remove from queue" })).toBeInViewport()
  const text = row.locator(".cv-queue-text")
  expect(await text.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true)
  await shot(page, "queue-long")
})

test("Interrupt and send sends the queued words now and the queue empties", async ({ page }) => {
  await queueOne(page)
  await queueOf(page).getByRole("button", { name: "Interrupt and send" }).click()
  const log = page.getByRole("log", { name: "Claude Code conversation" })
  await expect(log.getByText(WORDS)).toBeVisible()
  await expect(log.getByText("This demonstration runs no agent").last()).toBeVisible()
  await expect(queueOf(page)).toHaveCount(0)
})

test("Remove from queue drops the message and keeps its words in the composer", async ({
  page,
}) => {
  await queueOne(page)
  await queueOf(page).getByRole("button", { name: "Remove from queue" }).click()
  await expect(queueOf(page)).toHaveCount(0)
  await expect(composerOf(page)).toHaveValue(WORDS)
  await expect(
    page
      .getByRole("log", { name: "Claude Code conversation" })
      .getByText("This demonstration runs no agent"),
  ).toHaveCount(0)
  await shot(page, "removed")
})
