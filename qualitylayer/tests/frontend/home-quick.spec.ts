// The New task card open on Home, on the demo's three calm days: nothing open (`?home=quiet`), one agent at
// work (`?home=running`) and before the first task (`?home=new`). App Model: home-quiet.html.

import type { Page } from "@playwright/test"
import { accessible, expect, geometry, test } from "./fixtures.ts"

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
  test("typing enables Start, and Start leads to the new task", async ({ page }) => {
    await open(page, "quiet")
    await expect(page.getByTestId("all-clear")).toHaveText("All clear")
    await expect(field(page)).not.toBeFocused()
    await expect(start(page)).toBeDisabled()
    await field(page).fill("Retry failed webhooks up to three times")
    await start(page).click()
    await expect(page).toHaveURL(/#\/task\//)
    await expect(page.getByTestId("task-view")).toBeVisible()
    // The request went with the task: Home does not offer it again.
    await page.evaluate(() => {
      window.location.hash = "#/home"
    })
    await expect(page.getByTestId("home")).toBeVisible()
    await expect(page.getByTestId("unfinished-request")).toHaveCount(0)
  })

  test("All options opens the full card with the same request and project, and closing keeps both", async ({
    page,
  }) => {
    await open(page, "quiet")
    const project = card(page).locator(".q-project-trigger b")
    const name = (await project.textContent()) ?? ""
    expect(name).not.toBe("")
    await field(page).fill("Retry failed webhooks")
    await card(page).getByRole("button", { name: "All options" }).click()
    const full = page.getByTestId("new-task")
    await expect(full.getByTestId("new-task-field")).toHaveValue("Retry failed webhooks")
    await expect(full.locator(".q-project-trigger")).toContainText(name)
    await expect(card(page)).toHaveCount(0)
    await full.getByTestId("new-task-field").fill("Retry failed webhooks twice")
    await page.keyboard.press("Escape")
    await expect(full).toHaveCount(0)
    await expect(field(page)).toHaveValue("Retry failed webhooks twice")
    await expect(field(page)).toBeFocused()
    await expect(project).toHaveText(name)
  })

  test("Bugfix and Pull request review change what the card asks for", async ({ page }) => {
    await open(page, "quiet")
    await expect(kind(page, "Standard")).toHaveAttribute("aria-pressed", "true")
    await field(page).fill("Totals differ from the invoice")
    await kind(page, "Bugfix").click()
    await expect(kind(page, "Bugfix")).toHaveAttribute("aria-pressed", "true")
    await expect(card(page).getByLabel("What is broken?")).toHaveValue(
      "Totals differ from the invoice",
    )
    await kind(page, "Pull request review").click()
    await expect(card(page).getByLabel("What should it review?")).toBeFocused()
    await expect(start(page, "Start review")).toBeDisabled()
    await field(page).fill("https://github.com/acme/payments/pull/431")
    await expect(start(page, "Start review")).toBeEnabled()
    // Back from the review, the task's own request and the start pressed are there.
    await kind(page, "Bugfix").click()
    await expect(kind(page, "Bugfix")).toHaveAttribute("aria-pressed", "true")
    await expect(field(page)).toHaveValue("Totals differ from the invoice")
    await expect(start(page)).toBeEnabled()
  })

  test("a pull request review starts from its link", async ({ page }) => {
    await open(page, "quiet")
    await kind(page, "Pull request review").click()
    await field(page).fill("https://github.com/acme/payments/pull/431")
    await start(page, "Start review").click()
    await expect(page).toHaveURL(/#\/task\//)
  })

  test("Pick up links to the merge on GitHub and starts planning an idea", async ({ page }) => {
    await open(page, "quiet")
    const list = page.getByTestId("pick-up")
    const merge = list.getByRole("link", { name: /^Merge #\d+$/ }).first()
    await expect(merge).toHaveAttribute("href", /^https:\/\/github\.com\/.+\/pull\/\d+$/)
    await expect(merge).toHaveAttribute("target", "_blank")
    const idea = list.getByRole("listitem").filter({ hasText: "Export a month of invoices" })
    await idea.getByRole("button", { name: /^Start planning Export a month/ }).click()
    await expect(idea).toHaveCount(0)
  })

  test("the keyboard reaches every control in order and starts the task", async ({ page }) => {
    await open(page, "quiet")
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

test("while an agent works the card is one line that opens with the focus", async ({ page }) => {
  await open(page, "running")
  await expect(page.getByTestId("all-clear")).toHaveCount(0)
  await expect(page.getByRole("region", { name: "Running" }).locator(".hf-task")).toHaveCount(1)
  const line = page.getByRole("button", { name: "What do you want to build?" })
  await line.focus()
  await page.keyboard.press("Enter")
  await expect(field(page)).toBeFocused()
  await expect(field(page)).toHaveValue("")
  await expect(page.getByRole("group", { name: "Start with" })).toHaveCount(0)
  await field(page).fill("Retry failed webhooks")
  await start(page).click()
  await expect(page).toHaveURL(/#\/task\//)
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

for (const day of ["quiet", "running", "new"] as const)
  for (const width of [1100, 1440])
    for (const scheme of ["light", "dark"] as const)
      test(`${day} fits ${width} px in ${scheme}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 })
        await page.emulateMedia({ colorScheme: scheme })
        await open(page, day)
        if (day === "running")
          await page.getByRole("button", { name: "What do you want to build?" }).click()
        await expect(field(page)).toBeVisible()
        await geometry(page)
        const cut = await page
          .locator(".hp-start b, .hp-title, .hp-act .q-btn, .hp-foot .q-btn, .hp-picks button")
          .evaluateAll((nodes) =>
            nodes.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent),
          )
        expect(cut).toEqual([])
        await accessible(page)
        await page.screenshot({ path: test.info().outputPath(`${day}-${width}-${scheme}.png`) })
      })
