// The two rows above every page of a task, in a real browser: nothing in them is cut, covered or pushed
// out of the window at the widths people have; the name, the request and the decision keep their place;
// the rest is one click away; keyboard and focus work; and an artifact has the same rows.

import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"
import {
  accessibleWithin,
  animationsSettled,
  openMoment,
  stepTab,
  TASK_STEP_NAMES,
  taskAsk,
  taskMore,
  taskRow,
} from "./task-helpers.ts"

/** What stands outside the window, over its neighbour, or cut in the two rows. */
const faults = (page: Page) =>
  page.evaluate(() => {
    const seen = (el: Element) => el.getClientRects().length > 0 && !el.closest(".tb-ruler")
    const rows = document.querySelector("[data-testid=interaction-topbar]") as HTMLElement
    const drawn = [...rows.querySelectorAll<HTMLElement>("button")].filter(seen).map((el) => ({
      name: el.getAttribute("aria-label") ?? el.textContent ?? "",
      box: el.getBoundingClientRect(),
      cut: el.scrollWidth > el.clientWidth + 1 && !el.classList.contains("tb-step"),
    }))
    const outside = drawn.filter(({ box }) => box.left < 0 || box.right > innerWidth + 0.5)
    const over = drawn.flatMap((a, at) =>
      drawn
        .slice(at + 1)
        .filter(
          (b) =>
            a.box.left < b.box.right - 0.5 &&
            b.box.left < a.box.right - 0.5 &&
            a.box.top < b.box.bottom - 0.5 &&
            b.box.top < a.box.bottom - 0.5,
        )
        .map((b) => `${a.name} / ${b.name}`),
    )
    return {
      outside: outside.map(({ name }) => name),
      over,
      cut: drawn.filter(({ cut }) => cut).map(({ name }) => name),
      page: document.documentElement.scrollWidth - innerWidth,
    }
  })

test("at 1024 px the two rows hold everything, nothing cut, covered or pushed out", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 900 })
  await openMoment(page, "verify")
  await animationsSettled(page)
  for (const name of TASK_STEP_NAMES)
    await expect(stepTab(page, new RegExp(`^${name}`))).toBeVisible()
  expect(await faults(page)).toEqual({ outside: [], over: [], cut: [], page: 0 })
  const title = taskRow(page).getByRole("heading", { level: 1 })
  expect(await title.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  const rows = await page.getByTestId("interaction-topbar").boundingBox()
  expect(rows?.height).toBeLessThanOrEqual(90)
})

test("More holds the task's rare actions once, works by keyboard and gives the focus back", async ({
  page,
}) => {
  await openMoment(page, "verify")
  const more = taskMore(page)
  for (const name of [/^Copy branch name/, "Show task folder", "Archive", "Delete…"])
    await expect(taskRow(page).getByRole("button", { name })).toHaveCount(0)
  for (const key of ["Enter", "Space"]) {
    await more.focus()
    await page.keyboard.press(key)
    await expect(page.getByRole("menu")).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(page.getByRole("menu")).toHaveCount(0)
    await expect(more).toBeFocused()
  }
  await more.click()
  const menu = page.getByRole("menu")
  for (const name of [
    /^Open on the Board/,
    /^Copy branch name/,
    /^Factory/,
    /^What it cost/,
    "Show task folder",
    "Archive",
    "Delete…",
  ])
    await expect(menu.getByRole("menuitem", { name })).toHaveCount(1)
  await animationsSettled(page)
  await accessibleWithin(page, '[role="menu"]')
  await page.keyboard.press("Escape")
})

test("a permission is answered from the row, with the whole command before any answer", async ({
  page,
}) => {
  await openMoment(page, "now", undefined, "run=waiting")
  await expect(taskAsk(page)).toContainText("Asks to run")
  await taskAsk(page).getByRole("button", { name: "Answer…" }).click()
  const answer = page.getByTestId("permission-answer")
  await expect(answer).toContainText("--compare-with payments/november.csv")
  await answer.getByRole("button", { name: "Deny…" }).click()
  await expect(answer.getByRole("textbox")).toBeFocused()
  await answer.getByRole("button", { name: "Back" }).click()
  await answer.getByRole("button", { name: "Allow", exact: true }).click()
  await expect(taskAsk(page)).toHaveCount(0)
})
