// The shell of a task in the browser, on the demo adapter: the three-step track with a person on
// Plan and Verify, the Files tab's Documents with each file's state, and the Reader opening a whole
// file with its outline.

import type { Locator, Page } from "@playwright/test"
import { accessible, expect, geometry, test } from "./fixtures.ts"
import {
  openCost,
  openFiles,
  openMoment,
  stepTrack,
  TASK_STEP_NAMES,
  tooltipsSettled,
  trackNames,
} from "./task-helpers.ts"

test("the Plan opened from Files offers one Approve Plan and no other approval buttons", async ({
  page,
}) => {
  await openMoment(page, "plan-approve", "01-plan.md")
  const files = await openFiles(page)
  await files.locator("[data-testid=document-row][data-step=plan]").click()
  await expect(page.getByTestId("doc-reader")).toBeVisible()
  if ((page.viewportSize()?.width ?? 0) < 900)
    await expect(page.getByTestId("right-sidebar")).toBeHidden()
  await expect(page.getByRole("button", { name: "Approve Plan", exact: true })).toHaveCount(1)
  await expect(page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Request changes…", exact: true })).toHaveCount(0)
  await geometry(page)
  await tooltipsSettled(page)
  await accessible(page)
})

/** The track's tabs by step name, with the tone each carries and whether a person icon sits on it. */
async function tabsOf(page: Page) {
  const out: Record<string, { tone: string | null; approves: boolean }> = {}
  for (const tab of await stepTrack(page)
    .getByRole("button")
    .or(stepTrack(page).getByRole("tab"))
    .all()) {
    const name = (await tab.innerText()).split("\n")[0]?.trim() ?? ""
    out[name] = {
      tone: await tab.getAttribute("data-tone"),
      approves: (await tab.getByTestId("approves").count()) > 0,
    }
  }
  return out
}

for (const [moment, tones] of [
  ["plan-work", { Plan: "live", Implement: "todo", Verify: "todo" }],
  ["plan-approve", { Plan: "you", Implement: "todo", Verify: "todo" }],
  [
    "impl-start",
    // Approved and not started: the Plan is done and the start of the build waits on the Implement page.
    { Plan: "done", Implement: "you", Verify: "todo" },
  ],
  ["verify", { Plan: "done", Implement: "done", Verify: "you" }],
] as const) {
  test(`the step track shows three steps with a person on Plan and Verify at ${moment}`, async ({
    page,
  }) => {
    await openMoment(page, moment)
    // The start of the build is a card on the page, not a dialog over the track.
    if (moment === "impl-start")
      await expect(page.getByRole("dialog", { name: "Start the build" })).toHaveCount(0)
    await expect(stepTrack(page)).toBeVisible()
    expect(await trackNames(page)).toEqual(TASK_STEP_NAMES)
    const tabs = await tabsOf(page)
    for (const name of TASK_STEP_NAMES)
      expect(tabs[name]?.approves, `${name} person icon`).toBe(name === "Plan" || name === "Verify")
    // Amber only where the person is needed: exactly the steps the moment names.
    for (const [name, tone] of Object.entries(tones)) expect(tabs[name]?.tone, name).toBe(tone)
    expect(
      Object.values(tabs).filter((tab) => tab.tone === "you").length,
      "steps that need the person",
    ).toBe(Object.values(tones).filter((tone) => tone === "you").length)
    await geometry(page)
    await accessible(page)
  })
}

test("the Files tab lists the three files with each state, one being written", async ({ page }) => {
  await openMoment(page, "plan-approve")
  const files = await openFiles(page)
  const rows = files.getByTestId("document-row")
  await expect(rows).toHaveCount(3)
  const states = await rows.evaluateAll((all) =>
    all.map((row) => [row.getAttribute("data-step"), row.getAttribute("data-state")]),
  )
  expect(states).toEqual([
    ["plan", "your turn"],
    ["implement", "not yet"],
    ["verify", "not yet"],
  ])
  await expect(files.getByRole("heading", { name: "Documents 1 of 3" })).toBeVisible()
  await expect(files.locator("[data-testid=document-row][data-step=implement]")).toHaveAttribute(
    "aria-disabled",
    "true",
  )
  await geometry(page)
  await accessible(page)

  await openMoment(page, "plan-findings")
  const writing = await openFiles(page)
  await expect(
    writing.locator("[data-testid=document-row][data-step=plan]").getByText("01-plan.md"),
  ).toBeVisible()
  await expect(writing.locator("[data-testid=document-row][data-step=plan]")).toHaveAttribute(
    "data-state",
    "being written",
  )
  await expect(writing.getByRole("heading", { name: "Documents 1 of 3" })).toBeVisible()
  await geometry(page)
  await accessible(page)
})

test("the Reader opens a whole step file in file order, with its outline", async ({ page }) => {
  await openMoment(page, "plan-approve")
  const files = await openFiles(page)
  await files.locator("[data-testid=document-row][data-step=plan]").click()
  const reader = page.getByTestId("doc-reader")
  await expect(reader).toBeVisible()
  // Every section of the people's file, in the file's order; the working sections are in the agents' file.
  const headings = await reader.locator("h2").allInnerTexts()
  expect(headings.slice(0, 3)).toEqual(["Summary", "Success measure", "Problem"])
  expect(headings).not.toContain("Code to imitate")
  // On this page: the outline names every section.
  // The outline is a column where the page is wide enough and the Sections button where it is not.
  const column = page.getByTestId("doc-outline")
  let outline: Locator
  if (await column.isVisible()) {
    await expect(column).toContainText("On this page")
    outline = column
  } else {
    await page.getByTestId("outline-button").click()
    outline = page.getByTestId("outline-scroll")
  }
  await expect(outline.getByRole("button", { name: "Summary" })).toHaveAttribute(
    "data-show",
    "lead",
  )
  await geometry(page)
  await tooltipsSettled(page)
  await accessible(page)
})

test("a wide window reads the whole Plan with On this page beside it, in place of Sections", async ({
  page,
}) => {
  await page.setViewportSize({ width: 2400, height: 1000 })
  await openMoment(page, "plan-approve")
  const files = await openFiles(page)
  await files.locator("[data-testid=document-row][data-step=plan]").click()
  await expect(page.getByTestId("doc-reader")).toBeVisible()
  const column = page.getByTestId("doc-outline")
  await expect(column).toBeVisible()
  await expect(column).toContainText("On this page")
  await expect(column.getByRole("button", { name: "Summary" })).toBeVisible()
  await expect(page.getByTestId("outline-button")).toBeHidden()
})

test("the cost popover has a row and a tint for each of the three steps", async ({ page }) => {
  await openMoment(page, "verify")
  // Wide, the header has its own cost button; narrow, the task menu carries it.
  await openCost(page)
  const table = page.getByTestId("cost-steps")
  await expect(table).toBeVisible()
  for (const name of TASK_STEP_NAMES)
    await expect(table.getByText(name, { exact: true }).first()).toBeVisible()
  const tints = await table
    .locator("span.size-2")
    .evaluateAll((swatches) => swatches.map((swatch) => (swatch as HTMLElement).style.background))
  expect(tints).toHaveLength(3)
  expect(new Set(tints).size, "every step has its own tint").toBe(3)
  await geometry(page)
  await tooltipsSettled(page)
  await accessible(page)
})
