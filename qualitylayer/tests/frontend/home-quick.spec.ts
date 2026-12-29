// The New task card open on Home, on the demo's three calm days: nothing open (`?home=quiet`), one agent at
// work (`?home=running`) and before the first task (`?home=new`). App Model: home-quiet.html.

import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"

type Day = "quiet" | "running" | "new"
const open = async (page: Page, day: Day) => {
  await page.goto(`/app-demo/?home=${day}#/home`)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Home")
}

const card = (page: Page) => page.getByTestId("quick-task")
const field = (page: Page) => card(page).getByTestId("new-task-field")

const start = (page: Page, name = "Start planning") =>
  card(page).getByRole("button", { name, exact: true })
const kind = (page: Page, name: string) =>
  page.getByRole("group", { name: "Start with" }).getByRole("button", { name })

test.describe("a day with nothing open", () => {
  test("a pull request review starts from its link", async ({ page }) => {
    await open(page, "quiet")
    await kind(page, "Pull request review").click()
    await field(page).fill("https://github.com/acme/payments/pull/431")
    await start(page, "Start review").click()
    await expect(page).toHaveURL(/#\/task\//)
  })

  test("the keyboard reaches every control in order and starts the task", async ({ page }) => {
    await open(page, "quiet")
    // The three starts are read after the card is drawn.
    await expect(page.getByRole("button", { name: /^Bugfix/ })).toBeVisible()
    await field(page).focus()
    await page.keyboard.type("Retry failed webhooks")
    const seen: string[] = []
    for (let at = 0; at < 10; at++) {
      await page.keyboard.press("Tab")
      seen.push(
        await page.evaluate(() => {
          const el = document.activeElement
          return el?.getAttribute("aria-label") ?? el?.textContent?.trim() ?? ""
        }),
      )
    }
    const at = (name: string) => seen.findIndex((label) => label.startsWith(name))
    const order = ["Home: agent", "All options", "Start planning", "Standard", "Bugfix", "Pull"]
    expect(
      order.map(at).every((index) => index >= 0),
      seen.join(" | "),
    ).toBe(true)
    expect(order.map(at)).toEqual(order.map(at).toSorted((a, b) => a - b))
    await field(page).focus()
    await page.keyboard.press("ControlOrMeta+Enter")
    await expect(page).toHaveURL(/#\/task\//)
  })
})

test("before the first task Home offers the card, the sessions to continue and the tour", async ({
  page,
}) => {
  await open(page, "new")
  await expect(page.getByTestId("fresh-home")).toBeVisible()
  await expect(page.getByTestId("first-run")).toHaveCount(0)
  const sessions = page.getByTestId("sessions")
  await expect(sessions.getByRole("listitem")).toHaveCount(3)
  // The demo's sessions are only shown; the App says why one cannot be continued.
  await sessions.getByRole("button", { name: /^Why does the nightly export/ }).click()
  await expect(page.getByText("This illustrative session cannot be resumed.")).toBeVisible()
  await field(page).fill("Retry failed webhooks")
  await page.getByRole("button", { name: "Show me around", exact: true }).click()
  await expect(page).toHaveURL(/[?&]tour/)
  await expect(page.locator(".q-tour-tip")).toBeVisible()
})
