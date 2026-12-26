// The task header in the browser, on the demo adapter: the header carries no level or reading switch, the cost button reads whole at every width, no step chip
// is cut or overlaps another, the approval actions take a row of their own when the strip and they
// do not fit, and an artifact's right sidebar button sits where the step page's does. The widths are
// the spec's own, so one project runs it. The product task's Plan, with its wireframe, is drawn at
// every project's width and theme: a test tagged `@every-project` is not skipped.

import type { Locator, Page } from "@playwright/test"
import { accessible, expect, geometry, test } from "./fixtures.ts"
import { animationsSettled, openMoment, stepTrack, tooltipsSettled } from "./task-helpers.ts"

/** The header's fold level (src/ui/shell/useActionFold.ts) at which the labelled actions wait in More. */
const FOLD = { actions: 3 }

test.beforeEach(({ page }, testInfo) => {
  test.skip(
    !testInfo.tags.includes("@every-project") &&
      (testInfo.project.name !== "desktop-light" || page.viewportSize() === null),
    "the spec sets its own widths",
  )
})

const WIDTHS = [1440, 1000, 860, 390]

async function openAt(page: Page, width: number, moment = "plan-approve"): Promise<void> {
  await page.setViewportSize({ width, height: 900 })
  await openMoment(page, moment)
  await expect(stepTrack(page)).toBeVisible()
}

const costButton = (page: Page): Locator => page.locator('button[title="Open task cost details"]')

test("the header has no Level or reading switch, at desktop and phone width", async ({ page }) => {
  for (const width of [1440, 390]) {
    await openAt(page, width)
    await expect(page.getByRole("combobox", { name: "Level" })).toHaveCount(0)
    await expect(page.getByRole("combobox", { name: "Reading" })).toHaveCount(0)
  }
})

test("Cost stays dollar-free at every width and every action stays reachable", async ({ page }) => {
  for (const width of WIDTHS) {
    await openAt(page, width)
    const button = costButton(page)
    await expect(page.getByTestId("task-header-actions")).not.toContainText("$")
    if (width <= 480) {
      await expect(button).toBeHidden()
      await page.getByRole("button", { name: "More", exact: true }).click()
      await expect(page.getByRole("menuitem", { name: "What it cost" })).toBeVisible()
      await page.keyboard.press("Escape")
      continue
    }
    // The header folds by its own measured room (header contract, 1 November 2026), not at a fixed
    // width: Cost folds into More with the labelled actions; Archive and Delete always wait in More.
    await animationsSettled(page)
    const fold = Number(await page.getByTestId("task-header-actions").getAttribute("data-fold"))
    const more = page.getByRole("button", { name: "More", exact: true })
    if (fold < FOLD.actions) {
      await expect(button).toBeVisible()
      await expect(button).toHaveAccessibleName("Cost")
      const fit = await button.evaluate((el) => ({
        whole: el.scrollWidth <= el.clientWidth,
        wide: el.getBoundingClientRect().width,
      }))
      expect(fit.whole, `Cost at ${width}`).toBe(true)
      expect(fit.wide).toBeLessThanOrEqual(150)
    } else {
      await expect(button).toHaveCount(0)
      await more.click()
      await expect(page.getByRole("menuitem", { name: "What it cost" })).toBeVisible()
      await page.keyboard.press("Escape")
    }
    for (const name of ["Archive", "Delete…"])
      await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0)
    await more.click()
    for (const name of ["Archive", "Delete…"])
      await expect(page.getByRole("menuitem", { name, exact: true })).toBeVisible()
    await page.keyboard.press("Escape")
  }
})

test("actual cost appears on request and task dialogs return keyboard focus to their opener", async ({
  page,
}) => {
  await openAt(page, 1440)
  const button = costButton(page)
  await expect(page.getByTestId("cost-headline")).toHaveCount(0)
  await button.click()
  const dialog = page.getByRole("dialog")
  await expect(dialog).toBeVisible()
  await expect(page.getByTestId("cost-headline")).toContainText(/\$\d+\.\d{2}/)
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  await expect(button).toBeFocused()
  await expect(page.getByTestId("task-header-actions")).not.toContainText("$")
  // Delete waits in More at every width; its dialog returns the focus to More.
  const more = page.getByRole("button", { name: "More", exact: true })
  await more.click()
  await page.getByRole("menuitem", { name: "Delete…" }).click()
  await expect(page.getByRole("dialog")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(more).toBeFocused()
})

test("no step chip is cut or overlaps another, and approval actions fit beside or below the strip", async ({
  page,
}) => {
  for (const width of WIDTHS) {
    await openAt(page, width)
    const chips = await stepTrack(page)
      .getByRole("button")
      .evaluateAll((tabs) =>
        tabs.map((tab) => {
          const box = tab.getBoundingClientRect()
          // What the chip draws (disc, name, approver mark) lies inside it and its name is whole.
          // The rail between the discs is a pseudo-element that runs into the next chip by design,
          // and counts in the tab's scrollWidth, so the tab's own scroll box is not the measure.
          const outside = [...tab.children].map((child) => {
            const at = child.getBoundingClientRect()
            return Math.max(box.left - at.left, at.right - box.right, 0)
          })
          const label = tab.querySelector<HTMLElement>(".ir-track-label")
          // A header short of room gives the step names way to their rings (step-track.css): a
          // folded name is not a cut one, and its ring still stands whole inside the chip.
          const folded = (label?.clientWidth ?? 0) <= 1
          return {
            name: tab.textContent?.trim() ?? "",
            cut: Math.round(
              Math.max(
                0,
                ...outside,
                folded ? 0 : (label?.scrollWidth ?? 0) - (label?.clientWidth ?? 0),
              ),
            ),
            left: box.left,
            right: box.right,
            top: box.top,
            bottom: box.bottom,
          }
        }),
      )
    expect(chips).toHaveLength(3)
    for (const chip of chips) expect(chip.cut, `${chip.name} at ${width}`).toBe(0)
    for (const [at, a] of chips.entries())
      for (const b of chips.slice(at + 1))
        expect(a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5).toBe(
          true,
        )
  }
  await openAt(page, 1000)
  const strip = await stepTrack(page).boundingBox()
  const approve = await page
    .getByRole("button", { name: "Approve Plan", exact: true })
    .boundingBox()
  expect(strip).not.toBeNull()
  for (const action of [approve]) {
    expect(action).not.toBeNull()
    expect(
      action !== null &&
        strip !== null &&
        (action.y >= strip.y + strip.height - 1 || action.x >= strip.x + strip.width - 1),
    ).toBe(true)
  }
  // The approval stays in the shared header.
  await expect(page.getByTestId("plan-review-actions")).toContainText("Approve Plan")
})

test("a short project name stands beside the title with no room left between them", async ({
  page,
}) => {
  await openAt(page, 1440, "verify-checking")
  const gap = await page.getByTestId("project-origin").evaluate((origin) => {
    const name = origin.querySelector(".pj-origin-name")
    if (name) name.textContent = "repo"
    const column = origin.closest('[data-origin="true"]')
    const title = column?.querySelector(".q-title")?.getBoundingClientRect().left ?? 9999
    return Math.round(title - origin.getBoundingClientRect().right)
  })
  expect(gap).toBeLessThanOrEqual(28)
})

test("a long project name gives way before the step in view is cut", async ({ page }) => {
  for (const moment of ["verify-checking", "verify-rechecking"]) {
    await openAt(page, 1600, moment)
    await page.getByTestId("project-origin").evaluate((origin) => {
      const name = origin.querySelector(".pj-origin-name")
      if (name) name.textContent = "billing-service-with-a-rather-long-repository-name"
    })
    for (let width = 1600; width >= 1024; width -= 26) {
      await page.setViewportSize({ width, height: 900 })
      const past = () =>
        stepTrack(page).evaluate((track) => {
          const step = track.querySelector('[aria-current="step"]')?.getBoundingClientRect()
          const column = track.closest('[data-origin="true"]')?.getBoundingClientRect()
          return Math.round((step?.right ?? 9999) - (column?.right ?? 0))
        })
      await expect.poll(past, { message: `${moment} at ${width}` }).toBeLessThanOrEqual(0)
    }
  }
})

test("an artifact's right sidebar button has the step page's box", async ({ page }) => {
  await openAt(page, 1440)
  const onStep = await page.getByTestId("sidebar-button").boundingBox()
  expect(onStep).not.toBeNull()
  await page.goto("/app-demo/?moment=plan-approve#/task/demo/artifacts%2Fsettings.html")
  await expect(page.getByTestId("artifact-page")).toBeVisible()
  await expect(page.getByRole("button", { name: /full size/i })).toHaveCount(0)
  const onArtifact = await page.getByTestId("sidebar-button").boundingBox()
  expect(onArtifact).toEqual(onStep)
})

// The demo's product task (`?moment=` adds it beside the demo task): its Plan is still being written.
const PRODUCT_TASK = "product-brief"

test("a product task opens on its Plan while it is written", {
  tag: "@every-project",
}, async ({ page }) => {
  await page.goto(`/app-demo/?moment=now#/task/${PRODUCT_TASK}`)
  await expect(page.getByTestId("task-view")).toBeVisible()
  // One way of working: the header has no level switch.
  await expect(page.getByRole("combobox", { name: "Level" })).toHaveCount(0)
  await expect(stepTrack(page)).toBeVisible()
  await expect(stepTrack(page).locator("[aria-current=step]")).toContainText("Plan")
  await expect(page.getByTestId("step-page").getByTestId("step-meta")).toContainText("Writing")
  await geometry(page)
  await tooltipsSettled(page)
  await accessible(page)
})
