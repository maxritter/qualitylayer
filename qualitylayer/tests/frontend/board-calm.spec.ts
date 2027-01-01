// The Board in the real App components over the in-browser demo: ranking and starting cards, one filter,
// lane heads that stay in view, shipped work by its age and cards that open their task. App Model: board.html.

import type { Page } from "@playwright/test"
import { expect, skipTour, test } from "./fixtures.ts"

async function choose(page: Page, menu: string, choice: string | RegExp) {
  await page.getByRole("button", { name: menu, exact: true }).click()
  await page.getByRole("menuitemradio", { name: choice }).click()
}

test("a drop ranks a card in another tier, and an archived idea is found and restored", async ({
  page,
}) => {
  await skipTour(page)
  await page.setViewportSize({ width: 1280, height: 560 })
  await page.goto("/app-demo/#/board/pay")
  const ideas = page.getByRole("region", { name: "Ideas" })
  const titles = () => ideas.locator("[data-card] strong").allTextContents()
  const before = await titles()
  const moved = "Remember the currency filter"
  const onto = "Show the tax breakdown on receipts"
  await ideas
    .getByRole("button", { name: /Remember the currency filter/ })
    .dragTo(ideas.getByRole("button", { name: /Show the tax breakdown/ }))
  // The card now sits right above the one it was dropped on.
  await expect
    .poll(async () => {
      const after = await titles()
      return after.indexOf(onto) - after.indexOf(moved)
    })
    .toBe(1)
  expect(before.indexOf(onto) - before.indexOf(moved)).not.toBe(1)
  // Scrolled down, the lane's head stays at the top; dropping there puts the card first. The mouse
  // moves by hand so the page keeps its scroll position during the drag.
  await page.locator(".bb-surface").evaluate((el) => el.scrollTo({ top: el.scrollHeight }))
  const card = await ideas
    .getByRole("button", { name: /Remember the currency filter/ })
    .boundingBox()
  const head = await ideas.locator(".bb-col-head h2").boundingBox()
  if (!card || !head) throw new Error("The card or the lane head is not on screen")
  await page.mouse.move(card.x + card.width / 2, card.y + card.height / 2)
  await page.mouse.down()
  await page.mouse.move(head.x + head.width / 2, head.y + head.height / 2, { steps: 8 })
  // The drop hint is part of the stuck head: under the lane's name, over no card.
  const hint = await ideas.locator(".bb-drop-hint").boundingBox()
  const name = await ideas.locator(".bb-col-head h2").boundingBox()
  const stuck = await ideas.locator(".bb-col-head").boundingBox()
  if (!hint || !name || !stuck) throw new Error("The drop hint or the lane name is not on screen")
  expect(hint.y).toBeGreaterThanOrEqual(name.y + name.height - 6)
  expect(hint.y + hint.height).toBeLessThanOrEqual(stuck.y + stuck.height)
  await page.mouse.up()
  await expect.poll(async () => (await titles())[0]).toBe("Remember the currency filter")
  // Low onto a Normal card, then onto the head above the High card: it stands in the High tier.
  await expect(ideas.locator(".bb-tier-sep, [data-card='B-22']").nth(1)).toHaveAttribute(
    "data-card",
    "B-22",
  )

  // An old link to the Inbox opens the lanes. An archived idea is found under the filter and comes back.
  await page.goto("/app-demo/#/board?tab=inbox")
  await expect(ideas).toBeVisible()
  await page.goto("/app-demo/#/board/pay")
  const idea = /Remember the currency filter/
  await ideas.getByRole("button", { name: idea }).click()
  await page.getByRole("button", { name: "Card actions" }).click()
  await page.getByRole("menuitem", { name: "Archive" }).click()
  await expect(ideas.getByRole("button", { name: idea })).toHaveCount(0)
  await choose(page, "Filter", /^Archived/)
  const archived = page.getByRole("region", { name: "Archived" })
  // One comes back from its line, the other from its own page.
  await archived.getByRole("button", { name: "Restore B-3" }).click()
  await archived.getByRole("button", { name: idea }).click()
  await page.getByRole("button", { name: "Restore idea" }).click()
  await expect(page.getByRole("heading", { name: "No archived ideas" })).toBeVisible()
  await page.getByRole("button", { name: "Reset filters" }).click()
  await expect(ideas.getByRole("button", { name: idea })).toBeVisible()
})

test("an idea starts from its card, a label narrows every lane, and Shipped keeps the chosen days", async ({
  page,
}) => {
  await skipTour(page)
  await page.goto("/app-demo/#/board/pay")
  const lane = (name: string) => page.getByRole("region", { name })
  const [ideas, agents, shipped] = [lane("Ideas"), lane("With agents"), lane("Shipped")]
  // The one that waits for another card offers no Start; the others start without opening.
  await expect(ideas.getByRole("button", { name: "Start B-21" })).toHaveCount(0)
  await ideas.getByRole("button", { name: "Start B-22" }).click()
  await expect(agents.getByRole("button", { name: /^B-22/ })).toBeVisible()
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await agents.getByRole("button", { name: "Pause new starts" }).click()
  await expect(agents.getByRole("button", { name: "Resume new starts" })).toBeVisible()
  await expect(agents.locator("[data-card=B-22]")).toContainText("Paused")

  // The parts of a large change are rows on its card, its dialog says what each waits for, and they are
  // the content of its task's page: one that has no task yet opens its card.
  await expect(shipped.locator("[data-card=B-31]")).toHaveCount(0)
  await agents.locator("[data-card=B-30]").getByText("1 of 5").click()
  await expect(page.getByRole("dialog")).toContainText("After Compare both for a week")
  await page.getByRole("button", { name: "Open workflow task" }).click()
  await expect(page.getByRole("heading", { name: "1 of 5 shipped" })).toBeVisible()
  await page.getByRole("button", { name: "Switch the old bank off" }).click()
  await expect(page.getByRole("dialog")).toBeVisible()
  await page.getByRole("button", { name: "Close card" }).click()

  // A question and a repeated idea are each settled with one click on the card.
  const asking = ideas.locator("[data-card=B-27]")
  await asking.getByRole("button", { name: "The day of the payment" }).click()
  await expect(asking.getByRole("group")).toHaveCount(0)
  await ideas.getByRole("button", { name: "Merge into B-25" }).click()
  await expect(ideas.locator("[data-card=B-28]")).toHaveCount(0)

  await ideas.getByRole("button", { name: /^B-25/ }).click()
  await page.getByRole("combobox", { name: "Label" }).fill("Webhooks")
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await choose(page, "Filter", /^Webhooks/)
  await expect(page.locator("[data-card]")).toHaveCount(1)
  await expect(ideas.locator("[data-card=B-25]")).toContainText("Webhooks")
  await choose(page, "Filter: Webhooks", "All cards")

  await expect(shipped.locator("[data-card]")).toHaveCount(4)
  await choose(page, "Shipped work shown: 7 days", "30 days")
  await expect(shipped.locator("[data-card]")).toHaveCount(8)
  await page.reload()
  await expect(shipped.locator("[data-card]")).toHaveCount(8)
  await shipped.getByRole("button", { name: "3 older" }).click()
  await expect(shipped.locator("[data-card]")).toHaveCount(11)

  // The move of a waiting card opens its page, also with a click on a mark that has a tooltip.
  await lane("Needs you").getByTitle("Studio Mac").click()
  await expect(page).toHaveURL(/#\/task\/invoice/)
})
