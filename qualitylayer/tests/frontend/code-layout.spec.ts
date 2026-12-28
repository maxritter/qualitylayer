// Old and new in the open code: beside each other where the column has the room, in one column where it
// has not, following the width at once and keeping the place; what the person chose stays.

import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"
import { openMoment, pickCodeView } from "./task-helpers.ts"

const column = (page: Page) => page.locator(".rw-main")

/** How the diff on the screen is drawn. */
const drawn = (page: Page) =>
  column(page).evaluate((main) => {
    const all = [...main.querySelectorAll("*")].flatMap((el) =>
      el.shadowRoot ? [...el.shadowRoot.querySelectorAll("[data-diff-type]")] : [],
    )
    // A file that is new has one column in both layouts; a changed one says which applies.
    if (all.length === 0) return null
    return all.some((el) => el.getAttribute("data-diff-type") === "split") ? "split" : "unified"
  })

/** How far under the top of the column the file's heading stands. */
const headingAt = (page: Page, path: string) =>
  column(page).evaluate((main, wanted) => {
    const head = [...main.querySelectorAll<HTMLElement>(".rw-fh-line")].find((el) =>
      el.textContent?.includes(wanted),
    )
    if (head === undefined) return null
    return head.getBoundingClientRect().top - main.getBoundingClientRect().top
  }, path)

async function openCode(page: Page) {
  await openMoment(page, "verify")
  await expect(page.getByTestId("right-sidebar")).toBeVisible()
  await page.getByTestId("code-tab").click()
  await expect.poll(() => drawn(page)).not.toBeNull()
}

const layoutShown = async (page: Page) => {
  await page.getByTestId("code-view").click()
  const on = page
    .locator('.rw-view-menu [aria-checked="true"]')
    .filter({ hasText: /^(Split|Unified)$/ })
  const words = await on.innerText()
  await page.keyboard.press("Escape")
  return words.trim()
}

test("one column beside the panel, two without it, and the file being read stays", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openCode(page)
  await expect.poll(() => drawn(page)).toBe("unified")
  expect(await layoutShown(page)).toBe("Unified")
  const file = "services/gateway/src/meter.ts"
  await page.locator(".rw-tree").getByTitle(file).first().click()
  await expect.poll(() => headingAt(page, file)).not.toBeNull()
  // What the step says above the code takes a line more or less at another width.
  const stays = async () => {
    const at = await headingAt(page, file)
    return at !== null && Math.abs(at - before) < 60
  }
  await page.waitForTimeout(500)
  const before = (await headingAt(page, file)) ?? 0
  await page.getByTestId("sidebar-button").click()
  await expect.poll(() => drawn(page)).toBe("split")
  expect(await layoutShown(page)).toBe("Split")
  await expect.poll(stays).toBe(true)
  await page.setViewportSize({ width: 1200, height: 900 })
  await expect.poll(() => drawn(page)).toBe("unified")
  await expect.poll(stays).toBe(true)
})

test("a layout the person chose stays at every width", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openCode(page)
  await pickCodeView(page, /^Split$/)
  await expect.poll(() => drawn(page)).toBe("split")
  await page.reload()
  await page.getByTestId("code-tab").click()
  await expect.poll(() => drawn(page)).toBe("split")
  await pickCodeView(page, /^Unified$/)
  await page.getByRole("button", { name: "Hide the agent and files" }).click()
  await expect.poll(async () => (await column(page).boundingBox())?.width ?? 0).toBeGreaterThan(860)
  expect(await drawn(page)).toBe("unified")
})
