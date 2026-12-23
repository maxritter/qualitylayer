// Verify in the browser on the demo adapter (Workflow model: verify-checking.html): the list of its
// checks and reviewers while agents work, every row closed. The agents check and fix on their own, so
// the page asks nothing; the one decision is a question above it.

import { expect, geometry, test } from "./fixtures.ts"
import { accessibleWithin, openFiles, openMoment } from "./task-helpers.ts"

const STEP = "[data-testid=step-page]"

test("verify-checking: the checks and reviewers are closed rows and nothing asks the person", async ({
  page,
}) => {
  await openMoment(page, "verify-checking")
  const rows = page.getByTestId("stage-list").getByTestId("stage-item")
  await expect(rows.first()).toContainText("Project checks")
  await expect(rows.filter({ hasText: "Independent review" })).toHaveAttribute(
    "data-state",
    "working",
  )
  for (const row of await rows.all()) await expect(row).toHaveAttribute("data-open", "false")
  await expect(page.getByTestId("step-meta")).toContainText("you are not needed")
  await expect(page.locator(STEP)).not.toContainText(/Look here|Open items|yours to confirm/)
  await rows.first().getByRole("button").first().click()
  await expect(rows.first().getByTestId("check-receipt")).toBeVisible()
  await geometry(page)
  await accessibleWithin(page, STEP)
})

test("verify: nothing on the page is wider than the content column", async ({ page }) => {
  await openMoment(page, "verify-checking")
  await expect(page.getByTestId("stage-list")).toBeVisible()
  const wide = await page.evaluate(() => {
    const column = document.querySelector("[data-testid=step-page]")
    if (column === null) return ["no step page"]
    const edge = column.getBoundingClientRect()
    const out: string[] = []
    for (const el of column.querySelectorAll("*")) {
      const box = el.getBoundingClientRect()
      if (box.width === 0 || box.height === 0) continue
      if (box.left < edge.left - 1 || box.right > edge.right + 1)
        out.push(`${el.tagName.toLowerCase()} ${(el.textContent ?? "").slice(0, 40)}`)
    }
    return out
  })
  expect(wide, "every element sits inside the step page").toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

/** A row's badge colour by its state, and the theme's alert red, as the browser paints them. */
async function badgeTone(page: import("@playwright/test").Page, state: string) {
  return page.getByTestId("stage-list").evaluate((list, of) => {
    const badge = list.querySelector(`[data-state="${of}"] .sl-no`)
    const probe = document.createElement("span")
    probe.style.color = "var(--ql-danger)"
    list.append(probe)
    const danger = getComputedStyle(probe).color
    probe.remove()
    return { badge: badge === null ? null : getComputedStyle(badge).color, danger }
  }, state)
}

test("a check red before this change says so and stays calm; a failure left to the person turns red", async ({
  page,
}) => {
  // verify-red: a project check failed before the change too, so nobody is fixing it.
  await openMoment(page, "verify-red")
  const list = page.getByTestId("stage-list")
  await expect(list.getByTestId("stage-item").first()).toContainText("1 red before this change")
  await expect(list.locator("[data-state=fixing], [data-state=failed]")).toHaveCount(0)
  // verify-asked: the fix rounds stopped on a point only the person can settle.
  await openMoment(page, "verify-asked")
  await expect(list.locator("[data-state=failed]").first()).toContainText("Failed")
  const red = await badgeTone(page, "failed")
  expect(red.badge).toBe(red.danger)
})

test("the one decision stands as a question above the page", async ({ page }) => {
  await openMoment(page, "verify-asked")
  await expect(page.getByTestId("step-meta")).toContainText("Waits for you")
  await expect(page.getByText("How should Verify go on?")).toBeVisible()
})

test("the Files tab holds one Records row that reveals records/, evidence/ and agents/", async ({
  page,
}) => {
  await openMoment(page, "verify")
  const files = await openFiles(page)
  const row = files.getByTestId("records-row")
  await expect(row).toBeVisible()
  await expect(row).toContainText("records · evidence · agents")
  await expect(row).toContainText("4 · 2 · 3 files")
  await expect(row).toHaveAttribute("title", "records/, evidence/ and agents/ in the task folder")
  // One row, three entries: each reveals its own folder. agents/ is only counted, never listed.
  await expect(row.getByRole("button", { name: "Reveal records/" })).toBeEnabled()
  await expect(row.getByRole("button", { name: "Reveal evidence/" })).toBeEnabled()
  await expect(row.getByRole("button", { name: "Reveal agents/" })).toBeEnabled()
  await expect(files.getByTestId("files-records").getByRole("button")).toHaveCount(3)
  await expect(files.getByTestId("files-records").getByRole("heading")).toContainText("Records")
  await geometry(page)
})

test("Files keeps task material before the project Library in document order", async ({ page }) => {
  await openMoment(page, "verify")
  const files = await openFiles(page)
  await expect(files.getByTestId("lasting-artifacts")).toBeVisible()
  const names = await files
    .locator("h3")
    .evaluateAll((headings) =>
      headings.map((heading) => heading.querySelector("span")?.textContent?.trim() ?? ""),
    )
  const order = ["Documents", "Artifacts", "Reviews", "Memory", "Library", "Records"]
  const groups = names
    .map((name) => order.find((group) => name === group || name.startsWith(`${group} ·`)))
    .filter((name): name is string => name !== undefined)
  expect(groups).toEqual(order.filter((group) => groups.includes(group)))
  expect(groups).toContain("Memory")
  expect(groups).toContain("Library")
  expect(groups).toContain("Records")
  await geometry(page)
})

test("the Records row is not there before the build starts", async ({ page }) => {
  await openMoment(page, "plan-approve")
  const files = await openFiles(page)
  await expect(files.getByTestId("records-row")).toHaveCount(0)
})
