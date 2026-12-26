// Edit on a stop's page and on an artifact, in the source demo: the tools change in place and nothing
// under them moves, a text is typed where it stands, and what is decided or from the records stays.

import type { Locator, Page } from "@playwright/test"
import { accessible, expect, test } from "./fixtures.ts"

const TASK = "#/task/platform~demo"
const PLAN = `/app-demo/?moment=plan-approve&story&run=plan-ready${TASK}`
const VERIFY = `/app-demo/?moment=verify&story&run=plan-ready${TASK}`
const CHECKOUT = "/app-demo/#/artifact/pay/.qualitylayer%2Fartifacts%2Fcheckout%2Findex.html"

const drawn = (page: Page) => page.getByTestId("stop-page").frameLocator("iframe").first()

async function open(page: Page, address: string) {
  await page.goto(address)
  await expect(page.getByTestId("stop-edit")).toBeVisible()
  await expect(drawn(page).locator("h1").first()).toBeVisible()
}

/** Puts words at the end of a text and keeps them. */
async function type(page: Page, text: Locator, words: string, keep = "Enter") {
  await text.click()
  await text.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    range.collapse(false)
    getSelection()?.removeAllRanges()
    getSelection()?.addRange(range)
  })
  await page.keyboard.type(words)
  await page.keyboard.press(keep)
}

/** Where the title row, the facts and the page's first heading stand. */
const places = (page: Page) =>
  page.evaluate(() => {
    const at = (selector: string) => {
      const box = document.querySelector(selector)?.getBoundingClientRect()
      return box ? [box.top, box.height] : null
    }
    const head = document.querySelector(".stage-head") as HTMLElement
    const frame = at("[data-testid=stop-page] iframe")
    const toCode = document.querySelector(".stage-head > .code-switch")?.getBoundingClientRect()
    return {
      toCode: toCode?.left,
      head: at(".stage-head"),
      line: at(".stage-line"),
      top: frame?.[0],
      over: head.scrollWidth - head.clientWidth,
    }
  })
const headingTop = (page: Page) =>
  drawn(page)
    .locator("h1")
    .first()
    .evaluate((el) => el.getBoundingClientRect().top)

for (const colorScheme of ["light", "dark"] as const)
  for (const width of [1440, 1024])
    test(`one row for the tools, and Edit moves nothing: ${width} px, ${colorScheme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" })
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 720 })
      for (const address of [PLAN, VERIFY]) {
        await open(page, address)
        const before = { ...(await places(page)), h1: await headingTop(page) }
        expect(before.head?.[1]).toBeLessThanOrEqual(35)
        expect(before.over).toBeLessThanOrEqual(0)
        if (width === 1440) expect(before.line?.[1]).toBeLessThanOrEqual(26)
        await page.getByTestId("stop-edit").click()
        await expect(page.getByTestId("edit-done")).toBeVisible()
        expect({ ...(await places(page)), h1: await headingTop(page) }).toEqual(before)
        const text = drawn(page).locator("p").first()
        await type(page, text, " And more.")
        await expect(page.getByTestId("edit-count")).toHaveText("1 change")
        await expect(page.getByTestId("edit-count").getByText("change")).toBeVisible()
        expect({ ...(await places(page)), h1: await headingTop(page) }).toEqual(before)
        for (const name of ["Undo", "Redo"])
          await expect(page.getByRole("button", { name, exact: true })).toBeVisible()
        await accessible(page)
      }
    })

/** How far under the title row the note about a newer version stands. */
const noteBelowRow = (page: Page) =>
  page.evaluate(() => {
    const el = document.createElement("div")
    el.className = "stop-newer"
    el.textContent = "A newer version of this page is here."
    document.querySelector("[data-testid=step-core]")?.prepend(el)
    const box = el.getBoundingClientRect()
    const head = document.querySelector(".stage-head")?.getBoundingClientRect()
    el.remove()
    return box.top - (head?.bottom ?? 0)
  })

test("Done stays in view while a text far down the page is edited", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  for (const address of [PLAN, VERIFY]) {
    await open(page, address)
    const row = page.locator(".stage-head")
    const top = (await row.boundingBox())?.y as number
    await page.getByTestId("stop-edit").click()
    await drawn(page).locator("p").last().scrollIntoViewIfNeeded()
    await type(page, drawn(page).locator("p").last(), " And more.")
    expect((await places(page)).top).toBeLessThan(0)
    await expect(page.getByTestId("edit-count")).toHaveText("1 change")
    await expect(page.getByTestId("edit-done")).toBeInViewport({ ratio: 1 })
    expect(Math.abs(((await row.boundingBox())?.y as number) - top)).toBeLessThanOrEqual(12)
    expect(await noteBelowRow(page)).toBe(8)
    // A stage with a long name in a narrow window takes two rows: the note stands below both.
    const title = page.locator(".stage-head > h1")
    await title.evaluate((el) => el.append(" of the migration on both versions"))
    await page.locator(".stage-frame").evaluate((el) => el.style.setProperty("max-width", "480px"))
    await expect.poll(async () => (await row.boundingBox())?.height).toBeGreaterThan(50)
    await expect.poll(() => noteBelowRow(page)).toBeCloseTo(8, 0)
    await page.locator(".stage-frame").evaluate((el) => el.style.removeProperty("max-width"))
    await page.getByRole("button", { name: "Undo", exact: true }).click()
    await expect(page.getByTestId("edit-count")).not.toHaveText("1 change")
  }
})

test("a paragraph keeps its bold, a table cell takes words, Undo and Redo go in order", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, VERIFY)
  await page.getByTestId("stop-edit").click()
  const bold = drawn(page)
    .locator("p:has(> strong), p:has(> b), li:has(> strong), li:has(> b)")
    .first()
  const strong = await bold.locator("strong, b").first().textContent()
  const was = await bold.textContent()
  await type(page, bold, " Twice.")
  await expect(bold.locator("strong, b").first()).toHaveText(strong as string)
  await expect(page.getByTestId("edit-count")).toHaveText("1 change")

  // Escape puts a text back while it is being typed.
  const heading = drawn(page).locator("h1").first()
  const title = await heading.textContent()
  await type(page, heading, " never kept", "Escape")
  await expect(heading).toHaveText(title as string)

  await page.goto(PLAN)
  await page.getByTestId("stop-edit").click()
  const cell = drawn(page).locator("td").first()
  const words = await cell.textContent()
  await type(page, cell, " today")
  await expect(cell).toHaveText(`${words} today`)
  await page.getByRole("button", { name: "Align center" }).click()
  await expect(cell).toHaveCSS("text-align", "center")
  await page.getByRole("button", { name: "Undo", exact: true }).click()
  await expect(cell).not.toHaveCSS("text-align", "center")
  await expect(cell).toHaveText(`${words} today`)
  await page.getByRole("button", { name: "Undo", exact: true }).click()
  await expect(cell).toHaveText(words as string)
  await page.getByRole("button", { name: "Redo", exact: true }).click()
  await expect(cell).toHaveText(`${words} today`)
  expect(was).not.toBeNull()

  await page.getByTestId("edit-done").click()
  await expect(page.getByTestId("stop-edit")).toBeVisible()
  await expect(cell).toHaveText(`${words} today`)
})

test("the page's own controls rest while it is edited, and its records say why they stay", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, VERIFY)
  await page.getByTestId("stop-edit").click()
  const before = drawn(page).getByRole("button", { name: "Before", exact: true }).first()
  const pressed = await before.getAttribute("aria-pressed")
  await before.click()
  expect(await before.getAttribute("aria-pressed")).toBe(pressed)
  await page.keyboard.press("Escape")
  await page.keyboard.press("Escape")
  const proof = page.getByTestId("stop-proof")
  await proof.scrollIntoViewIfNeeded()
  await proof.hover()
  await expect(proof).toContainText("From the records")
  await expect(proof.locator("[contenteditable]")).toHaveCount(0)
})

test("no Edit on a Plan that was approved", async ({ page }) => {
  await page.goto(`/app-demo/?moment=plan-changed&story&run=plan-ready&open=text:Plan${TASK}`)
  await expect(page.getByTestId("stop-page")).toBeVisible()
  await expect(page.getByTestId("stop-annotate")).toBeVisible()
  await expect(page.getByTestId("stop-edit")).toHaveCount(0)
})

test("the rare tools stand behind ⋯ where the row has no room", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 })
  await open(page, VERIFY)
  // The narrowest side the App leaves a page: what the row needs is asked of its own container.
  await page.getByTestId("step-gist").evaluate((el) => {
    el.style.width = "480px"
  })
  await expect(page.getByTestId("stage-more")).toBeVisible()
  const copy = page.getByTestId("copy-menu")
  await expect(copy).toBeHidden()
  await page.getByTestId("stage-more").click()
  await expect(copy).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(copy).toBeHidden()
  for (const tool of ["stop-annotate", "stop-edit"])
    await expect(page.getByTestId(tool)).toBeVisible()
  expect((await places(page)).head?.[1]).toBeLessThanOrEqual(35)
})

test("an artifact is changed with the same tools, in its own bar", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(CHECKOUT)
  const bar = page.getByRole("toolbar", { name: "Artifact" })
  await expect(bar.getByRole("button", { name: "Annotate" })).toBeVisible()
  const canvas = page.getByTestId("artifact-canvas").locator("iframe")
  const before = [await canvas.boundingBox(), (await bar.boundingBox())?.height]
  await bar.getByTestId("artifact-edit").click()
  await expect(bar.getByTestId("edit-done")).toBeVisible()
  await expect(bar.getByRole("button", { name: "Annotate" })).toHaveCount(0)
  expect([await canvas.boundingBox(), (await bar.boundingBox())?.height]).toEqual(before)
  const heading = page.getByTestId("artifact-canvas").frameLocator("iframe").locator("h1").first()
  const words = await heading.textContent()
  await type(page, heading, " now")
  await expect(bar.getByTestId("edit-count")).toHaveText("1 change")
  await accessible(page)
  await bar.getByRole("button", { name: "Undo", exact: true }).click()
  await expect(heading).toHaveText(words as string)
  await bar.getByTestId("edit-done").click()
  await expect(bar.getByRole("button", { name: "Annotate" })).toBeVisible()
})

test("Ask now sends the words of a mark at once", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, VERIFY)
  await page.getByTestId("stop-annotate").click()
  await drawn(page).locator("p").first().click()
  const field = page.getByTestId("quick-ask")
  await expect(field.getByText("With your decision")).toBeVisible()
  await field.getByRole("textbox").fill("What does Finance do first?")
  await field.getByText("Ask now").click()
  await accessible(page)
  await field.getByRole("button", { name: /^Send to/ }).click()
  await expect(page.getByTestId("quick-ask-status")).toContainText("conversation")
})
