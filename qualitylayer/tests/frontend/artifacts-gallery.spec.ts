// The Artifacts place's Gallery layout in the source demo: a card per artifact with its picture or the
// placeholder, a long title that wraps instead of clipping, one contextual result count, and a layout
// that survives a reload. Nothing may spill out of the page, and axe stays clean.

import type { Page } from "@playwright/test"
import { accessible, expect, pickLibraryView, test } from "./fixtures.ts"

const LONG = "Quarterly planning workbook for the payments and platform reliability programme"

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const escaped = await page.locator("[data-testid=artifacts-page] .ds-body").evaluate((body) => {
    const box = body.getBoundingClientRect()
    return [...body.querySelectorAll("li, section")]
      .filter((el) => {
        const rect = el.getBoundingClientRect()
        return rect.width > 0 && (rect.right > box.right + 1 || rect.left < box.left - 1)
      })
      .map((el) => el.getAttribute("aria-label") ?? el.textContent?.slice(0, 40))
  })
  expect(escaped, "nothing may spill out of the page").toEqual([])
}

/** Every piece of text on a card stays inside the card. */
async function cardsContainTheirText(page: Page) {
  const bad = await page.getByTestId("library-card").evaluateAll((cards) =>
    cards.flatMap((card) => {
      const box = card.getBoundingClientRect()
      return [...card.querySelectorAll(".lib-title, .lib-card-meta")]
        .filter((el) => {
          const rect = el.getBoundingClientRect()
          return rect.right > box.right + 1 || rect.left < box.left - 1
        })
        .map((el) => el.textContent?.slice(0, 40) ?? "")
    }),
  )
  expect(bad, "text must not leave its card").toEqual([])
}

test("Gallery draws a card per row with its picture or the placeholder, and List brings the rows back", async ({
  page,
}) => {
  await page.goto("/app-demo/#/artifacts")
  await expect(page.getByTestId("artifacts-group").first()).toBeVisible()
  const rows = await page.getByTestId("library-row").count()
  expect(rows).toBeGreaterThan(5)

  await pickLibraryView(page, "Gallery")
  await expect(page.getByTestId("library-row")).toHaveCount(0)
  await expect(page.getByTestId("library-card")).toHaveCount(rows)
  // The demo's pictures are data: images that decode.
  const pictures = page.getByTestId("library-card").locator("img")
  expect(await pictures.count()).toBeGreaterThan(3)
  await expect
    .poll(() =>
      pictures.evaluateAll((all) => all.every((img) => (img as HTMLImageElement).naturalWidth > 0)),
    )
    .toBe(true)
  await expect(page.getByText("Shared with you")).toHaveCount(0)
  await noOverflow(page)
  await cardsContainTheirText(page)
  await accessible(page)

  await pickLibraryView(page, "List")
  await expect(page.getByTestId("library-card")).toHaveCount(0)
  await expect(page.getByTestId("library-row")).toHaveCount(rows)
})

test("a long title takes at most two lines inside its card and keeps its whole text for the tooltip", async ({
  page,
}) => {
  await page.goto("/app-demo/?scale=large#/artifacts")
  await pickLibraryView(page, "Gallery")
  await page.getByLabel("Find an artifact").fill("Quarterly planning workbook")
  const title = page.locator(".lib-card-title", { hasText: LONG }).first()
  await title.scrollIntoViewIfNeeded()
  await expect(title).toBeVisible()
  await expect(title).toHaveAttribute("title", LONG)
  const lines = await title.evaluate((el) =>
    Math.round(
      el.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(el).lineHeight),
    ),
  )
  expect(lines, "wrapped, and no more than two lines").toBeGreaterThanOrEqual(1)
  expect(lines).toBeLessThanOrEqual(2)
  // When it changed stays on screen under the title.
  const card = page.getByTestId("library-card").filter({ has: title })
  await expect(card.locator(".lib-card-when").first()).toBeVisible()
  await cardsContainTheirText(page)
})

test("the layout survives a reload, and a stored view naming the removed filter opens Active", async ({
  page,
}) => {
  await page.goto("/app-demo/#/artifacts")
  await pickLibraryView(page, "Gallery")
  await page.reload()
  await expect(page.getByTestId("library-card").first()).toBeVisible()
  await page.evaluate(() =>
    localStorage.setItem(
      "qualitylayer-artifacts-view-v1",
      JSON.stringify({ layout: "gallery", filter: "shared" }),
    ),
  )
  await page.reload()
  await expect(page.getByTestId("library-card").first()).toBeVisible()
  await expect(page.locator(".lib-archive-mark")).toHaveCount(0)
  await expect(page.getByTestId("artifacts-group")).toHaveCount(3)
})
