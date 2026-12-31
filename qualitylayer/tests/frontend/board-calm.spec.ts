// The calmer Board in the real App components over the in-browser demo: project tiles on cards,
// a quiet header, lane heads that stay in view and cards that open their task. App Model: board.html.

import { expect, skipTour, test } from "./fixtures.ts"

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
  await page.getByLabel("Filter cards").selectOption("archived")
  const archived = page.getByRole("region", { name: "Archived" })
  await archived.getByRole("button", { name: idea }).click()
  await page.getByRole("button", { name: "Restore idea" }).click()
  await expect(page.getByRole("heading", { name: "No archived ideas" })).toBeVisible()
  await page.getByRole("button", { name: "Reset filters" }).click()
  await expect(ideas.getByRole("button", { name: idea })).toBeVisible()
})
