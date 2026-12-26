// Tell me more and multi-select on the question card, on the demo adapter at the App Model's Plan choices
// batch: the small choice opens in place ("What would help?"), a request shows its status panel at
// the top of the question at once, the agent (played by the demo) picks it up and republishes the
// question in plainer words with the earlier wording folded, a request nobody picks up says so, and a
// multi-select question takes toggles. Desktop and phone, light and dark; axe on every state.
// `QUALITYLAYER_QUESTION_SHOTS=<dir>` saves a screenshot of each state for a look beside the model.

import type { Locator, Page } from "@playwright/test"
import { expect, geometry, test } from "./fixtures.ts"
import { accessibleWithin, animationsSettled, TASK_DEMO, tooltipsSettled } from "./task-helpers.ts"

const card = (page: Page) => page.getByTestId("focus-card")
const panel = (page: Page) => page.getByTestId("focus-looking")

async function open(page: Page, query = ""): Promise<void> {
  await page.goto(`/app-demo/?moment=plan-choices${query}#/task/${TASK_DEMO}`)
  await expect(card(page)).toBeVisible()
}

async function shoot(page: Page, name: string, testInfo: { project: { name: string } }) {
  const dir = process.env.QUALITYLAYER_QUESTION_SHOTS
  if (dir === undefined) return
  await animationsSettled(page)
  await page.screenshot({ path: `${dir}/${testInfo.project.name}-${name}.png` })
}

/** Everything the card holds stays inside it, and the page has no sideways scroll. */
async function inside(page: Page, root: Locator) {
  const escaped = await root.evaluate((el) => {
    const frame = el.getBoundingClientRect()
    return [
      ...el.querySelectorAll<HTMLElement>("button, a, dl, input, textarea, .more-st, .more-pick"),
    ]
      .filter((child) => {
        const rect = child.getBoundingClientRect()
        return rect.width > 0 && (rect.left < frame.left - 1 || rect.right > frame.right + 1)
      })
      .map((child) => child.textContent?.slice(0, 40) ?? child.tagName)
  })
  expect(escaped, "content outside the card").toEqual([])
  await geometry(page)
}

/** The element is where the person looks: inside the window, not left below or above it. */
async function inView(page: Page, target: Locator) {
  const height = page.viewportSize()?.height ?? 900
  // The page scrolls to it smoothly: wait for the end of the scroll.
  await expect
    .poll(
      async () => {
        const box = await target.boundingBox()
        return box !== null && box.y >= 0 && box.y + box.height <= height
      },
      { message: "the element is scrolled into the window" },
    )
    .toBe(true)
}

test("Tell me more opens a small choice in place, under the footer links, and Esc closes it", async ({
  page,
}, testInfo) => {
  await open(page)
  const more = page.getByTestId("focus-more")
  await more.click()
  const choice = page.getByRole("group", { name: "What would help?" })
  await expect(choice).toBeVisible()
  await expect(choice.getByRole("button", { name: "I don't get the question" })).toBeFocused()
  await expect(choice.getByRole("button", { name: "Explain the choices" })).toBeVisible()
  await expect(choice.getByRole("textbox", { name: /ask something specific/i })).toBeVisible()
  await expect(more).toHaveAttribute("aria-expanded", "true")
  // In the card, below the choices and the footer links.
  const follows = await choice.evaluate((el) => {
    const foot = el.closest("[data-testid=focus-card]")?.querySelector(".qbc-help")
    return foot !== null && foot !== undefined && !!(foot.compareDocumentPosition(el) & 4)
  })
  expect(follows, "the choice comes after the footer links").toBe(true)
  await inView(page, choice)
  await inside(page, card(page))
  await shoot(page, "more-choose", testInfo)
  await tooltipsSettled(page)
  await accessibleWithin(page, "[data-testid=focus-card]")
  await page.keyboard.press("Escape")
  await expect(choice).toHaveCount(0)
  await expect(more).toBeFocused()
  // M opens it again, and 1 picks the first option: the request goes at once.
  await page.keyboard.press("m")
  await expect(choice).toBeVisible()
})

test("I don't get the question: the panel is on top at once, then the question is rewritten with its earlier wording", async ({
  page,
}, testInfo) => {
  await open(page)
  // A batch member's title is an h3 (the strip's batch is the section), a single question's an h2.
  const was = (await card(page).locator(":is(h2, h3)").innerText()).trim()
  await page.getByTestId("focus-more").click()
  await page.getByRole("button", { name: "I don't get the question" }).click()
  await expect(panel(page)).toBeVisible()
  await expect(panel(page)).toContainText(
    "Claude Code is rewriting this question in plainer words.",
  )
  await expect(panel(page)).toContainText("It updates here in a few seconds.")
  await expect(panel(page).getByRole("list", { name: "Progress" })).toContainText("Sent")
  await expect(panel(page).getByRole("button", { name: "Cancel" })).toBeVisible()
  await expect(page.getByRole("group", { name: "What would help?" })).toHaveCount(0)
  await inView(page, panel(page))
  // The choices stay live under the panel.
  await expect(page.getByTestId("focus-choice").first()).toBeEnabled()
  await inside(page, card(page))
  await shoot(page, "more-sent", testInfo)
  await tooltipsSettled(page)
  await accessibleWithin(page, "[data-testid=focus-card]")
  // The demo's agent picks it up, writes a line, and republishes.
  await expect(panel(page)).toContainText("picked it up", { timeout: 10_000 })
  await expect(panel(page)).toContainText("Latest: rereading research finding 1")
  await shoot(page, "more-picked-up", testInfo)
  // "Updated" is also a step of the progress list, so the panel's phase says when the update came.
  await expect(panel(page)).toHaveAttribute("data-phase", "updated", { timeout: 15_000 })
  await expect(panel(page)).toContainText("Updated · rewritten in plainer words")
  await expect(card(page).locator(":is(h2, h3)")).not.toHaveText(was)
  await expect(card(page).locator(":is(h2, h3)")).toBeFocused()
  await expect(page.getByTestId("earlier-wording")).toContainText(was)
  await expect(page.getByTestId("focus-found")).toBeVisible()
  await inside(page, card(page))
  await shoot(page, "more-updated", testInfo)
  await page.getByText("Earlier wording").click()
  await expect(page.getByTestId("earlier-wording")).toContainText(
    "At the gateway, keyed by request id",
  )
  await shoot(page, "more-earlier-open", testInfo)
  await animationsSettled(page)
  await tooltipsSettled(page)
  await accessibleWithin(page, "[data-testid=focus-card]")
  await panel(page).getByRole("button", { name: "Dismiss" }).click()
  await expect(panel(page)).toHaveCount(0)
})

test("own words and Cancel: the request says what was asked, and Cancel puts the card back", async ({
  page,
}) => {
  await open(page)
  await page.getByTestId("focus-more").click()
  const field = page.getByRole("textbox", { name: /ask something specific/i })
  await field.fill("Which scopes does Slack need?")
  await field.press("Enter")
  await expect(panel(page)).toContainText("Claude Code is answering your question here.")
  await expect(panel(page)).toContainText("You asked: “Which scopes does Slack need?”")
  await panel(page).getByRole("button", { name: "Cancel" }).click()
  await expect(panel(page)).toHaveCount(0)
  await expect(page.getByTestId("focus-more")).toContainText("Tell me more")
})

test("nobody picks the request up: the panel says it is queued after 20 seconds", async ({
  page,
}, testInfo) => {
  await open(page, "&more=late")
  await page.getByTestId("focus-more").click()
  await page.getByRole("button", { name: "Explain the choices" }).click()
  await expect(panel(page)).toContainText("Claude Code is adding more context to this question.")
  // Twenty-one seconds later, by the page's clock.
  await page.clock.setFixedTime(new Date("2026-10-08T10:00:21Z"))
  await expect(panel(page)).toContainText("Claude Code hasn't picked it up yet.", { timeout: 5000 })
  await expect(panel(page)).toContainText("your request is queued")
  await inView(page, panel(page))
  await inside(page, card(page))
  await shoot(page, "more-waiting", testInfo)
  await tooltipsSettled(page)
  await accessibleWithin(page, "[data-testid=focus-card]")
})

test("a multi-select question: toggles, Pick one or more, one Send for all that are on", async ({
  page,
}, testInfo) => {
  await open(page, "&multi=r1")
  await expect(card(page)).toContainText("Count a request at the gateway")
  const boxes = card(page).getByRole("checkbox")
  await expect(boxes).toHaveCount(3)
  await expect(page.getByTestId("focus-multi-send")).toHaveText("Pick at least one")
  await expect(page.getByTestId("focus-multi-send")).toBeDisabled()
  // A person clicks the choice, which is the checkbox's label.
  await card(page).locator("label.cl-multi-pick").nth(0).click()
  await page.keyboard.press("3")
  await expect(boxes.nth(0)).toBeChecked()
  await expect(boxes.nth(2)).toBeChecked()
  await expect(page.getByTestId("focus-multi-count")).toContainText("Pick one or more · 2 of 3 on")
  await expect(page.getByTestId("focus-multi-send")).toHaveText("Send 2 choices")
  await inside(page, card(page))
  await shoot(page, "multi", testInfo)
  await tooltipsSettled(page)
  await accessibleWithin(page, "[data-testid=focus-card]")
  await page.getByTestId("focus-multi-send").click()
  // The next question of the batch comes into focus, and the strip ticks the one answered.
  await expect(page.getByTestId("batch-strip-item").nth(0)).toHaveAttribute(
    "data-state",
    "answered",
  )
  await expect(page.getByTestId("batch-strip-item").nth(0)).toHaveAttribute(
    "title",
    /answered: .* \+ .*/,
  )
})

test("the own answer's field has one ring: its box's", async ({ page }) => {
  await open(page)
  const field = card(page).locator(".question-composer textarea")
  await field.focus()
  await page.keyboard.type("a")
  const ring = (el: Element) => getComputedStyle(el).outlineStyle
  expect(await field.evaluate(ring)).toBe("none")
  expect(await card(page).locator(".question-composer").evaluate(ring)).toBe("solid")
})
