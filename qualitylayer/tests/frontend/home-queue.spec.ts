// Home's Needs you and Running: three columns per task (which task, where it is in the three steps,
// whose move it is). App Model: Home. Checked in desktop light, dark and the 1024 × 720 window with
// axe, overflow, keyboard use, long content, many rows and the quiet All clear Home.

import AxeBuilder from "@axe-core/playwright"
import type { Page } from "@playwright/test"
import { accessible, expect, geometry, test } from "./fixtures.ts"

const HOME = "/app-demo/#/home"

const needs = (page: Page) => page.getByRole("region", { name: "Needs you" })
const running = (page: Page) => page.getByRole("region", { name: "Running" })

/** Every row's three columns sit side by side inside the row, and nothing leaves the page. */
async function columnsFit(page: Page): Promise<void> {
  const problems = await page.evaluate(() => {
    const out: string[] = []
    if (document.documentElement.scrollWidth > innerWidth) out.push("the page scrolls sideways")
    for (const row of document.querySelectorAll<HTMLElement>("[data-testid=home] .hf-row")) {
      const box = row.getBoundingClientRect()
      const name = row.querySelector(".hf-title")?.textContent?.slice(0, 40) ?? "row"
      const parts = [".hf-who", ".hf-where", ".hf-move"].map((s) => {
        const el = row.querySelector<HTMLElement>(s)
        return el ? { s, rect: el.getBoundingClientRect() } : null
      })
      for (const part of parts) {
        if (part === null) out.push(`${name}: a column is missing`)
        else if (part.rect.left < box.left - 1 || part.rect.right > box.right + 1)
          out.push(`${name}: ${part.s} leaves the row`)
      }
      // Wide enough for three columns: they sit in order and never overlap.
      const [who, where, move] = parts
      if (who && where && move && getComputedStyle(row).gridTemplateAreas === "none") {
        if (who.rect.right > where.rect.left + 1) out.push(`${name}: the task overlaps its step`)
        if (where.rect.right > move.rect.left + 1) out.push(`${name}: the step overlaps its move`)
      }
      for (const text of row.querySelectorAll<HTMLElement>(
        ".hf-title, .hf-work, .hf-note, .hf-chip, .hf-quote, .hf-meta",
      )) {
        const own = text.getBoundingClientRect()
        const column = text.closest<HTMLElement>(".hf-who, .hf-where, .hf-move")
        if (column && own.right > column.getBoundingClientRect().right + 1)
          out.push(`${name}: ${text.className} is wider than its column`)
        if (text.scrollWidth > text.clientWidth + 1 && getComputedStyle(text).display !== "inline")
          out.push(`${name}: ${text.className} is cut at the side`)
      }
    }
    return out
  })
  expect(problems).toEqual([])
}

test.describe("Home's queues", () => {
  test("each row says which task and who asks, where it is and whose move it is", async ({
    page,
  }) => {
    await page.goto(HOME)
    await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible()
    // No column heads and no job lines: the strip, the chip and the title say it.
    await expect(page.locator(".hf-cols, .hf-job-line")).toHaveCount(0)
    await expect(page.getByRole("button", { name: /saved lessons?$/ })).toBeVisible()

    // Your own task at the Plan: one button, the step ring in the colour of your move, the move.
    const own = needs(page).getByTestId("home-task").first()
    await expect(own.getByRole("button")).toHaveCount(1)
    await expect(own.getByRole("img", { name: "Plan, needs you" })).toBeVisible()
    await expect(own.locator(".hf-chip")).toHaveText(
      /^(Review the Plan|Start the build|Review the change)$/,
    )
    // The note is the age alone, in amber "late" when it is.
    await expect(own.locator(".hf-note")).toHaveText(/^\d+ (min|h|d)( · late)?$/)
    // An agent at work in Running.
    const work = running(page)
      .getByTestId("run-line")
      .filter({ has: page.locator(".hf-chip", { hasText: /^Working$/ }) })
    await expect(
      work.first().getByRole("img", { name: /^(Plan|Implement|Verify), agent working$/ }),
    ).toBeVisible()
    await expect(work.first().locator(".hf-chip [data-who=agent]")).toHaveAttribute(
      "data-running",
      "true",
    )
    // Quiet says what it means in its tooltip, and a click on the chip still opens the task.
    const quiet = running(page)
      .locator(".hf-chip", { hasText: /^Quiet$/ })
      .first()
    await quiet.hover()
    await expect(page.getByRole("tooltip")).toContainText("The agent's process is alive")
    await expect(page.getByTestId("home-quiet-foot")).toHaveCount(0)

    await columnsFit(page)
    await geometry(page)
    await accessible(page)
  })

  test("a row is one button named by its task and its move: Tab reaches it, Enter opens it", async ({
    page,
  }) => {
    await page.goto(HOME)
    const own = needs(page).getByRole("button", { name: /^Queue migration Review the Plan/ })
    await own.focus()
    // Arrow keys do nothing special: Tab leaves for the next row, Shift+Tab comes back.
    await page.keyboard.press("Tab")
    await page.keyboard.press("Shift+Tab")
    await expect(own).toBeFocused()
    await expect(own).toHaveAccessibleDescription(/^Plan, needs you.*Complete · ready to approve/)
    const ring = await own.evaluate(
      (el) => getComputedStyle(el.closest(".hf-row") as HTMLElement).outlineStyle,
    )
    expect(ring, "the focused row shows a visible ring").toBe("solid")
    await page.keyboard.press("Enter")
    await expect(page.getByTestId("task-view")).toBeVisible()
  })

  test("a running row opens its task from anywhere on the row", async ({ page }) => {
    await page.goto(HOME)
    const row = running(page).getByTestId("run-line").first()
    const id = await row.getAttribute("data-task-id")
    await row.scrollIntoViewIfNeeded()
    const box = (await row.boundingBox()) as { x: number; y: number; width: number; height: number }
    // The right-hand column is not the title, but the title's hit area is the whole row.
    await page.mouse.click(box.x + box.width - 80, box.y + box.height / 2)
    await expect(page.getByTestId("task-view")).toBeVisible()
    expect(new URL(page.url()).hash).toContain(`/task/${encodeURIComponent(id ?? "")}`)
  })

  test("long names, quotes and moves wrap inside their columns", async ({ page }) => {
    await page.goto(HOME)
    await expect(needs(page).getByTestId("home-task").first()).toBeVisible()
    const longest = await page.evaluate(() => {
      const words =
        "Provision every user from the identity provider before the next scheduled sync "
      const set = (el: Element, text: string) => {
        const node = [...el.childNodes].reverse().find((n) => n.nodeType === Node.TEXT_NODE)
        if (node) node.nodeValue = text
      }
      for (const row of document.querySelectorAll("[data-testid=home] .hf-row")) {
        const title = row.querySelector(".hf-title > span")
        if (title) set(title, words.repeat(3))
        const quote = row.querySelector(".hf-quote")
        if (quote) set(quote, words.repeat(4))
        const work = row.querySelector(".hf-work")
        if (work) set(work, words.repeat(2))
        const chip = row.querySelector(".hf-chip")
        if (chip)
          set(chip, "Review the Plan with every one of its very long decisions and diagrams")
        const note = row.querySelector(".hf-note")
        if (note) note.textContent = `26 h · late · ${words}`
      }
      return Math.min(
        ...[...document.querySelectorAll("[data-testid=home] .hf-title")].map(
          (title) => title.textContent?.length ?? 0,
        ),
      )
    })
    expect(longest, "every title was replaced by a long one").toBeGreaterThan(200)
    // Two lines at most, also in WebKit (the App's window), which does not hold a button itself to them.
    const lines = await page
      .locator("[data-testid=home] .hf-title")
      .evaluateAll((titles) =>
        titles.map((title) =>
          Math.round(
            title.getBoundingClientRect().height /
              Number.parseFloat(getComputedStyle(title).lineHeight),
          ),
        ),
      )
    expect(new Set(lines)).toEqual(new Set([2]))
    await columnsFit(page)
    await geometry(page)
  })

  test("many rows scroll inside Home and none leaves the page", async ({ page }) => {
    await page.goto(HOME)
    await expect(needs(page).getByTestId("home-task").first()).toBeVisible()
    await page.evaluate(() => {
      for (const list of document.querySelectorAll("[data-testid=home] .hf-rows")) {
        const first = list.firstElementChild
        if (first) for (let i = 0; i < 30; i++) list.append(first.cloneNode(true))
      }
    })
    const home = page.getByTestId("home")
    expect(await home.evaluate((el) => el.scrollHeight > el.clientHeight * 2)).toBe(true)
    await running(page).locator(".hf-task").last().scrollIntoViewIfNeeded()
    await expect(running(page).locator(".hf-task").last()).toBeInViewport()
    await columnsFit(page)
  })

  test("with nothing waiting and nothing running, All clear beside the title and the New task card stand in for both queues", async ({
    page,
  }) => {
    await page.addInitScript(() => localStorage.setItem("qualitylayer-project", "nothing-here"))
    await page.goto(HOME)
    // Quiet Home (Max, 23 December 2026): the card takes the place of the two empty boxes.
    const clear = page.getByTestId("all-clear")
    await expect(clear).toHaveText("All clear")
    await expect(page.getByTestId("quick-task")).toBeVisible()
    await expect(page.locator("[data-testid=home] .hf-queue")).toHaveCount(0)
    await expect(page.getByTestId("home-quiet-foot")).toHaveCount(0)
    await geometry(page)
    // The sidebar's own filter chip is not Home's: axe reads Home's pane alone here.
    const found = await new AxeBuilder({ page })
      .include("[data-testid=home]")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze()
    expect(found.violations).toEqual([])
  })
})
