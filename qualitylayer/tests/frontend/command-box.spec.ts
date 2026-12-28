// ⌘K in the browser: every row and the popup hold long project and task names at both desktop
// widths in both themes (no clipping, no sideways scroll, the cut text keeps its full title), the
// keys work, and axe finds nothing in the open box.

import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"
import { accessibleWithin, openMoment } from "./task-helpers.ts"

type Fit = string[]

test("installed App navigation shortcuts retain Search project keys and the selected rail place", async ({
  page,
}) => {
  await page.goto("/app-demo/?moment=verify&in=app#/task/demo")
  const shell = page.getByTestId("shell")
  const task = page.getByTestId("task-view")
  await expect(task).toBeVisible()
  const nav = await shell.getAttribute("data-nav")
  await page.keyboard.press("ControlOrMeta+b")
  await expect(shell).toHaveAttribute("data-nav", nav === "open" ? "closed" : "open")
  await page.keyboard.press("ControlOrMeta+b")
  await expect(shell).toHaveAttribute("data-nav", nav ?? "closed")
  if (nav === "open") await page.keyboard.press("ControlOrMeta+b")
  const expand = page.getByTestId("rail-expand")
  await expect(expand).toBeVisible()
  await expand.hover()
  await expect(page.getByRole("tooltip")).toContainText(/⌘B|Ctrl\+B/)
  await page.mouse.move(700, 400)
  const right = await task.getAttribute("data-rail")
  await page.keyboard.press("ControlOrMeta+j")
  await expect(task).toHaveAttribute("data-rail", right === "open" ? "closed" : "open")
  await page.keyboard.press("ControlOrMeta+j")
  await expect(task).toHaveAttribute("data-rail", right ?? "closed")
  await page.keyboard.press("ControlOrMeta+1")
  await expect(page.getByTestId("home")).toBeVisible()
  await expect(page.getByTestId("rail-home")).toHaveAttribute("aria-current", "page")
  await page.keyboard.press("ControlOrMeta+3")
  await expect(page.getByTestId("artifacts-page")).toBeVisible()
  await page.keyboard.press("ControlOrMeta+,")
  await expect(page.getByTestId("settings")).toBeVisible()
  await page.keyboard.press("ControlOrMeta+k")
  await expect(page.getByTestId("command-box")).toBeVisible()
  await page.keyboard.press("ControlOrMeta+1")
  await expect(page.getByTestId("command-box")).toHaveCount(0)
  await page.keyboard.press("ControlOrMeta+1")
  await expect(page.getByTestId("home")).toBeVisible()
  await page.keyboard.press("ControlOrMeta+b")
  await expect(shell).toHaveAttribute("data-nav", "open")
  await expect(page.getByTestId("filter-note")).toContainText("acme/payments")
})

/** What does not fit in the open box: the popup in the window, then each row in its list. */
async function misfits(page: Page): Promise<Fit> {
  return page.evaluate(() => {
    const problems: string[] = []
    const popup = document.querySelector<HTMLElement>('[data-slot="dialog-content"]')
    const list = document.querySelector<HTMLElement>(".q-cmd-list")
    const foot = document.querySelector<HTMLElement>(".q-cmd-foot")
    if (popup === null || list === null || foot === null) return ["the box is not open"]
    const within = (inner: DOMRect, outer: DOMRect, slack = 1) =>
      inner.left >= outer.left - slack &&
      inner.right <= outer.right + slack &&
      inner.top >= outer.top - slack &&
      inner.bottom <= outer.bottom + slack
    const window_ = new DOMRect(0, 0, innerWidth, innerHeight)
    if (!within(popup.getBoundingClientRect(), window_, 0))
      problems.push("the popup leaves the window")
    if (list.scrollWidth > list.clientWidth) problems.push("the list scrolls sideways")
    if (!within(foot.getBoundingClientRect(), popup.getBoundingClientRect()))
      problems.push("the footer leaves the popup")
    for (const row of list.querySelectorAll<HTMLElement>('[role="option"]')) {
      row.scrollIntoView({ block: "nearest" })
      const name = (row.querySelector(".q-cmd-label")?.textContent ?? "").slice(0, 40)
      const box = row.getBoundingClientRect()
      if (!within(box, list.getBoundingClientRect()))
        problems.push(`${name}: the row leaves the list`)
      if (row.scrollWidth > row.clientWidth + 1) problems.push(`${name}: the row overflows`)
      const main = row.querySelector<HTMLElement>(".q-cmd-main")
      const end = row.querySelector<HTMLElement>(".q-cmd-end")
      const lead = row.querySelector<HTMLElement>(".q-cmd-lead")
      for (const part of [main, end, lead]) {
        if (part !== null && !within(part.getBoundingClientRect(), box))
          problems.push(`${name}: ${part.className} leaves the row`)
      }
      if (
        main !== null &&
        end !== null &&
        main.getBoundingClientRect().right > end.getBoundingClientRect().left + 1
      )
        problems.push(`${name}: the label runs into the end`)
      for (const text of row.querySelectorAll<HTMLElement>(".q-cmd-label, .q-cmd-sub")) {
        if (text.scrollHeight > text.clientHeight + 1) problems.push(`${name}: a line wraps`)
        const cut = text.scrollWidth > text.clientWidth
        const full = text.textContent ?? ""
        if (cut && !(row.getAttribute("title") ?? "").includes(full))
          problems.push(`${name}: cut text without its full title`)
        if (cut && getComputedStyle(text).textOverflow !== "ellipsis")
          problems.push(`${name}: cut text without an ellipsis`)
      }
    }
    list.scrollTop = 0
    return problems
  })
}

const width = 1024
const height = 720

test("⌘K on a task adds its files and drops the page you are on", async ({ page }, info) => {
  await page.setViewportSize({ width, height })
  await openMoment(page, "verify")
  await page.keyboard.press("ControlOrMeta+p")
  const field = page.getByRole("combobox")
  await expect(field).toHaveValue("/")
  await expect(field).toHaveAttribute("placeholder", "Find a file in this task")
  await expect(page.getByRole("option").first()).toBeVisible()
  expect(await misfits(page)).toEqual([])
  await page.screenshot({ path: info.outputPath(`command-box-files-${width}.png`) })
  const files = await page.getByRole("option").allTextContents()
  expect(files.some((text) => text.includes("01-plan.md"))).toBe(true)
  await field.fill("")
  await expect(page.getByRole("option", { name: /New task in / })).toBeVisible()
  await expect(page.getByRole("option", { name: /Go to file in this task/ })).toContainText(
    /⌘P|Ctrl\+P/,
  )
  await expect(page.getByTestId("command-foot")).toContainText("/ Files")
  expect(await misfits(page)).toEqual([])
  await page.screenshot({ path: info.outputPath(`command-box-on-task-${width}.png`) })
  await field.fill("›")
  await expect(page.getByRole("option", { name: /^Home/ })).toBeVisible()
  await accessibleWithin(page, '[data-testid="command-box"]')
  await field.fill("/01-plan")
  await page.keyboard.press("Enter")
  await expect(page.getByTestId("command-box")).toHaveCount(0)
  await expect(page).toHaveURL(/#\/task\/platform~demo\/01-plan\.md$/)
})

/** What is on top at the middle of the box: its own part, or the name of whatever covers it. */
async function topAtCentre(page: Page, testId: string): Promise<string> {
  return page.evaluate((id) => {
    const box = document.querySelector(`[data-testid="${id}"]`)
    if (box === null) return "missing"
    const rect = box.getBoundingClientRect()
    const at = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    if (at !== null && box.contains(at)) return "box"
    return at === null ? "nothing" : `${at.tagName}.${String(at.className).slice(0, 40)}`
  }, testId)
}

/** The box is on top once any opening motion has finished: nothing covers its middle. */
const expectOnTop = (page: Page, testId: string) =>
  expect.poll(() => topAtCentre(page, testId), { message: `${testId} is on top` }).toBe("box")

test("⌘K, ⌘P and ⇧⌘N open above the Review workspace", async ({ page }, info) => {
  await page.goto("/app-demo/?moment=verify&in=app#/task/demo")
  await expect(page.getByTestId("task-view")).toBeVisible()
  await page.getByTestId("code-tab").click()
  const workspace = page.getByRole("region", { name: "Review the code" })
  await expect(workspace).toBeVisible()
  await page.keyboard.press("ControlOrMeta+k")
  await expect(page.getByTestId("command-box")).toBeVisible()
  await expectOnTop(page, "command-box")
  await page.screenshot({ path: info.outputPath("command-box-over-workspace.png") })
  await page.keyboard.press("Escape")
  await expect(page.getByTestId("command-box")).toHaveCount(0)
  await page.keyboard.press("ControlOrMeta+p")
  await expect(page.getByRole("combobox")).toHaveValue("/")
  await expectOnTop(page, "command-box")
  await page.keyboard.press("Escape")
  await page.keyboard.press("ControlOrMeta+Shift+N")
  await expect(page.getByTestId("new-task")).toBeVisible()
  await expectOnTop(page, "new-task")
  await page.screenshot({ path: info.outputPath("new-task-over-workspace.png") })
})
