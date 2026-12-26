// A question batch on the demo adapter, at the App Model's two moments of the Plan: 4 questions about
// the scope (`plan-q`), then the 3 choices the code leaves open (`plan-choices`). The
// card shows the batch strip with every member (answered ones ticked and changeable), one question in
// focus, the choices of a grade 2 or 3 question as one column of folding rows with a link to the research
// finding they rest on, and "Use all recommended". Run on desktop and phone, light and dark.

import type { Locator, Page } from "@playwright/test"
import { accessible, expect, geometry, test } from "./fixtures.ts"
import { accessibleWithin, openMoment, tooltipsSettled } from "./task-helpers.ts"

const strip = (page: Page) => page.getByTestId("batch-strip")
const items = (page: Page) => page.getByTestId("batch-strip-item")
const card = (page: Page) => page.getByTestId("focus-card")

/** Save a screenshot of the card for a look beside the App Model, when asked for one. */
async function shoot(page: Page, name: string, testInfo: { project: { name: string } }) {
  const dir = process.env.QUALITYLAYER_BATCH_SHOTS
  if (dir === undefined) return
  await page.screenshot({ path: `${dir}/${testInfo.project.name}-${name}.png` })
}

/** The card and everything it holds stays inside the card: nothing overflows sideways. */
async function inside(page: Page, root: Locator) {
  const box = await root.boundingBox()
  expect(box).not.toBeNull()
  const escaped = await root.evaluate((el) => {
    const out: string[] = []
    const frame = el.getBoundingClientRect()
    for (const child of el.querySelectorAll<HTMLElement>(
      "button, a, ul, textarea, [data-testid=focus-choice]",
    )) {
      const rect = child.getBoundingClientRect()
      if (rect.width > 0 && (rect.left < frame.left - 1 || rect.right > frame.right + 1))
        out.push(child.textContent?.slice(0, 40) ?? child.tagName)
    }
    return out
  })
  expect(escaped, "content outside the card").toEqual([])
  await geometry(page)
}

/** The recommendations are read before they are sent: a question not opened yet is opened first. */
async function useAllRecommended(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Review recommendations" })
  const apply = dialog.getByRole("button", { name: "Apply recommendations" })
  for (let unread = await items(page).count(); unread > 0; unread--) {
    await page.getByTestId("focus-use-all").click()
    await expect(dialog).toBeVisible()
    if (await apply.isEnabled()) break
    const row = dialog.getByRole("listitem").filter({ hasText: "Open this question" }).first()
    await row.getByRole("button", { name: "Review" }).click()
    await expect(dialog).toHaveCount(0)
  }
  await apply.click()
}

test("the Plan asks a batch of 4: the strip, one question in focus, answers ticked and changeable", async ({
  page,
}, testInfo) => {
  await openMoment(page, "plan-q")
  await expect(card(page)).toBeVisible()
  await expect(strip(page)).toContainText("Scope and the agreed result")
  await expect(items(page)).toHaveCount(4)
  await expect(page.getByTestId("batch-strip-place")).toHaveText(/question 1 of 4/)
  await expect(items(page).nth(0)).toHaveAttribute("aria-current", "true")
  await expect(card(page)).toContainText(
    "Existing seat customers: move them, or keep them on seats?",
  )
  // What the batch settles is one chip at the right of the strip; the open members are numbers that jump.
  await expect(page.getByTestId("focus-settles")).toContainText("How we prove it")
  await expect(items(page).nth(1)).not.toHaveClass(/waiting/)
  await items(page).nth(3).click()
  await expect(page.getByTestId("batch-strip-place")).toHaveText(/question 4 of 4/)
  await expect(card(page)).toContainText("Usage in the customer's own currency")
  await items(page).nth(0).click()
  await expect(page.getByTestId("batch-strip-place")).toHaveText(/question 1 of 4/)
  // The batch card is the real one: its own-answer field says so, and its title is a level 3 heading.
  await expect(page.getByTestId("focus-own")).toHaveAttribute(
    "placeholder",
    "Or write your own answer…",
  )
  await expect(card(page).getByRole("heading", { level: 3 })).toBeVisible()
  // Only an answer's receipt says Saved: an open question has nothing saved yet.
  await expect(page.getByTestId("focus-saved")).toBeHidden()
  await inside(page, card(page))
  await shoot(page, "plan-q", testInfo)
  await tooltipsSettled(page)
  await accessibleWithin(page, "[data-testid=focus-card]")

  // A number key picks that choice, and the next member of the batch comes into focus.
  await card(page).focus()
  await page.keyboard.press("2")
  await expect(page.getByTestId("batch-strip-place")).toHaveText(/question 2 of 4/)
  await expect(items(page).nth(0)).toHaveAttribute("data-state", "answered")
  await expect(items(page).nth(1)).toHaveAttribute("aria-current", "true")
  await expect(card(page)).toContainText(
    "Bill usage from the first request, or after a free allowance?",
  )

  // R takes the recommendation.
  await card(page).focus()
  await page.keyboard.press("r")
  await expect(page.getByTestId("batch-strip-place")).toHaveText(/question 3 of 4/)
  await expect(items(page).nth(1)).toHaveAttribute("data-state", "answered")

  // An answered member of the strip changes its answer.
  await items(page).nth(0).click()
  await expect(page.getByTestId("focus-change")).toBeVisible()
  await page.getByTestId("focus-change-choice").nth(0).click()
  await expect(page.getByTestId("focus-change")).toHaveCount(0)
  await expect(items(page).nth(0)).toHaveAttribute(
    "title",
    /answered: Keep them on seats until Finance moves them/,
  )

  // The recommendations for the rest, in one click.
  await expect(page.getByTestId("focus-use-all")).toHaveAccessibleName("Use all recommended")
  await expect(page.getByTestId("focus-use-all")).toHaveAttribute(
    "title",
    "Each open question takes its recommendation",
  )
  await expect(page.getByTestId("focus-use-all")).toHaveAttribute("aria-keyshortcuts", "A")
  await useAllRecommended(page)
  await expect(card(page)).toHaveCount(0)
  // The last answer ends the batch: no card lists the answers, the step's page takes over at once.
  await expect(page.getByTestId("focus-done")).toHaveCount(0)
})

test("the Plan asks the choices the code leaves open as one column of folding rows, with a link to the finding", async ({
  page,
}, testInfo) => {
  await openMoment(page, "plan-choices")
  await expect(card(page)).toBeVisible()
  await expect(strip(page)).toContainText("Choices the code leaves open")
  await expect(items(page)).toHaveCount(3)
  await expect(page.getByTestId("batch-strip-place")).toHaveText(/question 1 of 3/)
  await expect(card(page)).toContainText("Count a request at the gateway, or from the access logs?")
  // One column of rows, in the agent's order: the recommended one open with its facts, the others folded to their first fact.
  const options = page.getByTestId("focus-choice")
  await expect(options).toHaveCount(3)
  await expect(options.nth(0)).toContainText("Usage within five minutes")
  await expect(options.nth(1)).toContainText("Nothing added to the gateway")
  await expect(options.nth(0)).toHaveAttribute("data-recommended", "true")
  await expect(page.getByTestId("focus-choice").nth(0)).toContainText(
    "At the gateway, keyed by request id",
  )
  // Only what helps the person decide: where the agent read it stays in the agents' file.
  await expect(page.getByTestId("from-research")).toHaveCount(0)
  await expect(card(page)).not.toContainText("services/gateway/src/request-id.ts")
  await inside(page, card(page))
  await shoot(page, "plan-choices", testInfo)
  await tooltipsSettled(page)
  await accessibleWithin(page, "[data-testid=focus-card]")
})

test("the choices' second question is a list of rows with drawings and the last answer leaves the list of answers", async ({
  page,
}) => {
  await openMoment(page, "plan-choices")
  await card(page).focus()
  await page.keyboard.press("1")
  await expect(page.getByTestId("batch-strip-place")).toHaveText(/question 2 of 3/)
  await expect(page.getByTestId("focus-choice")).toHaveCount(3)
  await expect(card(page)).toContainText("Close a usage window on the clock")
  await expect(page.getByTestId("focus-use-all")).toHaveAccessibleName("Use all recommended")
  await useAllRecommended(page)
  await expect(card(page)).toHaveCount(0)
  // The batch is done: no card lists the answers, and the question card and its document row are gone.
  await expect(page.getByTestId("focus-done")).toHaveCount(0)
  await expect(page.getByTestId("focus-doc")).toHaveCount(0)
  await accessible(page)
})
